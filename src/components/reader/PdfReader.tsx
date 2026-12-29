import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Info,
  Loader2,
  Lock,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
  type TouchEvent as ReactTouchEvent,
} from 'react';
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from 'pdfjs-dist';
import {
  clampPageNumber,
  getBookWithBlob,
  getReadingProgress,
  saveReadingProgress,
  syncPdfPageCountMeta,
} from '../../db/bookService';
import { saveHighlight } from '../../db/highlightService';
import { usePageHighlights } from '../../hooks/useQuotesData';
import type {
  BookSummary,
  HighlightColor,
  OutlineChapterEntry,
} from '../../types';
import {
  extractPdfOutlineChapters,
  resolveChapterMetaForPage,
  type CapturedSelectionPayload,
} from '../../utils/highlightAnchors';
import { DEFAULT_HIGHLIGHT_COLOR } from '../../utils/highlightColors';
import {
  classifyPdfError,
  clampZoom,
  DEFAULT_ZOOM,
  ensurePdfWorkerConfigured,
  isAbortOrCancelError,
  pdfjsLib,
  ZOOM_STEP,
} from '../../utils/pdfEngine';
import {
  classifyEdgeTap,
  classifyHorizontalSwipe,
  hasNonCollapsedSelection,
  isInteractiveTarget,
} from '../../utils/readerNavigation';
import { Button } from '../ui/Button';
import { HighlightActionBar } from './HighlightActionBar';
import { PdfPageCanvas } from './PdfPageCanvas';
import { PdfReaderToolbar } from './PdfReaderToolbar';

interface PdfReaderProps {
  book: BookSummary;
  targetPage?: number | null;
  focusedHighlightId?: string | null;
  navigationRequestId?: number;
  onTargetConsumed?: () => void;
  onBackToLibrary: () => void;
}

const PROGRESS_PAGE_DEBOUNCE_MS = 350;
const PROGRESS_SCROLL_DEBOUNCE_MS = 650;
const FIT_WIDTH_PADDING_PX = 48;

