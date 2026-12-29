import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  List,
  Loader2,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
  SkipBack,
  SkipForward,
  Trash2,
  X,
} from 'lucide-react';
import ePub, { type Book, type Contents, type Location, type Rendition } from 'epubjs';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
  type TouchEvent as ReactTouchEvent,
} from 'react';
import {
  getBookWithBlob,
  getReadingProgress,
  saveEpubReadingProgress,
} from '../../db/bookService';
import {
  deleteHighlight,
  saveEpubHighlight,
  updateHighlightColor,
} from '../../db/highlightService';
import {
  clampEpubFontSize,
  EPUB_FONT_STEP,
  loadEpubReaderPreferences,
  MAX_EPUB_FONT_SIZE,
  MIN_EPUB_FONT_SIZE,
  saveEpubReaderPreferences,
} from '../../db/preferencesService';
import { useBookHighlights } from '../../hooks/useQuotesData';
import type {
  BookSummary,
  EpubReadingTheme,
  EpubReadingWidth,
  HighlightColor,
  HighlightRecord,
  ThemeMode,
  TocItem,
} from '../../types';
import {
  applyEpubThemeToDocument,
  applyEpubThemeToRendition,
  classifyEpubError,
  EPUB_THEME_STYLES,
  EPUB_WIDTH_CLASSES,
  flattenEpubToc,
  getEpubHighlightStyles,
  isValidEpubCfiFormat,
  normalizeEpubHref,
  resolveChapterForSpinePosition,
} from '../../utils/epubEngine';
import { normalizeSelectedText } from '../../utils/highlightAnchors';
import {
  DEFAULT_HIGHLIGHT_COLOR,
  HIGHLIGHT_COLORS,
} from '../../utils/highlightColors';
import {
  classifyEdgeTap,
  classifyHorizontalSwipe,
  hasNonCollapsedSelection,
  isInteractiveTarget,
} from '../../utils/readerNavigation';
import { Button } from '../ui/Button';
import { HighlightActionBar } from './HighlightActionBar';

interface EpubReaderProps {
  book: BookSummary;
  appTheme: ThemeMode;
  targetCfi?: string | null;
  focusedHighlightId?: string | null;
  navigationRequestId?: number;
  onTargetConsumed?: () => void;
  onBackToLibrary: () => void;
}

interface PendingEpubSelection {
  selectedText: string;
  cfiRange: string;
  spineIndex: number | null;
  href: string | null;
  contents: Contents | null;
}

interface SpineItemInfo {
  index: number;
  href: string;
}

const PROGRESS_DEBOUNCE_MS = 450;

