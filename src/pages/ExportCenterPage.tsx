import {
  Check,
  Cloud,
  Download,
  ExternalLink,
  Info,
  Library,
  Loader2,
  Quote,
  Search,
  Trash2,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  clearExportHistory,
  recordExportHistory,
  useExportHistory,
} from '../db/exportHistoryService';
import { useAllQuotes } from '../hooks/useQuotesData';
import type { DriveExportUploadResult } from '../hooks/useSyncManager';
import type { AppSection, BookSummary, ExportType } from '../types';
import { formatEpubLocationLabel } from '../utils/epubEngine';
import { formatRelativeDate, formatShortDate } from '../utils/format';
import { HIGHLIGHT_COLOR_MAP } from '../utils/highlightColors';
import {
  downloadPdfBytes,
  generateQuotesPdf,
  groupQuotesByChapter,
  hasReliableChapterInfo,
  sortQuotesByReadingOrder,
} from '../utils/pdfExporter';
import { AlertBanner, type AlertTone } from '../components/ui/AlertBanner';
import { Button } from '../components/ui/Button';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { EmptyState } from '../components/ui/EmptyState';
import { PageHeader } from '../components/ui/PageHeader';

type ExportWorkflowMode = 'selected' | 'book' | 'chapter';

const EXPORT_TYPE_LABELS: Record<ExportType, string> = {
  selected: 'Selected quotes',
  book: 'Book highlights',
  chapter: 'By chapter',
  single: 'Single quote',
};

interface ExportCenterPageProps {
  books: BookSummary[];
  onNavigate: (section: AppSection) => void;
  driveConnected?: boolean;
  hasDriveToken?: boolean;
  driveAccountEmail?: string | null;
  onEnsureDriveToken?: () => Promise<{
    token: string | null;
    errorMessage?: string;
  }>;
  onUploadExportPdf?: (
    fileName: string,
    bytes: Uint8Array,
    meta: { exportType: ExportType; bookId: string | null },
    explicitToken?: string | null,
  ) => Promise<DriveExportUploadResult>;
}