export function PdfReader({
  book,
  targetPage = null,
  focusedHighlightId = null,
  navigationRequestId = 0,
  onTargetConsumed,
  onBackToLibrary,
}: PdfReaderProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const scrollViewportRef = useRef<HTMLDivElement>(null);

  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [totalPages, setTotalPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [scale, setScale] = useState(DEFAULT_ZOOM);
  const [isFitWidth, setIsFitWidth] = useState(true);
  const [basePageWidth, setBasePageWidth] = useState<number | null>(null);

  const [isLoadingDoc, setIsLoadingDoc] = useState(true);
  const [isRenderingPage, setIsRenderingPage] = useState(false);
  const [hasSelectableText, setHasSelectableText] = useState<boolean | null>(
    null,
  );
  const [loadError, setLoadError] = useState<string | null>(null);
  const [renderError, setRenderError] = useState<string | null>(null);

  // Password-protected PDF state
  const [passwordRequired, setPasswordRequired] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordInput, setPasswordInput] = useState('');
  const [submittedPassword, setSubmittedPassword] = useState<string | undefined>(
    undefined,
  );
  const [passwordAttempt, setPasswordAttempt] = useState(0);

  // Fullscreen state (native API with safe CSS fallback)
  const [isNativeFullscreen, setIsNativeFullscreen] = useState(false);
  const [isFallbackFullscreen, setIsFallbackFullscreen] = useState(false);
  const isFullscreen = isNativeFullscreen || isFallbackFullscreen;

  // Phase 3: Highlighting, chapter outline, and contextual feedback
  const pageHighlights = usePageHighlights(book.id, currentPage);
  const [outlineChapters, setOutlineChapters] = useState<OutlineChapterEntry[]>(
    [],
  );
  const [pendingSelection, setPendingSelection] =
    useState<CapturedSelectionPayload | null>(null);
  const [highlightColor, setHighlightColor] = useState<HighlightColor>(
    DEFAULT_HIGHLIGHT_COLOR,
  );
  const [isSavingHighlight, setIsSavingHighlight] = useState(false);
  const [unpositionedCount, setUnpositionedCount] = useState(0);
  const [activeFocusedHighlightId, setActiveFocusedHighlightId] = useState<
    string | null
  >(focusedHighlightId);
  const [toast, setToast] = useState<{
    tone: 'success' | 'error';
    message: string;
  } | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const initialTargetPageRef = useRef<number | null>(targetPage);
  const lastNavRequestRef = useRef<number>(navigationRequestId);
  const onTargetConsumedRef = useRef(onTargetConsumed);
  onTargetConsumedRef.current = onTargetConsumed;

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

  // Refs for reliable debounced progress persistence and unmount flushing
  const pendingScrollRestoreRef = useRef<number | null>(null);
  const suppressScrollSaveUntilRef = useRef<number>(0);
  const saveTimerRef = useRef<number | null>(null);
  const progressDirtyRef = useRef(false);
  const latestProgressRef = useRef<{
    bookId: string;
    currentPage: number;
    totalPages: number;
    scrollOffset: number;
  }>({
    bookId: book.id,
    currentPage: 1,
    totalPages: 0,
    scrollOffset: 0,
  });

  const flushProgressNow = useCallback(() => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const snapshot = latestProgressRef.current;
    if (!progressDirtyRef.current || snapshot.totalPages <= 0) return;
    progressDirtyRef.current = false;
    void saveReadingProgress({
      bookId: snapshot.bookId,
      currentPage: snapshot.currentPage,
      totalPages: snapshot.totalPages,
      scrollOffset: snapshot.scrollOffset,
    }).catch(() => {
      // Avoid crashing UI on transient IndexedDB write errors.
    });
  }, []);

  const scheduleProgressSave = useCallback((delayMs: number) => {
    progressDirtyRef.current = true;
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      const snapshot = latestProgressRef.current;
      if (!progressDirtyRef.current || snapshot.totalPages <= 0) return;
      progressDirtyRef.current = false;
      void saveReadingProgress({
        bookId: snapshot.bookId,
        currentPage: snapshot.currentPage,
        totalPages: snapshot.totalPages,
        scrollOffset: snapshot.scrollOffset,
      }).catch(() => {
        // Ignore transient write errors while reading continues.
      });
    }, delayMs);
  }, []);

  // Reset per-book state when book ID changes.
  useEffect(() => {
    setSubmittedPassword(undefined);
    setPasswordInput('');
    setPasswordRequired(false);
    setPasswordError(null);
    setPasswordAttempt(0);
    setBasePageWidth(null);
    setHasSelectableText(null);
    setRenderError(null);
    setLoadError(null);
    setIsFitWidth(true);
    setOutlineChapters([]);
    setPendingSelection(null);
    setUnpositionedCount(0);
    setActiveFocusedHighlightId(focusedHighlightId);
    initialTargetPageRef.current = targetPage;
    pendingScrollRestoreRef.current = null;
    // Only reset reader state when switching books; same-book quote jumps use navigationRequestId.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book.id]);

  // Load PDF Blob from IndexedDB -> ArrayBuffer -> PDFDocumentProxy
  useEffect(() => {
    ensurePdfWorkerConfigured();

    let active = true;
    let loadingTask: PDFDocumentLoadingTask | null = null;
    let openedDoc: PDFDocumentProxy | null = null;

    const loadDocument = async () => {
      setIsLoadingDoc(true);
      setLoadError(null);
      setRenderError(null);
      setPdfDoc(null);
      setTotalPages(0);
      setHasSelectableText(null);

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
          setLoadError('The stored PDF file for this book appears to be empty.');
          return;
        }

        const arrayBuffer = await record.fileBlob.arrayBuffer();
        if (!active) return;

        loadingTask = pdfjsLib.getDocument({
          data: new Uint8Array(arrayBuffer),
          password: submittedPassword,
        });

        openedDoc = await loadingTask.promise;
        if (!active) {
          void openedDoc.cleanup().catch(() => {});
          void loadingTask.destroy().catch(() => {});
          return;
        }

        const numPages = openedDoc.numPages;
        const explicitTarget = initialTargetPageRef.current;
        const safeStartPage = explicitTarget
          ? clampPageNumber(explicitTarget, numPages)
          : savedProgress
            ? clampPageNumber(savedProgress.currentPage, numPages)
            : 1;

        if (explicitTarget) {
          initialTargetPageRef.current = null;
          onTargetConsumedRef.current?.();
        }

        // Read start page width immediately so initial fit-to-width avoids layout jump.
        const initialPageObj = await openedDoc.getPage(safeStartPage);
        if (!active) {
          void openedDoc.cleanup().catch(() => {});
          void loadingTask.destroy().catch(() => {});
          return;
        }
        const baseViewport = initialPageObj.getViewport({ scale: 1 });
        setBasePageWidth(baseViewport.width);

        const viewportEl = scrollViewportRef.current;
        if (viewportEl && viewportEl.clientWidth > 0) {
          const targetScale = clampZoom(
            (viewportEl.clientWidth - FIT_WIDTH_PADDING_PX) / baseViewport.width,
          );
          setScale(targetScale);
        } else {
          setScale(DEFAULT_ZOOM);
        }

        setPasswordRequired(false);
        setPasswordError(null);
        setTotalPages(numPages);
        setCurrentPage(safeStartPage);
        setPdfDoc(openedDoc);

        // Extract optional outline chapter titles in background without blocking reader.
        void extractPdfOutlineChapters(openedDoc).then((chapters) => {
          if (active) setOutlineChapters(chapters);
        });

        if (
          !explicitTarget &&
          savedProgress &&
          typeof savedProgress.scrollOffset === 'number' &&
          savedProgress.scrollOffset > 0
        ) {
          pendingScrollRestoreRef.current = savedProgress.scrollOffset;
        } else {
          pendingScrollRestoreRef.current = 0;
        }

        latestProgressRef.current = {
          bookId: book.id,
          currentPage: safeStartPage,
          totalPages: numPages,
          scrollOffset: !explicitTarget ? savedProgress?.scrollOffset ?? 0 : 0,
        };
        // Persist verified page count quietly without bumping lastReadAt on book open.
        void syncPdfPageCountMeta(book.id, numPages).catch(() => {});
        if (explicitTarget) {
          progressDirtyRef.current = true;
          flushProgressNow();
        } else {
          progressDirtyRef.current = false;
        }
      } catch (error) {
        if (!active || isAbortOrCancelError(error)) return;
        const classified = classifyPdfError(error);
        if (classified.kind === 'password-required') {
          setPasswordRequired(true);
          setPasswordError(null);
        } else if (classified.kind === 'password-incorrect') {
          setPasswordRequired(true);
          setPasswordError(classified.message);
        } else {
          setPasswordRequired(false);
          setLoadError(classified.message);
        }
      } finally {
        if (active) {
          setIsLoadingDoc(false);
        }
      }
    };

    void loadDocument();

    return () => {
      active = false;
      flushProgressNow();
      if (openedDoc) {
        void openedDoc.cleanup().catch(() => {});
      }
      if (loadingTask) {
        void loadingTask.destroy().catch(() => {});
      }
    };
  }, [book.id, submittedPassword, passwordAttempt, flushProgressNow]);

  // Flush pending progress on page unload / tab hide
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushProgressNow();
      }
    };
    window.addEventListener('beforeunload', flushProgressNow);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.removeEventListener('beforeunload', flushProgressNow);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [flushProgressNow]);

  // Fit-to-width ResizeObserver keeps reading width balanced across desktop, tablet rotation, and fullscreen
  useEffect(() => {
    if (!isFitWidth || !basePageWidth) return;
    const viewportEl = scrollViewportRef.current;
    if (!viewportEl) return;

    const applyFit = () => {
      if (viewportEl.clientWidth <= 0) return;
      const availableWidth = Math.max(240, viewportEl.clientWidth - FIT_WIDTH_PADDING_PX);
      const nextScale = clampZoom(availableWidth / basePageWidth);
      setScale((prev) => (Math.abs(prev - nextScale) < 0.01 ? prev : nextScale));
    };

    applyFit();

    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(applyFit);
    observer.observe(viewportEl);
    return () => observer.disconnect();
  }, [isFitWidth, basePageWidth, isFullscreen]);

  // Native fullscreen sync
  useEffect(() => {
    const handleFullscreenChange = () => {
      const activeEl = document.fullscreenElement;
      setIsNativeFullscreen(Boolean(activeEl && activeEl === containerRef.current));
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () =>
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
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
        // Fallback for restricted iframes or browsers that disallow native fullscreen.
      }
    }
    setIsFallbackFullscreen(true);
  }, [isFallbackFullscreen]);

  const goToPage = useCallback(
    (targetPageNum: number) => {
      if (totalPages <= 0) return;
      const clamped = clampPageNumber(targetPageNum, totalPages);
      setRenderError(null);
      setPendingSelection(null);
      setActiveFocusedHighlightId(null);
      setUnpositionedCount(0);
      setCurrentPage(clamped);

      if (scrollViewportRef.current) {
        scrollViewportRef.current.scrollTop = 0;
      }

      latestProgressRef.current = {
        bookId: book.id,
        currentPage: clamped,
        totalPages,
        scrollOffset: 0,
      };
      scheduleProgressSave(PROGRESS_PAGE_DEBOUNCE_MS);
    },
    [book.id, totalPages, scheduleProgressSave],
  );

  // Handle subsequent My Quotes jumps while the same book is already loaded.
  useEffect(() => {
    if (!pdfDoc || totalPages <= 0) return;
    if (navigationRequestId === lastNavRequestRef.current) return;
    lastNavRequestRef.current = navigationRequestId;
    if (targetPage && targetPage > 0) {
      const clamped = clampPageNumber(targetPage, totalPages);
      setPendingSelection(null);
      setCurrentPage(clamped);
      setActiveFocusedHighlightId(focusedHighlightId ?? null);
      latestProgressRef.current = {
        bookId: book.id,
        currentPage: clamped,
        totalPages,
        scrollOffset: 0,
      };
      scheduleProgressSave(PROGRESS_PAGE_DEBOUNCE_MS);
      onTargetConsumedRef.current?.();
    }
  }, [
    pdfDoc,
    totalPages,
    targetPage,
    focusedHighlightId,
    navigationRequestId,
    scheduleProgressSave,
  ]);

  const handleSaveHighlight = useCallback(async () => {
    if (!pendingSelection || isSavingHighlight) return;
    setIsSavingHighlight(true);
    try {
      const { chapter, chapterOrder } = resolveChapterMetaForPage(
        currentPage,
        outlineChapters,
      );
      const saved = await saveHighlight({
        bookId: book.id,
        selectedText: pendingSelection.selectedText,
        pageNumber: currentPage,
        color: highlightColor,
        chapter,
        chapterOrder,
        textAnchor: pendingSelection.textAnchor,
        positionData: pendingSelection.positionData,
      });
      setPendingSelection(null);
      setActiveFocusedHighlightId(saved.id);
      window.getSelection()?.removeAllRanges();
      showToast('success', 'Highlight saved.');
    } catch (error) {
      showToast(
        'error',
        error instanceof Error ? error.message : 'Unable to save highlight.',
      );
    } finally {
      setIsSavingHighlight(false);
    }
  }, [
    pendingSelection,
    isSavingHighlight,
    currentPage,
    outlineChapters,
    book.id,
    highlightColor,
    showToast,
  ]);

  const handleCancelSelection = useCallback(() => {
    setPendingSelection(null);
    window.getSelection()?.removeAllRanges();
  }, []);

  const handlePrevPage = useCallback(() => {
    if (currentPage > 1) {
      goToPage(currentPage - 1);
    }
  }, [currentPage, goToPage]);

  const handleNextPage = useCallback(() => {
    if (currentPage < totalPages) {
      goToPage(currentPage + 1);
    }
  }, [currentPage, totalPages, goToPage]);

  // Touch swipe & edge tap-to-turn-page state for tablet and desktop comfort
  const pdfSwipeRef = useRef<{
    x: number;
    y: number;
    time: number;
    scrollLeft: number;
    hadSelection: boolean;
    touchCount: number;
  } | null>(null);
  const pdfPointerRef = useRef<{
    x: number;
    y: number;
    hadSelection: boolean;
    pointerType: string;
  } | null>(null);
  const lastPdfSwipeAtRef = useRef<number>(0);

  const handleViewportTouchStart = useCallback(
    (event: ReactTouchEvent<HTMLDivElement>) => {
      if (!pdfDoc || isLoadingDoc || passwordRequired || loadError || renderError) {
        pdfSwipeRef.current = null;
        return;
      }
      if (event.touches.length !== 1) {
        pdfSwipeRef.current = null;
        return;
      }
      const touch = event.touches[0];
      const viewportEl = scrollViewportRef.current;
      pdfSwipeRef.current = {
        x: touch.clientX,
        y: touch.clientY,
        time: Date.now(),
        scrollLeft: viewportEl?.scrollLeft ?? 0,
        hadSelection: Boolean(pendingSelection) || hasNonCollapsedSelection(window),
        touchCount: event.touches.length,
      };
    },
    [pdfDoc, isLoadingDoc, passwordRequired, loadError, renderError, pendingSelection],
  );

  const handleViewportTouchEnd = useCallback(
    (event: ReactTouchEvent<HTMLDivElement>) => {
      const start = pdfSwipeRef.current;
      pdfSwipeRef.current = null;
      if (!start || start.touchCount !== 1 || event.changedTouches.length !== 1) {
        return;
      }
      if (isInteractiveTarget(event.target)) return;

      const touch = event.changedTouches[0];
      const viewportEl = scrollViewportRef.current;
      const horizontalScrollDelta = viewportEl
        ? viewportEl.scrollLeft - start.scrollLeft
        : 0;

      const direction = classifyHorizontalSwipe({
        dx: touch.clientX - start.x,
        dy: touch.clientY - start.y,
        durationMs: Date.now() - start.time,
        hasSelection: Boolean(pendingSelection) || hasNonCollapsedSelection(window),
        hadSelectionAtStart: start.hadSelection,
        horizontalScrollDelta,
      });

      if (!direction) return;
      lastPdfSwipeAtRef.current = Date.now();
      if (direction === 'next') {
        handleNextPage();
      } else {
        handlePrevPage();
      }
    },
    [pendingSelection, handleNextPage, handlePrevPage],
  );

  const handleViewportPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (!pdfDoc || isLoadingDoc || passwordRequired || loadError || renderError) {
        pdfPointerRef.current = null;
        return;
      }
      if (event.button !== 0 && event.pointerType === 'mouse') {
        pdfPointerRef.current = null;
        return;
      }
      pdfPointerRef.current = {
        x: event.clientX,
        y: event.clientY,
        hadSelection: Boolean(pendingSelection) || hasNonCollapsedSelection(window),
        pointerType: event.pointerType,
      };
    },
    [pdfDoc, isLoadingDoc, passwordRequired, loadError, renderError, pendingSelection],
  );

  const handleViewportClick = useCallback(
    (event: MouseEvent<HTMLDivElement>) => {
      const down = pdfPointerRef.current;
      pdfPointerRef.current = null;

      if (Date.now() - lastPdfSwipeAtRef.current < 350) return;
      if (!pdfDoc || isLoadingDoc || passwordRequired || loadError || renderError) return;
      if (isInteractiveTarget(event.target)) return;

      const viewportEl = scrollViewportRef.current;
      if (!viewportEl) return;

      const rect = viewportEl.getBoundingClientRect();
      // Ignore clicks on native scrollbars
      if (
        event.clientX > rect.left + viewportEl.clientLeft + viewportEl.clientWidth ||
        event.clientY > rect.top + viewportEl.clientTop + viewportEl.clientHeight
      ) {
        return;
      }

      const pointerDelta = down
        ? Math.hypot(event.clientX - down.x, event.clientY - down.y)
        : 0;

      const direction = classifyEdgeTap({
        clientX: event.clientX,
        containerLeft: rect.left,
        containerWidth: rect.width,
        pointerDelta,
        clickDetail: event.detail,
        hasSelection: Boolean(pendingSelection) || hasNonCollapsedSelection(window),
        hadSelectionAtStart: Boolean(down?.hadSelection),
      });

      if (direction === 'next') {
        handleNextPage();
      } else if (direction === 'prev') {
        handlePrevPage();
      }
    },
    [
      pdfDoc,
      isLoadingDoc,
      passwordRequired,
      loadError,
      renderError,
      pendingSelection,
      handleNextPage,
      handlePrevPage,
    ],
  );

  const handleZoomIn = useCallback(() => {
    setIsFitWidth(false);
    setScale((prev) => clampZoom(prev + ZOOM_STEP));
  }, []);

  const handleZoomOut = useCallback(() => {
    setIsFitWidth(false);
    setScale((prev) => clampZoom(prev - ZOOM_STEP));
  }, []);

  const handleFitWidth = useCallback(() => {
    setIsFitWidth(true);
    const viewportEl = scrollViewportRef.current;
    if (viewportEl && basePageWidth && viewportEl.clientWidth > 0) {
      const availableWidth = Math.max(240, viewportEl.clientWidth - FIT_WIDTH_PADDING_PX);
      setScale(clampZoom(availableWidth / basePageWidth));
    }
  }, [basePageWidth]);

  // Keyboard shortcuts for comfortable desktop reading
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const isEditing =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (event.key === 'Escape' && isFallbackFullscreen) {
        setIsFallbackFullscreen(false);
        return;
      }

      if (isEditing || !pdfDoc) return;

      if (event.key === 'ArrowRight' || event.key === 'PageDown') {
        event.preventDefault();
        handleNextPage();
      } else if (event.key === 'ArrowLeft' || event.key === 'PageUp') {
        event.preventDefault();
        handlePrevPage();
      } else if ((event.key === '+' || event.key === '=') && !event.metaKey && !event.ctrlKey) {
        event.preventDefault();
        handleZoomIn();
      } else if (event.key === '-' && !event.metaKey && !event.ctrlKey) {
        event.preventDefault();
        handleZoomOut();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    pdfDoc,
    isFallbackFullscreen,
    handleNextPage,
    handlePrevPage,
    handleZoomIn,
    handleZoomOut,
  ]);

  const handleScroll = () => {
    const el = scrollViewportRef.current;
    if (!el || totalPages <= 0) return;
    if (Date.now() < suppressScrollSaveUntilRef.current) return;
    const nextScroll = Math.round(el.scrollTop);
    if (nextScroll === latestProgressRef.current.scrollOffset) return;
    latestProgressRef.current = {
      ...latestProgressRef.current,
      scrollOffset: nextScroll,
    };
    scheduleProgressSave(PROGRESS_SCROLL_DEBOUNCE_MS);
  };

  const handlePageInfo = useCallback(
    (info: {
      baseWidth: number;
      baseHeight: number;
      hasSelectableText: boolean;
    }) => {
      setBasePageWidth((prev) =>
        prev && Math.abs(prev - info.baseWidth) < 0.5 ? prev : info.baseWidth,
      );
      setHasSelectableText(info.hasSelectableText);
    },
    [],
  );

  const handleRenderComplete = useCallback(() => {
    if (
      pendingScrollRestoreRef.current !== null &&
      scrollViewportRef.current
    ) {
      const targetScroll = pendingScrollRestoreRef.current;
      pendingScrollRestoreRef.current = null;
      if (targetScroll > 0) {
        suppressScrollSaveUntilRef.current = Date.now() + 250;
        requestAnimationFrame(() => {
          if (scrollViewportRef.current) {
            suppressScrollSaveUntilRef.current = Date.now() + 250;
            scrollViewportRef.current.scrollTop = targetScroll;
          }
        });
      }
    }
  }, []);

  const handlePasswordSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!passwordInput.trim()) return;
    setSubmittedPassword(passwordInput);
    setPasswordAttempt((count) => count + 1);
  };

  const handleBackClick = () => {
    flushProgressNow();
    if (document.fullscreenElement === containerRef.current) {
      void document.exitFullscreen().catch(() => {});
    }
    setIsFallbackFullscreen(false);
    onBackToLibrary();
  };

  return (
    <div
      ref={containerRef}
      className={`flex flex-col border border-line bg-canvas overflow-hidden ${
        isFullscreen
          ? 'fixed inset-0 z-50 border-0 rounded-none h-screen w-screen'
          : 'rounded-lg h-[calc(100vh-8.5rem)] lg:h-[calc(100vh-6rem)] min-h-[440px]'
      }`}
    >
      <PdfReaderToolbar
        title={book.title}
        currentPage={currentPage}
        totalPages={totalPages}
        scale={scale}
        isFitWidth={isFitWidth}
        isFullscreen={isFullscreen}
        disabled={isLoadingDoc || !pdfDoc}
        onBack={handleBackClick}
        onGoToPage={goToPage}
        onPrevPage={handlePrevPage}
        onNextPage={handleNextPage}
        onZoomIn={handleZoomIn}
        onZoomOut={handleZoomOut}
        onFitWidth={handleFitWidth}
        onToggleFullscreen={toggleFullscreen}
      />

      {/* Honest notice when current page has no embedded text layer */}
      {pdfDoc && hasSelectableText === false && !isLoadingDoc ? (
        <div
          role="status"
          className="shrink-0 bg-surface border-b border-line px-4 py-2 text-xs text-ink-secondary flex items-center justify-center gap-2"
        >
          <Info size={14} className="shrink-0 text-ink-muted" aria-hidden="true" />
          <span>
            This page appears to be image-based or scanned. Text cannot be selected without OCR (not yet supported).
          </span>
        </div>
      ) : null}

      {/* Honest notice if any saved highlight on this page could not be positioned exactly */}
      {pdfDoc && unpositionedCount > 0 && !isLoadingDoc ? (
        <div
          role="status"
          className="shrink-0 bg-surface border-b border-line px-4 py-1.5 text-xs text-ink-muted flex items-center justify-center gap-2"
        >
          <Info size={13} className="shrink-0" aria-hidden="true" />
          <span>
            {unpositionedCount} saved{' '}
            {unpositionedCount === 1 ? 'highlight' : 'highlights'} on this page
            could not be positioned exactly. You can still view{' '}
            {unpositionedCount === 1 ? 'it' : 'them'} in My Quotes.
          </span>
        </div>
      ) : null}

      {/* Scrollable reading well */}
      <div className="relative flex-1 min-h-0 flex flex-col">
        <div
          ref={scrollViewportRef}
          onScroll={handleScroll}
          onTouchStart={handleViewportTouchStart}
          onTouchEnd={handleViewportTouchEnd}
          onTouchCancel={() => {
            pdfSwipeRef.current = null;
          }}
          onPointerDown={handleViewportPointerDown}
          onClick={handleViewportClick}
          className="relative flex-1 overflow-auto bg-[#EBEBE6] dark:bg-[#0B0C0B] px-4 py-6 sm:px-6 sm:py-8"
        >
        {isLoadingDoc ? (
          <div
            role="status"
            aria-live="polite"
            className="h-full min-h-[320px] flex flex-col items-center justify-center gap-3 text-center px-6"
          >
            <Loader2
              size={24}
              className="animate-spin text-accent"
              aria-hidden="true"
            />
            <p className="font-serif text-lg text-ink">Opening book…</p>
            <p className="text-xs text-ink-muted max-w-xs">
              Loading document pages from local storage.
            </p>
          </div>
        ) : passwordRequired ? (
          <div className="h-full min-h-[320px] flex items-center justify-center px-4">
            <form
              onSubmit={handlePasswordSubmit}
              className="w-full max-w-sm rounded-lg border border-line bg-surface p-6 space-y-4"
            >
              <div className="flex items-start gap-3">
                <Lock
                  size={20}
                  className="shrink-0 text-ink-muted mt-0.5"
                  aria-hidden="true"
                />
                <div>
                  <h3 className="font-serif text-lg font-medium text-ink">
                    Password required
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-ink-secondary">
                    This PDF is encrypted. Enter the password to unlock and read it in this session.
                  </p>
                </div>
              </div>

              {passwordError ? (
                <p role="alert" className="text-xs text-danger">
                  {passwordError}
                </p>
              ) : null}

              <div>
                <label htmlFor="pdf-password-input" className="sr-only">
                  PDF Password
                </label>
                <input
                  id="pdf-password-input"
                  type="password"
                  value={passwordInput}
                  onChange={(event) => setPasswordInput(event.target.value)}
                  placeholder="Enter document password"
                  autoFocus
                  className="w-full min-h-[42px] px-3 py-2 rounded-md border border-line bg-canvas text-sm text-ink placeholder:text-ink-muted focus:border-line-strong focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-0"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <Button variant="secondary" onClick={handleBackClick}>
                  Back to Library
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  disabled={!passwordInput.trim()}
                >
                  Unlock PDF
                </Button>
              </div>
            </form>
          </div>
        ) : loadError ? (
          <div className="h-full min-h-[320px] flex items-center justify-center px-4">
            <div className="w-full max-w-md rounded-lg border border-danger-line bg-danger-soft p-6 text-center space-y-3">
              <div className="flex justify-center text-danger" aria-hidden="true">
                <AlertCircle size={24} />
              </div>
              <h3 className="font-serif text-lg font-medium text-ink">
                Unable to open PDF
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
        ) : renderError ? (
          <div className="h-full min-h-[320px] flex items-center justify-center px-4">
            <div className="w-full max-w-md rounded-lg border border-danger-line bg-danger-soft p-6 text-center space-y-3">
              <div className="flex justify-center text-danger" aria-hidden="true">
                <AlertCircle size={24} />
              </div>
              <h3 className="font-serif text-lg font-medium text-ink">
                Page rendering failed
              </h3>
              <p className="text-sm text-ink-secondary">{renderError}</p>
              <div className="pt-2 flex justify-center gap-2">
                {currentPage > 1 ? (
                  <Button
                    variant="secondary"
                    onClick={() => goToPage(currentPage - 1)}
                  >
                    Previous page
                  </Button>
                ) : null}
                <Button variant="secondary" onClick={handleBackClick}>
                  Return to Library
                </Button>
              </div>
            </div>
          </div>
        ) : pdfDoc ? (
          <div className="relative flex flex-col items-center min-w-fit pb-20">
            <PdfPageCanvas
              pdfDoc={pdfDoc}
              pageNumber={currentPage}
              scale={scale}
              highlights={pageHighlights}
              focusedHighlightId={activeFocusedHighlightId}
              onSelectionCaptured={setPendingSelection}
              onUnpositionedHighlightsCount={setUnpositionedCount}
              onRenderStateChange={setIsRenderingPage}
              onPageInfo={handlePageInfo}
              onRenderComplete={handleRenderComplete}
              onRenderError={setRenderError}
            />
          </div>
        ) : null}
        </div>

        {/* Contextual save-highlight toolbar when text is selected */}
        {pdfDoc && pendingSelection && !isLoadingDoc ? (
          <HighlightActionBar
            selectedText={pendingSelection.selectedText}
            selectedColor={highlightColor}
            isSaving={isSavingHighlight}
            onSelectColor={setHighlightColor}
            onSave={handleSaveHighlight}
            onCancel={handleCancelSelection}
          />
        ) : null}

        {/* Subtle toast confirmation after saving / duplicate warning */}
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
              <AlertCircle size={14} className="shrink-0" aria-hidden="true" />
            ) : (
              <CheckCircle2 size={14} className="shrink-0" aria-hidden="true" />
            )}
            <span className="whitespace-nowrap">{toast.message}</span>
          </div>
        ) : null}

        {/* Thumb-friendly corner page buttons for effortless tablet & mouse navigation */}
        {pdfDoc && !isLoadingDoc && !passwordRequired && !loadError && !renderError && !pendingSelection ? (
          <>
            {currentPage > 1 ? (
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

            {currentPage < totalPages ? (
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

        {pdfDoc && isRenderingPage ? (
          <div
            aria-hidden="true"
            className="absolute top-4 right-4 z-30 rounded-md border border-line bg-surface/95 px-3 py-1.5 text-xs text-ink-secondary flex items-center gap-2 pointer-events-none"
          >
            <Loader2 size={13} className="animate-spin text-accent" />
            <span>Rendering page {currentPage}…</span>
          </div>
        ) : null}
      </div>
    </div>
  );
}