export function EpubReader({
  book,
  appTheme,
  targetCfi = null,
  focusedHighlightId = null,
  navigationRequestId = 0,
  onTargetConsumed,
  onBackToLibrary,
}: EpubReaderProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const readingWellRef = useRef<HTMLDivElement>(null);
  const viewerWrapperRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<HTMLDivElement>(null);

  const epubBookRef = useRef<Book | null>(null);
  const renditionRef = useRef<Rendition | null>(null);
  const spineItemsRef = useRef<SpineItemInfo[]>([]);
  const hrefToSpineIndexRef = useRef<Map<string, number>>(new Map());
  const locationsReadyRef = useRef(false);
  const tocRef = useRef<TocItem[]>([]);
  const appliedMarksRef = useRef<
    Map<string, { cfi: string; color: HighlightColor; focused: boolean; theme: EpubReadingTheme }>
  >(new Map());

  const initialPrefs = useMemo(
    () => loadEpubReaderPreferences(appTheme),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [book.id],
  );

  const [fontSizePercent, setFontSizePercent] = useState<number>(
    initialPrefs.fontSizePercent,
  );
  const [readingTheme, setReadingTheme] = useState<EpubReadingTheme>(
    initialPrefs.readingTheme,
  );
  const [readingWidth, setReadingWidth] = useState<EpubReadingWidth>(
    initialPrefs.readingWidth,
  );

  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isReady, setIsReady] = useState(false);

  const [tocItems, setTocItems] = useState<TocItem[]>(book.toc ?? []);
  const [tocOpen, setTocOpen] = useState(false);

  const [currentChapter, setCurrentChapter] = useState<string>(
    book.progress?.currentChapter ?? '',
  );
  const [currentSpineIndex, setCurrentSpineIndex] = useState<number>(
    book.progress?.currentChapterIndex ?? 0,
  );
  const [totalSpineItems, setTotalSpineItems] = useState<number>(0);
  const [percentComplete, setPercentComplete] = useState<number>(
    book.progress?.percentComplete ?? 0,
  );
  const [atStart, setAtStart] = useState(true);
  const [atEnd, setAtEnd] = useState(false);

  const [isNativeFullscreen, setIsNativeFullscreen] = useState(false);
  const [isFallbackFullscreen, setIsFallbackFullscreen] = useState(false);
  const isFullscreen = isNativeFullscreen || isFallbackFullscreen;

  // Highlighting state
  const bookHighlights = useBookHighlights(book.id);
  const [pendingSelection, setPendingSelection] =
    useState<PendingEpubSelection | null>(null);
  const [highlightColor, setHighlightColor] = useState<HighlightColor>(
    DEFAULT_HIGHLIGHT_COLOR,
  );
  const [isSavingHighlight, setIsSavingHighlight] = useState(false);
  const [activeFocusedHighlightId, setActiveFocusedHighlightId] = useState<
    string | null
  >(focusedHighlightId);
  const [selectedExistingHighlight, setSelectedExistingHighlight] =
    useState<HighlightRecord | null>(null);

  const [toast, setToast] = useState<{
    tone: 'success' | 'error';
    message: string;
  } | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const initialTargetCfiRef = useRef<string | null>(targetCfi);
  const lastNavRequestRef = useRef<number>(navigationRequestId);
  const onTargetConsumedRef = useRef(onTargetConsumed);
  onTargetConsumedRef.current = onTargetConsumed;

  // Keep live refs for epubjs event listeners and content hooks
  const bookHighlightsRef = useRef<HighlightRecord[]>(bookHighlights);
  bookHighlightsRef.current = bookHighlights;
  const readingThemeRef = useRef<EpubReadingTheme>(readingTheme);
  readingThemeRef.current = readingTheme;
  const fontSizePercentRef = useRef<number>(fontSizePercent);
  fontSizePercentRef.current = fontSizePercent;
  const focusedIdRef = useRef<string | null>(activeFocusedHighlightId);
  focusedIdRef.current = activeFocusedHighlightId;
  const pendingSelectionRef = useRef<PendingEpubSelection | null>(pendingSelection);
  pendingSelectionRef.current = pendingSelection;
  const selectedExistingHighlightRef = useRef<HighlightRecord | null>(
    selectedExistingHighlight,
  );
  selectedExistingHighlightRef.current = selectedExistingHighlight;
  const lastHighlightTapAtRef = useRef<number>(0);

  // Progress flushing refs
  const saveTimerRef = useRef<number | null>(null);
  const progressDirtyRef = useRef(false);
  const initialDisplayCfiRef = useRef<string | null>(null);
  const hasUserMovedRef = useRef<boolean>(false);
  const latestProgressRef = useRef<{
    bookId: string;
    epubCfi: string;
    percentComplete: number;
    currentChapter: string | null;
    currentChapterIndex: number | null;
  }>({
    bookId: book.id,
    epubCfi: '',
    percentComplete: book.progress?.percentComplete ?? 0,
    currentChapter: book.progress?.currentChapter ?? null,
    currentChapterIndex: book.progress?.currentChapterIndex ?? null,
  });

  const showToast = useCallback((tone: 'success' | 'error', message: string) => {
    setToast({ tone, message });
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 3200);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const flushProgressNow = useCallback(() => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const snap = latestProgressRef.current;
    if (!progressDirtyRef.current || !snap.epubCfi) return;
    progressDirtyRef.current = false;
    void saveEpubReadingProgress({
      bookId: snap.bookId,
      epubCfi: snap.epubCfi,
      percentComplete: snap.percentComplete,
      currentChapter: snap.currentChapter,
      currentChapterIndex: snap.currentChapterIndex,
    }).catch(() => {
      // Avoid crashing UI on transient IndexedDB write failures.
    });
  }, []);

  const scheduleProgressSave = useCallback((delayMs: number) => {
    progressDirtyRef.current = true;
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      const snap = latestProgressRef.current;
      if (!progressDirtyRef.current || !snap.epubCfi) return;
      progressDirtyRef.current = false;
      void saveEpubReadingProgress({
        bookId: snap.bookId,
        epubCfi: snap.epubCfi,
        percentComplete: snap.percentComplete,
        currentChapter: snap.currentChapter,
        currentChapterIndex: snap.currentChapterIndex,
      }).catch(() => {});
    }, delayMs);
  }, []);

  // Keep selectedExistingHighlight synced with live Dexie updates (or clear if deleted).
  useEffect(() => {
    if (!selectedExistingHighlight) return;
    const match = bookHighlights.find(
      (h) => h.id === selectedExistingHighlight.id,
    );
    if (!match) {
      setSelectedExistingHighlight(null);
    } else if (match.color !== selectedExistingHighlight.color) {
      setSelectedExistingHighlight(match);
    }
  }, [bookHighlights, selectedExistingHighlight]);

  const syncAnnotations = useCallback((forceRefresh = false) => {
    const rendition = renditionRef.current;
    if (!rendition) return;

    const currentHighlights = bookHighlightsRef.current.filter(
      (h) => isValidEpubCfiFormat(h.epubCfi),
    );
    const activeTheme = readingThemeRef.current;
    const activeFocus = focusedIdRef.current;
    const applied = appliedMarksRef.current;

    const validIds = new Set(currentHighlights.map((h) => h.id));

    // Remove stale or deleted highlights
    for (const [id, meta] of applied.entries()) {
      if (forceRefresh || !validIds.has(id)) {
        try {
          rendition.annotations.remove(meta.cfi, 'highlight');
        } catch {
          // Annotation may belong to an unloaded section.
        }
        applied.delete(id);
      }
    }

    // Add or update active highlights
    for (const hl of currentHighlights) {
      const cfi = hl.epubCfi!;
      const isFocused = activeFocus === hl.id;
      const prev = applied.get(hl.id);
      if (
        !forceRefresh &&
        prev &&
        prev.cfi === cfi &&
        prev.color === hl.color &&
        prev.focused === isFocused &&
        prev.theme === activeTheme
      ) {
        continue;
      }

      if (prev) {
        try {
          rendition.annotations.remove(prev.cfi, 'highlight');
        } catch {
          // Ignore removal errors on unloaded sections.
        }
      }

      try {
        rendition.annotations.highlight(
          cfi,
          { id: hl.id },
          () => {
            lastHighlightTapAtRef.current = Date.now();
            setPendingSelection(null);
            setActiveFocusedHighlightId(hl.id);
            setSelectedExistingHighlight(hl);
          },
          'margin-hl',
          getEpubHighlightStyles(hl.color, activeTheme, isFocused),
        );
        applied.set(hl.id, {
          cfi,
          color: hl.color,
          focused: isFocused,
          theme: activeTheme,
        });
      } catch {
        // Ignore highlights whose CFI cannot resolve in the active view.
      }
    }
  }, []);

  // Sync annotations whenever highlights, theme, or focused highlight updates.
  useEffect(() => {
    if (!isReady) return;
    syncAnnotations(false);
  }, [bookHighlights, readingTheme, activeFocusedHighlightId, isReady, syncAnnotations]);

  // Apply reading theme & font size immediately to all live EPUB iframes (no resize/reload workaround).
  useEffect(() => {
    const rendition = renditionRef.current;
    if (!rendition || !isReady) return;

    applyEpubThemeToRendition(rendition, readingTheme, fontSizePercent);

    // Refresh annotation positions & colors after any font-size reflow completes.
    const timer = window.setTimeout(() => {
      applyEpubThemeToRendition(rendition, readingThemeRef.current, fontSizePercentRef.current);
      syncAnnotations(true);
    }, 80);

    return () => window.clearTimeout(timer);
  }, [readingTheme, fontSizePercent, isReady, syncAnnotations]);

  // Persist user reading preferences
  useEffect(() => {
    saveEpubReaderPreferences({
      fontSizePercent,
      readingTheme,
      readingWidth,
    });
  }, [fontSizePercent, readingTheme, readingWidth]);

  // Reset book state on book change
  useEffect(() => {
    initialTargetCfiRef.current = targetCfi;
    setPendingSelection(null);
    setSelectedExistingHighlight(null);
    setActiveFocusedHighlightId(focusedHighlightId);
    setTocOpen(false);
    setLoadError(null);
    setIsReady(false);
    appliedMarksRef.current.clear();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book.id]);

  // Load and render EPUB from IndexedDB
  useEffect(() => {
    let active = true;
    let openedBook: Book | null = null;
    let openedRendition: Rendition | null = null;
    const appliedRefMap = appliedMarksRef.current;
    const iframeCleanups = new Set<() => void>();
    initialDisplayCfiRef.current = null;
    hasUserMovedRef.current = Boolean(
      initialTargetCfiRef.current &&
        isValidEpubCfiFormat(initialTargetCfiRef.current),
    );

    const handleKeyDownInFrame = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const isEditing =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (isEditing) return;

      if (event.key === 'ArrowRight' || event.key === 'PageDown') {
        event.preventDefault();
        void openedRendition?.next();
      } else if (event.key === 'ArrowLeft' || event.key === 'PageUp') {
        event.preventDefault();
        void openedRendition?.prev();
      } else if (event.key === 'Escape') {
        setPendingSelection(null);
        setSelectedExistingHighlight(null);
      }
    };

    const loadBook = async () => {
      setIsLoading(true);
      setLoadError(null);
      setIsReady(false);
      locationsReadyRef.current = false;
      appliedRefMap.clear();

      try {
        const [record, savedProgress] = await Promise.all([
          getBookWithBlob(book.id),
          getReadingProgress(book.id),
        ]);
        if (!active) return;

        if (!record) {
          setLoadError(
            'This book could not be found in your local library. It may have been removed.',
          );
          return;
        }

        if (!record.fileBlob || record.fileBlob.size === 0) {
          setLoadError('The stored EPUB file for this book appears to be empty.');
          return;
        }

        const mountEl = viewerRef.current;
        if (!mountEl) {
          setLoadError('Could not initialize the EPUB reading surface.');
          return;
        }

        mountEl.innerHTML = '';

        const buffer = await record.fileBlob.arrayBuffer();
        if (!active) return;

        openedBook = ePub(buffer);
        epubBookRef.current = openedBook;

        await openedBook.ready;
        if (!active) {
          openedBook.destroy();
          return;
        }

        const spineAny = openedBook.spine as unknown as {
          items?: Array<{ href?: string; index?: number }>;
        };
        const rawSpine = Array.isArray(spineAny?.items) ? spineAny.items : [];
        if (rawSpine.length === 0) {
          setLoadError(
            'This EPUB file does not contain any readable sections or chapters.',
          );
          return;
        }

        const parsedSpine: SpineItemInfo[] = rawSpine.map((item, idx) => ({
          index: typeof item.index === 'number' ? item.index : idx,
          href: typeof item.href === 'string' ? item.href : '',
        }));
        spineItemsRef.current = parsedSpine;
        setTotalSpineItems(parsedSpine.length);

        const hrefMap = new Map<string, number>();
        for (const item of parsedSpine) {
          const norm = normalizeEpubHref(item.href);
          if (norm) hrefMap.set(norm, item.index);
        }
        hrefToSpineIndexRef.current = hrefMap;

        // Extract live navigation TOC (or fallback cleanly to empty)
        let resolvedToc: TocItem[] = [];
        try {
          const nav = await openedBook.loaded.navigation;
          resolvedToc = flattenEpubToc(nav?.toc);
        } catch {
          resolvedToc = Array.isArray(record.toc) ? record.toc : [];
        }
        if (!active) return;
        tocRef.current = resolvedToc;
        setTocItems(resolvedToc);

        const wrapperRect = viewerWrapperRef.current?.getBoundingClientRect();
        const initialWidth = Math.max(280, Math.floor(wrapperRect?.width || 760));
        const initialHeight = Math.max(360, Math.floor(wrapperRect?.height || 580));

        openedRendition = openedBook.renderTo(mountEl, {
          width: initialWidth,
          height: initialHeight,
          flow: 'paginated',
          spread: 'none',
          allowScriptedContent: false,
        });
        renditionRef.current = openedRendition;

        // Inject active theme and attach page-turn touch/tap gestures inside every chapter iframe.
        openedRendition.hooks.content.register((contents: Contents) => {
          applyEpubThemeToDocument(
            contents?.document,
            readingThemeRef.current,
            fontSizePercentRef.current,
          );

          const doc = contents?.document;
          const win = contents?.window;
          if (!doc || !win) return;

          const toParentClientX = (iframeClientX: number): number => {
            const frameEl = win.frameElement as HTMLElement | null;
            if (!frameEl) return iframeClientX;
            return frameEl.getBoundingClientRect().left + iframeClientX;
          };

          let swipeStart: {
            x: number;
            y: number;
            time: number;
            hadSelection: boolean;
            touchCount: number;
          } | null = null;
          let pointerDown: {
            x: number;
            y: number;
            hadSelection: boolean;
          } | null = null;
          let lastIframeSwipeAt = 0;

          const onTouchStart = (event: TouchEvent) => {
            if (event.touches.length !== 1) {
              swipeStart = null;
              return;
            }
            const touch = event.touches[0];
            swipeStart = {
              x: toParentClientX(touch.clientX),
              y: touch.clientY,
              time: Date.now(),
              hadSelection:
                Boolean(pendingSelectionRef.current) ||
                Boolean(selectedExistingHighlightRef.current) ||
                hasNonCollapsedSelection(win),
              touchCount: event.touches.length,
            };
          };

          const onTouchEnd = (event: TouchEvent) => {
            const start = swipeStart;
            swipeStart = null;
            if (!start || start.touchCount !== 1 || event.changedTouches.length !== 1) {
              return;
            }
            if (isInteractiveTarget(event.target)) return;
            if (Date.now() - lastHighlightTapAtRef.current < 300) return;

            const touch = event.changedTouches[0];
            const endX = toParentClientX(touch.clientX);
            const direction = classifyHorizontalSwipe({
              dx: endX - start.x,
              dy: touch.clientY - start.y,
              durationMs: Date.now() - start.time,
              hasSelection:
                Boolean(pendingSelectionRef.current) ||
                hasNonCollapsedSelection(win),
              hadSelectionAtStart: start.hadSelection,
            });
            if (!direction) return;

            lastIframeSwipeAt = Date.now();
            if (direction === 'next') {
              void openedRendition?.next();
            } else {
              void openedRendition?.prev();
            }
          };

          const onTouchCancel = () => {
            swipeStart = null;
          };

          const onPointerDown = (event: PointerEvent) => {
            if (event.button !== 0 && event.pointerType === 'mouse') {
              pointerDown = null;
              return;
            }
            pointerDown = {
              x: toParentClientX(event.clientX),
              y: event.clientY,
              hadSelection:
                Boolean(pendingSelectionRef.current) ||
                Boolean(selectedExistingHighlightRef.current) ||
                hasNonCollapsedSelection(win),
            };
          };

          const onClick = (event: globalThis.MouseEvent) => {
            const down = pointerDown;
            pointerDown = null;

            if (Date.now() - lastIframeSwipeAt < 350) return;
            if (Date.now() - lastHighlightTapAtRef.current < 300) return;
            if (isInteractiveTarget(event.target)) return;

            const boxEl = viewerWrapperRef.current ?? readingWellRef.current;
            if (!boxEl) return;
            const rect = boxEl.getBoundingClientRect();

            const parentX = toParentClientX(event.clientX);
            const parentY = event.clientY;
            const pointerDelta = down
              ? Math.hypot(parentX - down.x, parentY - down.y)
              : 0;

            const direction = classifyEdgeTap({
              clientX: parentX,
              containerLeft: rect.left,
              containerWidth: rect.width,
              pointerDelta,
              clickDetail: event.detail,
              hasSelection:
                Boolean(pendingSelectionRef.current) ||
                hasNonCollapsedSelection(win),
              hadSelectionAtStart: Boolean(down?.hadSelection),
            });

            if (direction === 'next') {
              void openedRendition?.next();
            } else if (direction === 'prev') {
              void openedRendition?.prev();
            }
          };

          doc.addEventListener('touchstart', onTouchStart, { passive: true });
          doc.addEventListener('touchend', onTouchEnd, { passive: true });
          doc.addEventListener('touchcancel', onTouchCancel, { passive: true });
          doc.addEventListener('pointerdown', onPointerDown, { passive: true });
          doc.addEventListener('click', onClick);

          const cleanup = () => {
            doc.removeEventListener('touchstart', onTouchStart);
            doc.removeEventListener('touchend', onTouchEnd);
            doc.removeEventListener('touchcancel', onTouchCancel);
            doc.removeEventListener('pointerdown', onPointerDown);
            doc.removeEventListener('click', onClick);
            iframeCleanups.delete(cleanup);
          };
          iframeCleanups.add(cleanup);
          contents.on?.('unload', cleanup);
        });

        // Track location changes and save reading progress reliably
        openedRendition.on('relocated', (location: Location) => {
          if (!active || !location?.start) return;
          const cfi = location.start.cfi;
          const spineIdx =
            typeof location.start.index === 'number'
              ? location.start.index
              : 0;
          const href = location.start.href ?? '';

          setCurrentSpineIndex(spineIdx);
          setAtStart(Boolean(location.atStart));
          setAtEnd(Boolean(location.atEnd));

          const chapterMeta = resolveChapterForSpinePosition(
            href,
            spineIdx,
            tocRef.current,
            hrefToSpineIndexRef.current,
          );
          const resolvedLabel =
            chapterMeta.chapter !== 'Unassigned'
              ? chapterMeta.chapter
              : '';
          setCurrentChapter(resolvedLabel);

          // Compute accurate percentage from generated locations when ready, else spine index.
          let pct = 0;
          if (locationsReadyRef.current && openedBook?.locations && cfi) {
            try {
              const rawPct = openedBook.locations.percentageFromCfi(cfi);
              if (Number.isFinite(rawPct)) {
                pct = Math.round(rawPct * 100);
              }
            } catch {
              pct = Math.round(((spineIdx + 1) / Math.max(1, parsedSpine.length)) * 100);
            }
          } else if (typeof location.start.percentage === 'number' && location.start.percentage > 0) {
            pct = Math.round(location.start.percentage * 100);
          } else {
            pct = Math.round(((spineIdx + 1) / Math.max(1, parsedSpine.length)) * 100);
          }
          pct = Math.min(100, Math.max(0, pct));
          setPercentComplete(pct);

          if (cfi) {
            if (initialDisplayCfiRef.current === null) {
              initialDisplayCfiRef.current = cfi;
            } else if (cfi !== initialDisplayCfiRef.current) {
              hasUserMovedRef.current = true;
            }

            latestProgressRef.current = {
              bookId: book.id,
              epubCfi: cfi,
              percentComplete: pct,
              currentChapter: resolvedLabel || null,
              currentChapterIndex: spineIdx,
            };
            if (hasUserMovedRef.current) {
              scheduleProgressSave(PROGRESS_DEBOUNCE_MS);
            }
          }

          setPendingSelection(null);
        });

        // Reapply active theme & marks whenever a chapter renders or finishes displaying
        openedRendition.on('rendered', () => {
          if (!active) return;
          applyEpubThemeToRendition(
            openedRendition,
            readingThemeRef.current,
            fontSizePercentRef.current,
          );
          syncAnnotations(true);
        });

        // Capture real text selections inside the EPUB iframe
        openedRendition.on('selected', (cfiRange: string, contents: Contents) => {
          if (!active) return;
          try {
            const sel = contents?.window?.getSelection?.();
            const text = normalizeSelectedText(sel?.toString() ?? '');
            if (!text || !cfiRange) return;

            const activeLoc = openedRendition?.currentLocation() as unknown as
              | Location
              | undefined;
            const spineIndex =
              typeof activeLoc?.start?.index === 'number'
                ? activeLoc.start.index
                : typeof contents?.sectionIndex === 'number'
                  ? contents.sectionIndex
                  : null;
            const href = activeLoc?.start?.href ?? null;

            setSelectedExistingHighlight(null);
            setPendingSelection({
              selectedText: text,
              cfiRange,
              spineIndex,
              href,
              contents,
            });
          } catch {
            // Ignore transient selection reads inside detached iframes.
          }
        });

        openedRendition.on('keyup', handleKeyDownInFrame);
        openedRendition.on('click', () => {
          // Clicking blank text dismisses focused highlight bar if selection is empty.
          setSelectedExistingHighlight(null);
        });

        // Determine safe start position (explicit quote target > saved CFI > book start)
        const desiredTarget =
          initialTargetCfiRef.current && isValidEpubCfiFormat(initialTargetCfiRef.current)
            ? initialTargetCfiRef.current
            : savedProgress?.epubCfi && isValidEpubCfiFormat(savedProgress.epubCfi)
              ? savedProgress.epubCfi
              : undefined;

        if (initialTargetCfiRef.current) {
          initialTargetCfiRef.current = null;
          onTargetConsumedRef.current?.();
        }

        try {
          if (desiredTarget) {
            await openedRendition.display(desiredTarget);
          } else {
            await openedRendition.display();
          }
        } catch {
          // Saved CFI may be invalid or chapter restructured — safely fall back to book start.
          await openedRendition.display();
          if (active && desiredTarget) {
            showToast(
              'error',
              'Saved reading position could not be restored. Opened at the start of the book.',
            );
          }
        }

        if (!active) return;
        setIsReady(true);
        syncAnnotations(true);

        // Generate approximate location indices asynchronously so progress % is smooth without blocking open.
        const bookForLocations = openedBook;
        window.setTimeout(() => {
          if (!active || !bookForLocations) return;
          bookForLocations.locations
            .generate(1600)
            .then(() => {
              if (!active) return;
              locationsReadyRef.current = true;
              const currentCfi = latestProgressRef.current.epubCfi;
              if (currentCfi && bookForLocations.locations) {
                try {
                  const pct = Math.min(
                    100,
                    Math.max(
                      0,
                      Math.round(
                        bookForLocations.locations.percentageFromCfi(currentCfi) * 100,
                      ),
                    ),
                  );
                  setPercentComplete(pct);
                  latestProgressRef.current.percentComplete = pct;
                  if (hasUserMovedRef.current) {
                    scheduleProgressSave(100);
                  }
                } catch {
                  // Keep existing spine-based percentage.
                }
              }
            })
            .catch(() => {
              // Some malformed EPUBs cannot generate global locations; fallback percentage stays active.
            });
        }, 250);
      } catch (error) {
        if (!active) return;
        setLoadError(classifyEpubError(error));
      } finally {
        if (active) {
          setIsLoading(false);
        }
      }
    };

    void loadBook();

    return () => {
      active = false;
      flushProgressNow();
      appliedRefMap.clear();
      for (const cleanup of Array.from(iframeCleanups)) {
        cleanup();
      }
      if (openedRendition) {
        try {
          openedRendition.destroy();
        } catch {
          // Ignore teardown errors.
        }
      }
      if (openedBook) {
        try {
          openedBook.destroy();
        } catch {
          // Ignore teardown errors.
        }
      }
      renditionRef.current = null;
      epubBookRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book.id, flushProgressNow, scheduleProgressSave, syncAnnotations, showToast]);

  // Handle jump-to-quote requests while the same EPUB is already open
  useEffect(() => {
    const rendition = renditionRef.current;
    if (!rendition || !isReady) return;
    if (navigationRequestId === lastNavRequestRef.current) return;
    lastNavRequestRef.current = navigationRequestId;

    if (targetCfi && isValidEpubCfiFormat(targetCfi)) {
      hasUserMovedRef.current = true;
      setActiveFocusedHighlightId(focusedHighlightId ?? null);
      setPendingSelection(null);
      setSelectedExistingHighlight(null);
      void rendition
        .display(targetCfi)
        .then(() => {
          syncAnnotations(true);
        })
        .catch(() => {
          showToast('error', 'Could not navigate to this quote location.');
        });
      onTargetConsumedRef.current?.();
    }
  }, [targetCfi, focusedHighlightId, navigationRequestId, isReady, syncAnnotations, showToast]);

  // ResizeObserver keeps EPUB layout crisp across window resize, width change, tablet rotation, and fullscreen
  useEffect(() => {
    if (!isReady) return;
    const wrapper = viewerWrapperRef.current;
    if (!wrapper) return;

    let rafId: number | null = null;
    const applyResize = () => {
      const rendition = renditionRef.current;
      if (!rendition) return;
      const rect = wrapper.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      try {
        rendition.resize(Math.floor(rect.width), Math.floor(rect.height));
        window.setTimeout(() => {
          syncAnnotations(true);
        }, 80);
      } catch {
        // Ignore resize calls during teardown.
      }
    };

    const scheduleResize = () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(applyResize);
    };

    scheduleResize();

    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(scheduleResize);
    observer.observe(wrapper);
    return () => {
      observer.disconnect();
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [isReady, readingWidth, isFullscreen, syncAnnotations]);

  // Flush reading progress on tab hide / unload
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flushProgressNow();
    };
    window.addEventListener('beforeunload', flushProgressNow);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('beforeunload', flushProgressNow);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [flushProgressNow]);

  // Fullscreen sync
  useEffect(() => {
    const onFsChange = () => {
      setIsNativeFullscreen(document.fullscreenElement === containerRef.current);
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleFullscreen = useCallback(async () => {
    const el = containerRef.current;
    if (!el) return;
    if (isFallbackFullscreen) {
      setIsFallbackFullscreen(false);
      return;
    }
    if (document.fullscreenElement === el) {
      try {
        await document.exitFullscreen();
      } catch {
        setIsNativeFullscreen(false);
      }
      return;
    }
    if (typeof el.requestFullscreen === 'function') {
      try {
        await el.requestFullscreen();
        return;
      } catch {
        // Fallback when iframe or browser blocks native fullscreen.
      }
    }
    setIsFallbackFullscreen(true);
  }, [isFallbackFullscreen]);

  const handlePrevPage = useCallback(() => {
    void renditionRef.current?.prev();
  }, []);

  const handleNextPage = useCallback(() => {
    void renditionRef.current?.next();
  }, []);

  // Outer reading-well swipe & margin-tap handlers (outside iframe gutters)
  const wellSwipeRef = useRef<{
    x: number;
    y: number;
    time: number;
    hadSelection: boolean;
    touchCount: number;
  } | null>(null);
  const wellPointerRef = useRef<{
    x: number;
    y: number;
    hadSelection: boolean;
  } | null>(null);
  const lastWellSwipeAtRef = useRef<number>(0);

  const handleWellTouchStart = useCallback(
    (event: ReactTouchEvent<HTMLDivElement>) => {
      if (!isReady || isLoading || loadError || tocOpen) {
        wellSwipeRef.current = null;
        return;
      }
      if (event.touches.length !== 1) {
        wellSwipeRef.current = null;
        return;
      }
      const touch = event.touches[0];
      wellSwipeRef.current = {
        x: touch.clientX,
        y: touch.clientY,
        time: Date.now(),
        hadSelection:
          Boolean(pendingSelection) || Boolean(selectedExistingHighlight),
        touchCount: 1,
      };
    },
    [isReady, isLoading, loadError, tocOpen, pendingSelection, selectedExistingHighlight],
  );

  const handleWellTouchEnd = useCallback(
    (event: ReactTouchEvent<HTMLDivElement>) => {
      const start = wellSwipeRef.current;
      wellSwipeRef.current = null;
      if (!start || start.touchCount !== 1 || event.changedTouches.length !== 1) {
        return;
      }
      if (!isReady || isLoading || loadError || tocOpen) return;
      if (isInteractiveTarget(event.target)) return;
      if (Date.now() - lastHighlightTapAtRef.current < 300) return;

      const touch = event.changedTouches[0];
      const direction = classifyHorizontalSwipe({
        dx: touch.clientX - start.x,
        dy: touch.clientY - start.y,
        durationMs: Date.now() - start.time,
        hasSelection: Boolean(pendingSelection),
        hadSelectionAtStart: start.hadSelection,
      });
      if (!direction) return;

      lastWellSwipeAtRef.current = Date.now();
      if (direction === 'next') {
        handleNextPage();
      } else {
        handlePrevPage();
      }
    },
    [isReady, isLoading, loadError, tocOpen, pendingSelection, handleNextPage, handlePrevPage],
  );

  const handleWellPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (!isReady || isLoading || loadError || tocOpen) {
        wellPointerRef.current = null;
        return;
      }
      if (event.button !== 0 && event.pointerType === 'mouse') {
        wellPointerRef.current = null;
        return;
      }
      wellPointerRef.current = {
        x: event.clientX,
        y: event.clientY,
        hadSelection:
          Boolean(pendingSelection) || Boolean(selectedExistingHighlight),
      };
    },
    [isReady, isLoading, loadError, tocOpen, pendingSelection, selectedExistingHighlight],
  );

  const handleWellClick = useCallback(
    (event: MouseEvent<HTMLDivElement>) => {
      const down = wellPointerRef.current;
      wellPointerRef.current = null;

      if (Date.now() - lastWellSwipeAtRef.current < 350) return;
      if (Date.now() - lastHighlightTapAtRef.current < 300) return;
      if (!isReady || isLoading || loadError || tocOpen) return;
      if (isInteractiveTarget(event.target)) return;

      const wellEl = readingWellRef.current;
      if (!wellEl) return;
      const rect = wellEl.getBoundingClientRect();
      const pointerDelta = down
        ? Math.hypot(event.clientX - down.x, event.clientY - down.y)
        : 0;

      const direction = classifyEdgeTap({
        clientX: event.clientX,
        containerLeft: rect.left,
        containerWidth: rect.width,
        pointerDelta,
        clickDetail: event.detail,
        hasSelection: Boolean(pendingSelection),
        hadSelectionAtStart: Boolean(down?.hadSelection),
      });

      if (direction === 'next') {
        handleNextPage();
      } else if (direction === 'prev') {
        handlePrevPage();
      }
    },
    [isReady, isLoading, loadError, tocOpen, pendingSelection, handleNextPage, handlePrevPage],
  );

  const handlePrevChapter = useCallback(() => {
    const spine = spineItemsRef.current;
    if (spine.length === 0 || !renditionRef.current) return;
    const prevIdx = Math.max(0, currentSpineIndex - 1);
    const target = spine[prevIdx];
    if (target?.href) {
      void renditionRef.current.display(target.href);
    }
  }, [currentSpineIndex]);

  const handleNextChapter = useCallback(() => {
    const spine = spineItemsRef.current;
    if (spine.length === 0 || !renditionRef.current) return;
    const nextIdx = Math.min(spine.length - 1, currentSpineIndex + 1);
    const target = spine[nextIdx];
    if (target?.href) {
      void renditionRef.current.display(target.href);
    }
  }, [currentSpineIndex]);

  const handleJumpToTocItem = useCallback((href: string) => {
    const rendition = renditionRef.current;
    if (!rendition || !href) return;
    setTocOpen(false);
    void rendition.display(href).catch(() => {
      showToast('error', 'Could not open this chapter link.');
    });
  }, [showToast]);

  // Keyboard shortcuts on main window
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const isEditing =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (event.key === 'Escape') {
        if (tocOpen) {
          setTocOpen(false);
          return;
        }
        if (isFallbackFullscreen) {
          setIsFallbackFullscreen(false);
          return;
        }
        if (selectedExistingHighlight) {
          setSelectedExistingHighlight(null);
          return;
        }
      }

      if (isEditing || !isReady) return;
      if (event.key === 'ArrowRight' || event.key === 'PageDown') {
        event.preventDefault();
        handleNextPage();
      } else if (event.key === 'ArrowLeft' || event.key === 'PageUp') {
        event.preventDefault();
        handlePrevPage();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    isReady,
    tocOpen,
    isFallbackFullscreen,
    selectedExistingHighlight,
    handleNextPage,
    handlePrevPage,
  ]);

  const handleSaveHighlight = useCallback(async () => {
    if (!pendingSelection || isSavingHighlight) return;
    setIsSavingHighlight(true);
    try {
      const chapterMeta = resolveChapterForSpinePosition(
        pendingSelection.href,
        pendingSelection.spineIndex,
        tocRef.current,
        hrefToSpineIndexRef.current,
      );

      const saved = await saveEpubHighlight({
        bookId: book.id,
        selectedText: pendingSelection.selectedText,
        epubCfi: pendingSelection.cfiRange,
        spineIndex: pendingSelection.spineIndex,
        color: highlightColor,
        chapter: chapterMeta.chapter,
        chapterOrder: chapterMeta.chapterOrder,
      });

      try {
        pendingSelection.contents?.window?.getSelection?.()?.removeAllRanges();
      } catch {
        // Ignore selection clear error on detached iframe.
      }
      setPendingSelection(null);
      setActiveFocusedHighlightId(saved.id);
      showToast('success', 'Highlight saved.');
    } catch (error) {
      showToast(
        'error',
        error instanceof Error ? error.message : 'Unable to save highlight.',
      );
    } finally {
      setIsSavingHighlight(false);
    }
  }, [pendingSelection, isSavingHighlight, book.id, highlightColor, showToast]);

  const handleCancelSelection = useCallback(() => {
    try {
      pendingSelection?.contents?.window?.getSelection?.()?.removeAllRanges();
    } catch {
      // Ignore selection clear error.
    }
    setPendingSelection(null);
  }, [pendingSelection]);

  const handleUpdateFocusedColor = useCallback(
    async (color: HighlightColor) => {
      if (!selectedExistingHighlight) return;
      try {
        await updateHighlightColor(selectedExistingHighlight.id, color);
      } catch (error) {
        showToast(
          'error',
          error instanceof Error ? error.message : 'Could not update color.',
        );
      }
    },
    [selectedExistingHighlight, showToast],
  );

  const handleDeleteFocusedHighlight = useCallback(async () => {
    if (!selectedExistingHighlight) return;
    const id = selectedExistingHighlight.id;
    try {
      await deleteHighlight(id);
      setSelectedExistingHighlight(null);
      setActiveFocusedHighlightId(null);
      showToast('success', 'Highlight deleted.');
    } catch (error) {
      showToast(
        'error',
        error instanceof Error ? error.message : 'Could not delete highlight.',
      );
    }
  }, [selectedExistingHighlight, showToast]);

  const handleBackClick = () => {
    flushProgressNow();
    if (document.fullscreenElement === containerRef.current) {
      void document.exitFullscreen().catch(() => {});
    }
    setIsFallbackFullscreen(false);
    onBackToLibrary();
  };

  const activeThemePalette = EPUB_THEME_STYLES[readingTheme];

  return (
    <div
      ref={containerRef}
      className={`flex flex-col border border-line bg-canvas overflow-hidden ${
        isFullscreen
          ? 'fixed inset-0 z-50 border-0 rounded-none h-screen w-screen'
          : 'rounded-lg h-[calc(100vh-8.5rem)] lg:h-[calc(100vh-6rem)] min-h-[460px]'
      }`}
    >
      {/* Unified Reader Toolbar */}
      <header className="shrink-0 bg-surface border-b border-line px-3 py-2 sm:px-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={handleBackClick}
            className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-md text-ink-secondary hover:bg-surface-subtle hover:text-ink transition-colors cursor-pointer shrink-0"
            aria-label="Back to My Library"
            title="Back to My Library"
          >
            <ArrowLeft size={18} strokeWidth={1.75} />
          </button>

          <button
            type="button"
            disabled={!isReady}
            onClick={() => setTocOpen((prev) => !prev)}
            aria-expanded={tocOpen}
            aria-label="Toggle table of contents"
            title="Table of contents"
            className={`min-w-[38px] min-h-[38px] px-2.5 flex items-center gap-1.5 rounded-md border text-xs font-medium transition-colors cursor-pointer shrink-0 disabled:opacity-40 ${
              tocOpen
                ? 'bg-accent-soft border-accent text-accent'
                : 'border-line bg-canvas text-ink-secondary hover:text-ink hover:bg-surface-subtle'
            }`}
          >
            <List size={15} />
            <span className="hidden sm:inline">Contents</span>
          </button>

          <div className="min-w-0 pl-1">
            <p className="font-serif text-sm font-medium text-ink truncate max-w-[180px] sm:max-w-[260px]">
              {book.title}
            </p>
            <p className="text-[11px] text-ink-muted truncate max-w-[180px] sm:max-w-[260px]">
              {currentChapter || (totalSpineItems > 0 ? `Section ${currentSpineIndex + 1} of ${totalSpineItems}` : 'EPUB')}
            </p>
          </div>
        </div>

        {/* Navigation & typography controls */}
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          {/* Chapter & page navigation */}
          <div className="inline-flex items-center rounded-md border border-line bg-canvas">
            <button
              type="button"
              disabled={!isReady || currentSpineIndex <= 0}
              onClick={handlePrevChapter}
              aria-label="Previous chapter"
              title="Previous chapter"
              className="min-w-[34px] min-h-[34px] flex items-center justify-center text-ink-secondary hover:text-ink hover:bg-surface-subtle disabled:opacity-35 cursor-pointer rounded-l-md"
            >
              <SkipBack size={14} />
            </button>
            <button
              type="button"
              disabled={!isReady || atStart}
              onClick={handlePrevPage}
              aria-label="Previous page"
              title="Previous page"
              className="min-w-[34px] min-h-[34px] flex items-center justify-center text-ink-secondary hover:text-ink hover:bg-surface-subtle disabled:opacity-35 cursor-pointer border-l border-line"
            >
              <ChevronLeft size={16} />
            </button>
            <span className="px-2.5 font-mono text-[11px] tabular-nums text-ink-secondary select-none whitespace-nowrap">
              {percentComplete}%
            </span>
            <button
              type="button"
              disabled={!isReady || atEnd}
              onClick={handleNextPage}
              aria-label="Next page"
              title="Next page"
              className="min-w-[34px] min-h-[34px] flex items-center justify-center text-ink-secondary hover:text-ink hover:bg-surface-subtle disabled:opacity-35 cursor-pointer border-l border-line"
            >
              <ChevronRight size={16} />
            </button>
            <button
              type="button"
              disabled={!isReady || currentSpineIndex >= totalSpineItems - 1}
              onClick={handleNextChapter}
              aria-label="Next chapter"
              title="Next chapter"
              className="min-w-[34px] min-h-[34px] flex items-center justify-center text-ink-secondary hover:text-ink hover:bg-surface-subtle disabled:opacity-35 cursor-pointer border-l border-line rounded-r-md"
            >
              <SkipForward size={14} />
            </button>
          </div>

          {/* Font size */}
          <div className="inline-flex items-center rounded-md border border-line bg-canvas">
            <button
              type="button"
              disabled={!isReady || fontSizePercent <= MIN_EPUB_FONT_SIZE}
              onClick={() =>
                setFontSizePercent((prev) => clampEpubFontSize(prev - EPUB_FONT_STEP))
              }
              aria-label="Decrease font size"
              title="Decrease font size"
              className="min-w-[32px] min-h-[34px] flex items-center justify-center text-ink-secondary hover:text-ink hover:bg-surface-subtle disabled:opacity-35 cursor-pointer rounded-l-md"
            >
              <Minus size={13} />
            </button>
            <span className="px-2 font-mono text-[11px] tabular-nums text-ink select-none">
              {fontSizePercent}%
            </span>
            <button
              type="button"
              disabled={!isReady || fontSizePercent >= MAX_EPUB_FONT_SIZE}
              onClick={() =>
                setFontSizePercent((prev) => clampEpubFontSize(prev + EPUB_FONT_STEP))
              }
              aria-label="Increase font size"
              title="Increase font size"
              className="min-w-[32px] min-h-[34px] flex items-center justify-center text-ink-secondary hover:text-ink hover:bg-surface-subtle disabled:opacity-35 cursor-pointer border-l border-line rounded-r-md"
            >
              <Plus size={13} />
            </button>
          </div>

          {/* Reading Theme (Light / Sepia / Dark) */}
          <div
            role="group"
            aria-label="EPUB reading theme"
            className="inline-flex items-center rounded-md border border-line bg-canvas p-0.5"
          >
            {(['light', 'sepia', 'dark'] as const).map((t) => {
              const active = readingTheme === t;
              return (
                <button
                  key={t}
                  type="button"
                  onClick={() => setReadingTheme(t)}
                  aria-pressed={active}
                  title={`${EPUB_THEME_STYLES[t].label} reading theme`}
                  className={`px-2 min-h-[30px] rounded-[4px] text-[11px] font-medium transition-colors cursor-pointer ${
                    active
                      ? 'bg-accent text-accent-ink'
                      : 'text-ink-secondary hover:text-ink'
                  }`}
                >
                  {EPUB_THEME_STYLES[t].label}
                </button>
              );
            })}
          </div>

          {/* Width toggle (desktop/tablet) */}
          <select
            value={readingWidth}
            onChange={(event) =>
              setReadingWidth(event.target.value as EpubReadingWidth)
            }
            aria-label="Reading width"
            className="hidden md:block min-h-[34px] px-2 py-1 rounded-md border border-line bg-canvas text-[11px] font-medium text-ink-secondary cursor-pointer"
          >
            <option value="narrow">Narrow</option>
            <option value="comfortable">Normal</option>
            <option value="wide">Wide</option>
          </select>

          <button
            type="button"
            onClick={toggleFullscreen}
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
            title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
            className="min-w-[36px] min-h-[34px] flex items-center justify-center rounded-md border border-line bg-canvas text-ink-secondary hover:text-ink hover:bg-surface-subtle transition-colors cursor-pointer"
          >
            {isFullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          </button>
        </div>
      </header>

      {/* Main Reading Well */}
      <div
        ref={readingWellRef}
        onTouchStart={handleWellTouchStart}
        onTouchEnd={handleWellTouchEnd}
        onTouchCancel={() => {
          wellSwipeRef.current = null;
        }}
        onPointerDown={handleWellPointerDown}
        onClick={handleWellClick}
        className="relative flex-1 min-h-0 flex justify-center overflow-hidden transition-colors duration-150"
        style={{
          backgroundColor: isLoading || loadError
            ? undefined
            : readingTheme === 'dark'
              ? '#0B0C0B'
              : readingTheme === 'sepia'
                ? '#E7DEC8'
                : '#EBEBE6',
        }}
      >
        {/* Table of Contents Slide-Over Drawer */}
        {tocOpen ? (
          <div className="absolute inset-0 z-40 flex">
            <div
              className="fixed lg:absolute inset-0 bg-black/35"
              onClick={() => setTocOpen(false)}
              aria-hidden="true"
            />
            <aside
              role="dialog"
              aria-label="Table of contents"
              className="relative z-10 w-80 max-w-[85%] h-full bg-surface border-r border-line flex flex-col shadow-lg"
            >
              <div className="px-4 py-3 border-b border-line flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="font-serif text-base font-medium text-ink">
                    Table of Contents
                  </h2>
                  <p className="text-[11px] text-ink-muted truncate">
                    {tocItems.length > 0
                      ? `${tocItems.length} ${tocItems.length === 1 ? 'entry' : 'entries'}`
                      : 'No navigation metadata'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setTocOpen(false)}
                  aria-label="Close table of contents"
                  className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-md text-ink-muted hover:bg-surface-subtle hover:text-ink cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto py-2">
                {tocItems.length > 0 ? (
                  <ul className="divide-y divide-line/60">
                    {tocItems.map((item) => {
                      const isActive =
                        currentChapter &&
                        item.label.trim().toLowerCase() ===
                          currentChapter.trim().toLowerCase();
                      return (
                        <li key={`${item.id}-${item.order}`}>
                          <button
                            type="button"
                            onClick={() => handleJumpToTocItem(item.href)}
                            style={{ paddingLeft: `${16 + item.level * 14}px` }}
                            className={`w-full text-left pr-4 py-2.5 text-sm transition-colors cursor-pointer ${
                              isActive
                                ? 'bg-accent-soft text-accent font-medium'
                                : 'text-ink-secondary hover:bg-surface-subtle hover:text-ink'
                            }`}
                          >
                            <span className="line-clamp-2">{item.label}</span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <div className="px-5 py-8 text-xs leading-relaxed text-ink-muted">
                    This EPUB does not include a table of contents. Use the previous and next chapter buttons in the toolbar to navigate sections.
                  </div>
                )}
              </div>
            </aside>
          </div>
        ) : null}

        {/* Loading Overlay */}
        {isLoading ? (
          <div
            role="status"
            aria-live="polite"
            className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 text-center px-6 bg-canvas"
          >
            <Loader2 size={24} className="animate-spin text-accent" />
            <p className="font-serif text-lg text-ink">Opening EPUB…</p>
            <p className="text-xs text-ink-muted max-w-xs">
              Unpacking chapters and restoring your saved reading position.
            </p>
          </div>
        ) : null}

        {/* Error Overlay */}
        {loadError ? (
          <div className="absolute inset-0 z-20 flex items-center justify-center px-4 bg-canvas">
            <div className="w-full max-w-md rounded-lg border border-danger-line bg-danger-soft p-6 text-center space-y-3">
              <div className="flex justify-center text-danger" aria-hidden="true">
                <AlertCircle size={24} />
              </div>
              <h3 className="font-serif text-lg font-medium text-ink">
                Unable to open EPUB
              </h3>
              <p className="text-sm leading-relaxed text-ink-secondary">
                {loadError}
              </p>
              <div className="pt-2">
                <Button variant="secondary" onClick={handleBackClick}>
                  Return to My Library
                </Button>
              </div>
            </div>
          </div>
        ) : null}

        {/* EPUB Reflowable Frame */}
        <div
          ref={viewerWrapperRef}
          className={`w-full h-full mx-auto transition-colors duration-150 ${EPUB_WIDTH_CLASSES[readingWidth]} ${
            loadError ? 'invisible' : 'visible'
          } border-x border-line/40 shadow-sm`}
          style={{ backgroundColor: activeThemePalette.containerBg }}
        >
          <div ref={viewerRef} className="w-full h-full" />
        </div>

        {/* Contextual Save Highlight Bar (reuses PDF reader component) */}
        {isReady && pendingSelection ? (
          <HighlightActionBar
            selectedText={pendingSelection.selectedText}
            selectedColor={highlightColor}
            isSaving={isSavingHighlight}
            onSelectColor={setHighlightColor}
            onSave={handleSaveHighlight}
            onCancel={handleCancelSelection}
          />
        ) : null}

        {/* Contextual Edit / Delete Existing Highlight Bar */}
        {isReady && !pendingSelection && selectedExistingHighlight ? (
          <div
            role="region"
            aria-label="Edit saved highlight"
            className="absolute bottom-4 left-1/2 -translate-x-1/2 z-40 w-[calc(100%-2rem)] max-w-lg rounded-lg border border-line-strong bg-surface px-4 py-3 shadow-[0_6px_28px_rgba(0,0,0,0.14)] dark:shadow-[0_8px_32px_rgba(0,0,0,0.55)] flex flex-wrap items-center justify-between gap-3"
          >
            <div className="flex items-center gap-1.5">
              {HIGHLIGHT_COLORS.map((colorOption) => {
                const active = selectedExistingHighlight.color === colorOption.id;
                return (
                  <button
                    key={colorOption.id}
                    type="button"
                    onClick={() => void handleUpdateFocusedColor(colorOption.id)}
                    aria-label={`Change color to ${colorOption.label}`}
                    aria-pressed={active}
                    className={`w-7 h-7 rounded-full flex items-center justify-center cursor-pointer ${
                      active
                        ? 'ring-2 ring-ink ring-offset-2 ring-offset-surface'
                        : 'opacity-75 hover:opacity-100'
                    }`}
                  >
                    <span
                      className={`w-5 h-5 rounded-full ${colorOption.swatchClass}`}
                      aria-hidden="true"
                    />
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-1.5">
              <Button
                variant="ghost"
                size="sm"
                leadingIcon={<Trash2 size={14} />}
                onClick={() => void handleDeleteFocusedHighlight()}
                className="min-h-[34px] text-danger hover:bg-danger-soft"
              >
                Delete
              </Button>
              <button
                type="button"
                onClick={() => {
                  setSelectedExistingHighlight(null);
                  setActiveFocusedHighlightId(null);
                }}
                aria-label="Dismiss highlight actions"
                className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-md text-ink-muted hover:bg-surface-subtle hover:text-ink cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
          </div>
        ) : null}

        {/* Thumb-friendly corner page buttons for effortless tablet & mouse navigation */}
        {isReady &&
        !isLoading &&
        !loadError &&
        !tocOpen &&
        !pendingSelection &&
        !selectedExistingHighlight ? (
          <>
            {!atStart ? (
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  handlePrevPage();
                }}
                aria-label="Previous page"
                title="Previous page"
                className="absolute bottom-5 left-4 z-30 w-11 h-11 rounded-full border border-line bg-surface/90 backdrop-blur-xs text-ink-secondary hover:text-ink hover:bg-surface shadow-sm flex items-center justify-center transition-all opacity-80 hover:opacity-100 active:scale-95 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2"
              >
                <ChevronLeft size={20} aria-hidden="true" />
              </button>
            ) : null}

            {!atEnd ? (
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  handleNextPage();
                }}
                aria-label="Next page"
                title="Next page"
                className="absolute bottom-5 right-4 z-30 w-11 h-11 rounded-full border border-line bg-surface/90 backdrop-blur-xs text-ink-secondary hover:text-ink hover:bg-surface shadow-sm flex items-center justify-center transition-all opacity-80 hover:opacity-100 active:scale-95 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2"
              >
                <ChevronRight size={20} aria-hidden="true" />
              </button>
            ) : null}
          </>
        ) : null}

        {/* Subtle toast confirmation */}
        {toast ? (
          <div
            role={toast.tone === 'error' ? 'alert' : 'status'}
            className={`absolute top-4 left-1/2 -translate-x-1/2 z-40 rounded-md border px-3.5 py-2 text-xs font-medium flex items-center gap-2 shadow-sm ${
              toast.tone === 'error'
                ? 'bg-danger-soft border-danger-line text-danger'
                : 'bg-accent-soft border-line text-accent'
            }`}
          >
            {toast.tone === 'error' ? (
              <AlertCircle size={14} className="shrink-0" />
            ) : (
              <CheckCircle2 size={14} className="shrink-0" />
            )}
            <span className="whitespace-nowrap">{toast.message}</span>
          </div>
        ) : null}
      </div>
    </div>
  );
}