export function ExportCenterPage({
  books,
  onNavigate,
  driveConnected = false,
  hasDriveToken = false,
  driveAccountEmail = null,
  onEnsureDriveToken,
  onUploadExportPdf,
}: ExportCenterPageProps) {
  const { quotes, isLoading } = useAllQuotes();
  const exportHistory = useExportHistory(12);

  const [mode, setMode] = useState<ExportWorkflowMode>('selected');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedQuoteIds, setSelectedQuoteIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [selectedBookId, setSelectedBookId] = useState<string>('');
  const [chapterScopeBookId, setChapterScopeBookId] = useState<string>('all');

  // Export settings
  const [customTitle, setCustomTitle] = useState('');
  const [includeSourceBook, setIncludeSourceBook] = useState(true);
  const [includePageNumbers, setIncludePageNumbers] = useState(true);
  const [includeChapters, setIncludeChapters] = useState(true);
  const [includeDates, setIncludeDates] = useState(true);
  const [saveToDrive, setSaveToDrive] = useState(true);

  const [isGenerating, setIsGenerating] = useState(false);
  const [statusLabel, setStatusLabel] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    tone: AlertTone;
    title: string;
    details?: string[];
    driveUrl?: string | null;
  } | null>(null);
  const [confirmClearHistory, setConfirmClearHistory] = useState(false);

  // Prune removed quote IDs from selection set whenever live data updates.
  useEffect(() => {
    const validIds = new Set(quotes.map((q) => q.id));
    setSelectedQuoteIds((prev) => {
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (validIds.has(id)) {
          next.add(id);
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [quotes]);

  // Distinct books that actually contain saved quotes
  const booksWithQuotes = useMemo(() => {
    const countMap = new Map<string, { title: string; count: number; hasChapters: boolean }>();
    const titleFallback = new Map<string, string>();
    for (const b of books) {
      titleFallback.set(b.id, b.title);
    }

    for (const q of quotes) {
      const existing = countMap.get(q.bookId);
      const isAssigned =
        Boolean(q.chapter) && q.chapter.trim().toLowerCase() !== 'unassigned';
      if (existing) {
        existing.count += 1;
        if (isAssigned) existing.hasChapters = true;
      } else {
        countMap.set(q.bookId, {
          title: titleFallback.get(q.bookId) ?? q.bookTitle,
          count: 1,
          hasChapters: isAssigned,
        });
      }
    }

    return Array.from(countMap.entries())
      .map(([id, meta]) => ({ id, ...meta }))
      .sort((a, b) => a.title.localeCompare(b.title));
  }, [books, quotes]);

  // Pick sensible default book in "By book" mode
  useEffect(() => {
    if (
      booksWithQuotes.length > 0 &&
      (!selectedBookId || !booksWithQuotes.some((b) => b.id === selectedBookId))
    ) {
      setSelectedBookId(booksWithQuotes[0].id);
    }
  }, [booksWithQuotes, selectedBookId]);

  const visibleQuotesForSelection = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = q
      ? quotes.filter(
          (quote) =>
            quote.selectedText.toLowerCase().includes(q) ||
            quote.bookTitle.toLowerCase().includes(q) ||
            quote.chapter.toLowerCase().includes(q),
        )
      : quotes;
    return sortQuotesByReadingOrder(list);
  }, [quotes, searchQuery]);

  const quotesForBookMode = useMemo(() => {
    if (!selectedBookId) return [];
    return sortQuotesByReadingOrder(
      quotes.filter((q) => q.bookId === selectedBookId),
    );
  }, [quotes, selectedBookId]);

  const quotesForChapterMode = useMemo(() => {
    const base =
      chapterScopeBookId === 'all'
        ? quotes
        : quotes.filter((q) => q.bookId === chapterScopeBookId);
    return sortQuotesByReadingOrder(base);
  }, [quotes, chapterScopeBookId]);

  const chapterModeHasChapters = useMemo(
    () => hasReliableChapterInfo(quotesForChapterMode),
    [quotesForChapterMode],
  );

  const chapterPreviewGroups = useMemo(
    () =>
      chapterModeHasChapters ? groupQuotesByChapter(quotesForChapterMode) : [],
    [chapterModeHasChapters, quotesForChapterMode],
  );

  // Determine active quote list & suggested default title
  const activeBookEntry = booksWithQuotes.find((b) => b.id === selectedBookId);
  const activeChapterBookEntry = booksWithQuotes.find(
    (b) => b.id === chapterScopeBookId,
  );

  const activeQuotesToExport =
    mode === 'selected'
      ? quotes.filter((q) => selectedQuoteIds.has(q.id))
      : mode === 'book'
        ? quotesForBookMode
        : quotesForChapterMode;

  const defaultExportTitle =
    mode === 'selected'
      ? 'Selected Quotes'
      : mode === 'book'
        ? activeBookEntry?.title ?? 'Book Highlights'
        : chapterScopeBookId === 'all'
          ? 'Reading Notes by Chapter'
          : activeChapterBookEntry?.title ?? 'Book Highlights by Chapter';

  const effectiveTitle = customTitle.trim() || defaultExportTitle;

  const toggleQuote = (id: string) => {
    setSelectedQuoteIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAllVisible = () => {
    setSelectedQuoteIds((prev) => {
      const next = new Set(prev);
      for (const q of visibleQuotesForSelection) {
        next.add(q.id);
      }
      return next;
    });
  };

  const deselectAll = () => {
    setSelectedQuoteIds(new Set());
  };

  const handleGenerate = async () => {
    if (isGenerating) return;
    setFeedback(null);

    if (activeQuotesToExport.length === 0) {
      setFeedback({
        tone: 'error',
        title:
          mode === 'selected'
            ? 'Select at least one quote before generating a PDF.'
            : 'There are no saved quotes to export for this selection.',
      });
      return;
    }

    setIsGenerating(true);
    setStatusLabel('Preparing export…');
    try {
      // Acquire/refresh the in-memory Drive token synchronously inside the click gesture
      // so the Google authorization popup is not blocked after a page reload.
      let activeDriveToken: string | null = null;
      let tokenErrorMessage: string | null = null;
      if (saveToDrive && driveConnected && onEnsureDriveToken) {
        setStatusLabel(
          hasDriveToken ? 'Generating PDF…' : 'Authorizing Google Drive…',
        );
        const tokenResult = await onEnsureDriveToken();
        activeDriveToken = tokenResult.token;
        tokenErrorMessage = tokenResult.errorMessage ?? null;
      }

      setStatusLabel('Generating PDF…');
      const exportType: ExportType = mode;
      const shouldGroupByChapter =
        includeChapters && hasReliableChapterInfo(activeQuotesToExport);
      const orderedQuotes = sortQuotesByReadingOrder(activeQuotesToExport);
      const targetBookId =
        mode === 'book'
          ? selectedBookId || null
          : mode === 'chapter' && chapterScopeBookId !== 'all'
            ? chapterScopeBookId
            : null;

      const subtitle =
        mode === 'selected'
          ? shouldGroupByChapter
            ? 'Selected Reading Notes · By Chapter'
            : 'Selected Reading Notes'
          : mode === 'book'
            ? shouldGroupByChapter
              ? 'Chapter-Wise Reading Notes'
              : 'Book Highlights'
            : shouldGroupByChapter
              ? 'Chapter-Wise Reading Notes'
              : 'Highlights Ordered by Page Number';

      const result = await generateQuotesPdf(
        orderedQuotes,
        {
          title: effectiveTitle,
          includeSourceBook,
          includePageNumbers,
          includeChapters,
          includeDates,
          groupByChapter: shouldGroupByChapter,
          subtitle,
          fileNameBase: effectiveTitle,
        },
        exportType,
      );

      downloadPdfBytes(result.bytes, result.fileName);

      let uploadResult: DriveExportUploadResult | null = null;
      if (saveToDrive && driveConnected && onUploadExportPdf) {
        if (activeDriveToken) {
          setStatusLabel('Saving PDF to Google Drive…');
          uploadResult = await onUploadExportPdf(
            result.fileName,
            result.bytes,
            {
              exportType,
              bookId: targetBookId,
            },
            activeDriveToken,
          );
        } else {
          uploadResult = {
            status: 'skipped_reconnect_required',
            errorMessage: tokenErrorMessage ?? undefined,
          };
        }
      }

      const savedToDrive = uploadResult?.status === 'uploaded';
      await recordExportHistory({
        fileName: result.fileName,
        title: effectiveTitle,
        exportType,
        bookId: targetBookId,
        quoteCount: result.quoteCount,
        pageCount: result.pageCount,
        savedToDrive,
        driveFileId: uploadResult?.fileId ?? null,
        driveWebViewLink: uploadResult?.webViewLink ?? null,
      });

      const details: string[] = [];
      let driveFailed = false;
      if (uploadResult?.status === 'uploaded') {
        details.push(
          `Exact PDF copy saved to Google Drive › MARGIN › exports › ${result.fileName}${
            driveAccountEmail ? ` (${driveAccountEmail})` : ''
          }.`,
        );
      } else if (uploadResult?.status === 'skipped_offline') {
        driveFailed = true;
        details.push(
          'Downloaded locally on this device. You are offline, so the PDF could not be saved to Google Drive.',
        );
      } else if (uploadResult?.status === 'skipped_reconnect_required') {
        driveFailed = true;
        details.push(
          uploadResult.errorMessage
            ? `Downloaded locally, but Google Drive was not authorized: ${uploadResult.errorMessage}`
            : 'Downloaded locally. Reconnect Google Drive in Settings to save the PDF to Drive.',
        );
      } else if (uploadResult?.status === 'error') {
        driveFailed = true;
        details.push(
          `Downloaded locally, but saving to Google Drive failed: ${
            uploadResult.errorMessage ?? 'unknown error.'
          }`,
        );
      }
      if (result.hadSubstitutedChars) {
        details.push(
          'Some non-Latin or special symbols were substituted for compatibility with built-in PDF fonts.',
        );
      }

      setFeedback({
        tone: driveFailed ? 'error' : 'success',
        title: savedToDrive
          ? `Exported "${result.fileName}" and saved PDF to Google Drive (${result.quoteCount} ${
              result.quoteCount === 1 ? 'quote' : 'quotes'
            }, ${result.pageCount} pages).`
          : driveFailed
            ? `Downloaded "${result.fileName}" locally, but it was NOT saved to Google Drive.`
            : `Generated "${result.fileName}" (${result.quoteCount} ${
                result.quoteCount === 1 ? 'quote' : 'quotes'
              }, ${result.pageCount} pages).`,
        details: details.length > 0 ? details : undefined,
        driveUrl: savedToDrive ? (uploadResult?.webViewLink ?? null) : null,
      });
    } catch (error) {
      setFeedback({
        tone: 'error',
        title:
          error instanceof Error
            ? `Export failed: ${error.message}`
            : 'An unexpected error occurred while generating the PDF.',
      });
    } finally {
      setIsGenerating(false);
      setStatusLabel(null);
    }
  };

  const handleClearHistory = async () => {
    try {
      await clearExportHistory();
      setConfirmClearHistory(false);
      setFeedback({
        tone: 'success',
        title: 'Export history cleared. Your saved quotes were not affected.',
      });
    } catch {
      setConfirmClearHistory(false);
      setFeedback({
        tone: 'error',
        title: 'Could not clear export history.',
      });
    }
  };

  return (
    <div className="space-y-10">
      <PageHeader
        title="Export Center"
        description="Format saved highlights into clean, downloadable PDF reading notes without altering your library."
      />

      {feedback ? (
        <AlertBanner
          tone={feedback.tone}
          title={feedback.title}
          details={feedback.details}
          action={
            feedback.driveUrl ? (
              <a
                href={feedback.driveUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-xs font-medium underline underline-offset-2 hover:opacity-80"
              >
                <span>Open PDF in Google Drive</span>
                <ExternalLink size={12} aria-hidden="true" />
              </a>
            ) : undefined
          }
          onDismiss={() => setFeedback(null)}
        />
      ) : null}

      {/* Real live summary strip */}
      <section
        aria-label="Export summary"
        className="grid grid-cols-2 sm:grid-cols-3 gap-x-8 gap-y-6 pb-8 border-b border-line"
      >
        <div>
          <p className="text-xs text-ink-muted">Saved quotes</p>
          <p className="mt-2 font-serif text-3xl sm:text-4xl font-medium tracking-[-0.02em] text-ink tabular-nums">
            {isLoading ? '—' : quotes.length}
          </p>
        </div>

        <div>
          <p className="text-xs text-ink-muted">Books with quotes</p>
          <p className="mt-2 font-serif text-3xl sm:text-4xl font-medium tracking-[-0.02em] text-ink tabular-nums">
            {isLoading ? '—' : booksWithQuotes.length}
          </p>
        </div>

        <div className="col-span-2 sm:col-span-1">
          <p className="text-xs text-ink-muted">Recent exports</p>
          <p className="mt-2 font-serif text-3xl sm:text-4xl font-medium tracking-[-0.02em] text-ink tabular-nums">
            {exportHistory.length}
          </p>
        </div>
      </section>

      {isLoading ? (
        <div className="py-12 text-center text-sm text-ink-muted">
          Loading saved quotes…
        </div>
      ) : quotes.length === 0 ? (
        <EmptyState
          icon={<Quote size={26} strokeWidth={1.5} />}
          title="No quotes available to export"
          description="Highlight passages inside any text-based PDF in the Reader first. Once saved, you can export selected quotes, a full book's notes, or chapter-wise PDFs here."
          action={
            <Button
              variant="primary"
              leadingIcon={<Library size={15} />}
              onClick={() => onNavigate('library')}
            >
              Go to My Library
            </Button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Left column: Mode & selection */}
          <div className="lg:col-span-7 space-y-6">
            {/* Segmented mode selector */}
            <div
              role="tablist"
              aria-label="Export mode"
              className="inline-flex flex-wrap p-1 rounded-md border border-line bg-surface-subtle gap-1"
            >
              {(
                [
                  { id: 'selected', label: 'Selected quotes' },
                  { id: 'book', label: 'By book' },
                  { id: 'chapter', label: 'By chapter' },
                ] as const
              ).map((tab) => {
                const active = mode === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => {
                      setMode(tab.id);
                      setFeedback(null);
                    }}
                    className={`px-3.5 py-2 min-h-[38px] rounded-sm text-xs sm:text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? 'bg-surface text-ink border border-line'
                        : 'text-ink-secondary border border-transparent hover:text-ink'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {/* Workflow A: Selected quotes */}
            {mode === 'selected' ? (
              <div className="space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="relative flex-1 max-w-xs">
                    <Search
                      size={14}
                      className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted pointer-events-none"
                      aria-hidden="true"
                    />
                    <input
                      type="search"
                      value={searchQuery}
                      onChange={(event) => setSearchQuery(event.target.value)}
                      placeholder="Filter quotes"
                      aria-label="Filter quotes to export"
                      className="w-full min-h-[38px] pl-8 pr-3 py-1.5 rounded-md border border-line bg-surface text-xs text-ink placeholder:text-ink-muted focus:border-line-strong focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-0"
                    />
                  </div>

                  <div className="flex items-center gap-3 text-xs">
                    <button
                      type="button"
                      onClick={selectAllVisible}
                      className="text-ink-secondary hover:text-ink font-medium cursor-pointer whitespace-nowrap"
                    >
                      Select visible
                    </button>
                    <span aria-hidden="true" className="text-line-strong">
                      ·
                    </span>
                    <button
                      type="button"
                      onClick={deselectAll}
                      disabled={selectedQuoteIds.size === 0}
                      className="text-ink-secondary hover:text-ink font-medium disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
                    >
                      Deselect all
                    </button>
                    <span className="font-mono tabular-nums text-ink-muted whitespace-nowrap">
                      ({selectedQuoteIds.size} selected)
                    </span>
                  </div>
                </div>

                {visibleQuotesForSelection.length === 0 ? (
                  <div className="border border-line bg-surface rounded-lg p-6 text-sm text-ink-secondary text-center">
                    No quotes match your filter.
                  </div>
                ) : (
                  <ul className="border border-line bg-surface rounded-lg divide-y divide-line max-h-[460px] overflow-y-auto">
                    {visibleQuotesForSelection.map((quote) => {
                      const checked = selectedQuoteIds.has(quote.id);
                      const colorMeta =
                        HIGHLIGHT_COLOR_MAP[quote.color] ??
                        HIGHLIGHT_COLOR_MAP.yellow;
                      return (
                        <li key={quote.id}>
                          <label className="flex items-start gap-3.5 px-4 py-3.5 cursor-pointer hover:bg-surface-subtle/50 transition-colors">
                            <span className="relative flex items-center justify-center w-8 h-8 -m-2 shrink-0">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleQuote(quote.id)}
                                className="sr-only"
                              />
                              <span
                                aria-hidden="true"
                                className={`w-4.5 h-4.5 rounded-[4px] border flex items-center justify-center transition-colors ${
                                  checked
                                    ? 'bg-accent border-accent text-accent-ink'
                                    : 'border-line-strong bg-canvas'
                                }`}
                              >
                                {checked ? <Check size={12} strokeWidth={2.5} /> : null}
                              </span>
                            </span>

                            <div className="min-w-0 flex-1">
                              <p className="font-serif text-sm leading-relaxed text-ink line-clamp-3">
                                “{quote.selectedText}”
                              </p>
                              <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-ink-muted">
                                <span
                                  className={`w-2 h-2 rounded-full ${colorMeta.swatchClass}`}
                                  aria-hidden="true"
                                />
                                <span className="truncate max-w-[200px]">
                                  {quote.bookTitle}
                                </span>
                                <span aria-hidden="true">·</span>
                                {quote.sourceFormat === 'epub' || quote.epubCfi ? (
                                  <>
                                    <span className="font-mono uppercase text-[10px] text-accent">
                                      EPUB
                                    </span>
                                    <span aria-hidden="true">·</span>
                                    <span className="truncate max-w-[160px]">
                                      {quote.locationLabel ||
                                        formatEpubLocationLabel(
                                          quote.chapter,
                                          quote.spineIndex,
                                        )}
                                    </span>
                                  </>
                                ) : (
                                  <>
                                    <span className="font-mono tabular-nums">
                                      p. {quote.pageNumber}
                                    </span>
                                    {quote.chapter &&
                                    quote.chapter.toLowerCase() !== 'unassigned' ? (
                                      <>
                                        <span aria-hidden="true">·</span>
                                        <span className="truncate max-w-[160px]">
                                          {quote.chapter}
                                        </span>
                                      </>
                                    ) : null}
                                  </>
                                )}
                              </div>
                            </div>
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            ) : null}

            {/* Workflow B: Export all quotes from a book */}
            {mode === 'book' ? (
              <div className="border border-line bg-surface rounded-lg p-6 space-y-5">
                <div>
                  <label
                    htmlFor="export-book-select"
                    className="block text-xs font-medium text-ink-secondary mb-2"
                  >
                    Select a book
                  </label>
                  <select
                    id="export-book-select"
                    value={selectedBookId}
                    onChange={(event) => setSelectedBookId(event.target.value)}
                    className="w-full min-h-[42px] px-3 py-2 rounded-md border border-line bg-canvas text-sm text-ink focus:border-line-strong focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-0 cursor-pointer"
                  >
                    {booksWithQuotes.map((entry) => (
                      <option key={entry.id} value={entry.id}>
                        {entry.title} ({entry.count}{' '}
                        {entry.count === 1 ? 'quote' : 'quotes'})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="pt-4 border-t border-line space-y-1.5 text-sm text-ink-secondary">
                  <p>
                    <span className="font-mono tabular-nums font-medium text-ink">
                      {quotesForBookMode.length}
                    </span>{' '}
                    saved {quotesForBookMode.length === 1 ? 'quote' : 'quotes'}{' '}
                    will be exported in original page order.
                  </p>
                  {activeBookEntry?.hasChapters ? (
                    <p className="text-xs text-ink-muted">
                      Quotes are grouped by chapter continuously across pages to keep PDFs compact, with a Contents summary on the cover.
                    </p>
                  ) : (
                    <p className="text-xs text-ink-muted">
                      No chapter metadata was stored for this book&apos;s quotes. Page references will still be included.
                    </p>
                  )}
                </div>
              </div>
            ) : null}

            {/* Workflow C: Chapter-wise export */}
            {mode === 'chapter' ? (
              <div className="border border-line bg-surface rounded-lg p-6 space-y-5">
                <div>
                  <label
                    htmlFor="export-chapter-book-select"
                    className="block text-xs font-medium text-ink-secondary mb-2"
                  >
                    Book scope
                  </label>
                  <select
                    id="export-chapter-book-select"
                    value={chapterScopeBookId}
                    onChange={(event) =>
                      setChapterScopeBookId(event.target.value)
                    }
                    className="w-full min-h-[42px] px-3 py-2 rounded-md border border-line bg-canvas text-sm text-ink focus:border-line-strong focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-0 cursor-pointer"
                  >
                    <option value="all">
                      All books ({quotes.length}{' '}
                      {quotes.length === 1 ? 'quote' : 'quotes'})
                    </option>
                    {booksWithQuotes.map((entry) => (
                      <option key={entry.id} value={entry.id}>
                        {entry.title} ({entry.count}{' '}
                        {entry.count === 1 ? 'quote' : 'quotes'})
                      </option>
                    ))}
                  </select>
                </div>

                {chapterModeHasChapters ? (
                  <div className="pt-4 border-t border-line space-y-2.5">
                    <p className="text-xs text-ink-muted">
                      Chapters detected in reading order:
                    </p>
                    <ul className="divide-y divide-line border-t border-b border-line text-sm">
                      {chapterPreviewGroups.map((group) => (
                        <li
                          key={group.chapterTitle}
                          className="py-2.5 flex items-center justify-between gap-4"
                        >
                          <span
                            className={`truncate ${
                              group.isUnassigned
                                ? 'text-ink-muted italic'
                                : 'text-ink font-medium'
                            }`}
                          >
                            {group.chapterTitle}
                          </span>
                          <span className="font-mono tabular-nums text-xs text-ink-muted shrink-0">
                            {group.quotes.length}{' '}
                            {group.quotes.length === 1 ? 'quote' : 'quotes'}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : (
                  <div className="rounded-md border border-line bg-surface-subtle/60 p-4 flex items-start gap-2.5 text-xs leading-relaxed text-ink-secondary">
                    <Info
                      size={15}
                      className="shrink-0 text-ink-muted mt-0.5"
                      aria-hidden="true"
                    />
                    <span>
                      No chapter metadata is available for these quotes because the source file did not provide outline or navigation chapters. Exporting now will organize your quotes in reading order instead—no chapter names are invented.
                    </span>
                  </div>
                )}
              </div>
            ) : null}
          </div>

          {/* Right column: Simple Export Settings & CTA */}
          <aside
            aria-label="Export settings"
            className="lg:col-span-5 border border-line bg-surface rounded-lg p-6 space-y-6"
          >
            <div>
              <h2 className="font-serif text-xl font-medium text-ink">
                Export settings
              </h2>
              <p className="mt-1 text-xs text-ink-muted">
                Choose the details printed in your reading-notes PDF.
              </p>
            </div>

            <div>
              <label
                htmlFor="export-title-input"
                className="block text-xs font-medium text-ink-secondary mb-1.5"
              >
                Export title
              </label>
              <input
                id="export-title-input"
                type="text"
                value={customTitle}
                onChange={(event) => setCustomTitle(event.target.value)}
                placeholder={defaultExportTitle}
                className="w-full min-h-[40px] px-3 py-2 rounded-md border border-line bg-canvas text-sm text-ink placeholder:text-ink-muted focus:border-line-strong focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-0"
              />
            </div>

            <div className="space-y-2.5 pt-1 border-t border-line">
              {(
                [
                  {
                    label: 'Include source book information',
                    checked: includeSourceBook,
                    onChange: setIncludeSourceBook,
                  },
                  {
                    label: 'Include source locations (page / EPUB)',
                    checked: includePageNumbers,
                    onChange: setIncludePageNumbers,
                  },
                  {
                    label: 'Include chapter headings',
                    checked: includeChapters,
                    onChange: setIncludeChapters,
                  },
                  {
                    label: 'Include dates saved',
                    checked: includeDates,
                    onChange: setIncludeDates,
                  },
                ] as const
              ).map((setting) => (
                <label
                  key={setting.label}
                  className="flex items-center gap-3 py-1 cursor-pointer text-sm text-ink-secondary hover:text-ink"
                >
                  <input
                    type="checkbox"
                    checked={setting.checked}
                    onChange={(event) => setting.onChange(event.target.checked)}
                    className="sr-only"
                  />
                  <span className="relative flex items-center justify-center w-6 h-6 -m-1 shrink-0">
                    <span
                      aria-hidden="true"
                      className={`w-4.5 h-4.5 rounded-[4px] border flex items-center justify-center transition-colors ${
                        setting.checked
                          ? 'bg-accent border-accent text-accent-ink'
                          : 'border-line-strong bg-canvas'
                      }`}
                    >
                      {setting.checked ? <Check size={12} strokeWidth={2.5} /> : null}
                    </span>
                  </span>
                  <span>{setting.label}</span>
                </label>
              ))}
              {driveConnected ? (
                <label className="flex items-start gap-3 pt-2 border-t border-line cursor-pointer text-sm text-ink-secondary hover:text-ink">
                  <input
                    type="checkbox"
                    checked={saveToDrive}
                    onChange={(event) => setSaveToDrive(event.target.checked)}
                    className="sr-only"
                  />
                  <span className="relative flex items-center justify-center w-6 h-6 -m-1 mt-0 shrink-0">
                    <span
                      aria-hidden="true"
                      className={`w-4.5 h-4.5 rounded-[4px] border flex items-center justify-center transition-colors ${
                        saveToDrive
                          ? 'bg-accent border-accent text-accent-ink'
                          : 'border-line-strong bg-canvas'
                      }`}
                    >
                      {saveToDrive ? <Check size={12} strokeWidth={2.5} /> : null}
                    </span>
                  </span>
                  <span className="min-w-0">
                    <span className="block">Also save to Google Drive</span>
                    <span className="block text-[11px] text-ink-muted mt-0.5 leading-snug">
                      {hasDriveToken
                        ? 'Saves the exact PDF into MARGIN/exports/.'
                        : 'You will be asked to authorize Google Drive when exporting.'}
                    </span>
                  </span>
                </label>
              ) : null}
            </div>

            <div className="pt-4 border-t border-line space-y-3">
              <div className="flex items-center justify-between text-xs text-ink-muted">
                <span>Quotes included</span>
                <span className="font-mono tabular-nums text-ink">
                  {activeQuotesToExport.length}
                </span>
              </div>

              <Button
                variant="primary"
                disabled={isGenerating || activeQuotesToExport.length === 0}
                onClick={handleGenerate}
                leadingIcon={
                  isGenerating ? (
                    <Loader2 size={15} className="animate-spin" />
                  ) : (
                    <Download size={15} />
                  )
                }
                className="w-full min-h-[44px]"
              >
                {isGenerating
                  ? statusLabel ?? 'Generating PDF…'
                  : mode === 'chapter' && !chapterModeHasChapters
                    ? 'Export by page order'
                    : 'Generate PDF'}
              </Button>

              {!driveConnected ? (
                <p className="text-[11px] text-ink-muted leading-relaxed">
                  Want exported PDFs saved automatically to Google Drive?{' '}
                  <button
                    type="button"
                    onClick={() => onNavigate('settings')}
                    className="underline underline-offset-2 hover:text-ink cursor-pointer"
                  >
                    Connect Google Drive in Settings
                  </button>
                  .
                </p>
              ) : null}
            </div>
          </aside>
        </div>
      )}

      {/* Recent Export Activity */}
      {exportHistory.length > 0 ? (
        <section
          aria-labelledby="recent-exports-heading"
          className="pt-8 border-t border-line space-y-4"
        >
          <div className="flex items-baseline justify-between gap-4">
            <h2
              id="recent-exports-heading"
              className="font-serif text-xl font-medium text-ink"
            >
              Recent exports
            </h2>
            <button
              type="button"
              onClick={() => setConfirmClearHistory(true)}
              className="inline-flex items-center gap-1.5 text-xs text-ink-muted hover:text-danger transition-colors cursor-pointer"
            >
              <Trash2 size={13} aria-hidden="true" />
              <span>Clear history</span>
            </button>
          </div>

          <ul className="border-t border-line divide-y divide-line">
            {exportHistory.map((item) => (
              <li
                key={item.id}
                className="py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-sm"
              >
                <div className="min-w-0">
                  <p className="font-medium text-ink truncate" title={item.fileName}>
                    {item.fileName}
                  </p>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-ink-muted">
                    <span>{EXPORT_TYPE_LABELS[item.exportType]}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {item.quoteCount} {item.quoteCount === 1 ? 'quote' : 'quotes'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {item.pageCount} {item.pageCount === 1 ? 'page' : 'pages'}
                    </span>
                    {item.savedToDrive ? (
                      <>
                        <span aria-hidden="true">·</span>
                        {item.driveWebViewLink ? (
                          <a
                            href={item.driveWebViewLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-ink-secondary hover:text-ink underline underline-offset-2"
                          >
                            <Cloud size={12} aria-hidden="true" />
                            <span>Open in Google Drive</span>
                            <ExternalLink size={11} aria-hidden="true" />
                          </a>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-ink-secondary">
                            <Cloud size={12} aria-hidden="true" />
                            <span>Google Drive</span>
                          </span>
                        )}
                      </>
                    ) : null}
                  </div>
                </div>

                <span
                  className="text-xs text-ink-muted whitespace-nowrap shrink-0"
                  title={formatShortDate(item.createdAt)}
                >
                  {formatRelativeDate(item.createdAt)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <ConfirmDialog
        open={confirmClearHistory}
        title="Clear export history?"
        description="This only removes the list of recent export records. Your imported books and saved quotes will remain untouched."
        confirmLabel="Clear history"
        onConfirm={handleClearHistory}
        onCancel={() => setConfirmClearHistory(false)}
      />
    </div>
  );
}
