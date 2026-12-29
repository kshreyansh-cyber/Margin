import { Download, ExternalLink, Library, Loader2, Quote, Search } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { recordExportHistory } from '../db/exportHistoryService';
import { deleteHighlight, updateHighlightColor } from '../db/highlightService';
import { useAllQuotes } from '../hooks/useQuotesData';
import type { DriveExportUploadResult } from '../hooks/useSyncManager';
import type {
  AppSection,
  BookSummary,
  ExportType,
  HighlightColor,
  HighlightWithBook,
} from '../types';
import { formatEpubLocationLabel } from '../utils/epubEngine';
import {
  downloadPdfBytes,
  generateQuotesPdf,
  hasReliableChapterInfo,
  sortQuotesByReadingOrder,
} from '../utils/pdfExporter';
import { QuoteCard } from '../components/quotes/QuoteCard';
import { AlertBanner, type AlertTone } from '../components/ui/AlertBanner';
import { Button } from '../components/ui/Button';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { EmptyState } from '../components/ui/EmptyState';
import { PageHeader } from '../components/ui/PageHeader';

type QuoteSortOption = 'newest' | 'oldest' | 'book-title';

interface QuotesPageProps {
  books: BookSummary[];
  onNavigate: (section: AppSection) => void;
  onOpenQuote: (
    bookId: string,
    pageNumber: number,
    highlightId: string,
    epubCfi?: string | null,
  ) => void;
  driveConnected?: boolean;
  hasDriveToken?: boolean;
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

export function QuotesPage({
  books,
  onNavigate,
  onOpenQuote,
  driveConnected = false,
  onEnsureDriveToken,
  onUploadExportPdf,
}: QuotesPageProps) {
  const { quotes, isLoading } = useAllQuotes();

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedBookFilter, setSelectedBookFilter] = useState<string>('all');
  const [sortBy, setSortBy] = useState<QuoteSortOption>('newest');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [isExporting, setIsExporting] = useState(false);

  const [quoteToDelete, setQuoteToDelete] = useState<HighlightWithBook | null>(
    null,
  );
  const [isDeleting, setIsDeleting] = useState(false);
  const [feedback, setFeedback] = useState<{
    tone: AlertTone;
    title: string;
    details?: string[];
    driveUrl?: string | null;
  } | null>(null);

  // Prune deleted quotes from multi-select state
  useEffect(() => {
    const valid = new Set(quotes.map((q) => q.id));
    setSelectedIds((prev) => {
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (valid.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [quotes]);

  // Build book filter list from both active library books and any orphaned highlights
  const bookFilterOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const book of books) {
      map.set(book.id, book.title);
    }
    for (const quote of quotes) {
      if (!map.has(quote.bookId)) {
        map.set(quote.bookId, quote.bookTitle);
      }
    }
    return Array.from(map.entries())
      .map(([id, title]) => ({ id, title }))
      .sort((a, b) => a.title.localeCompare(b.title));
  }, [books, quotes]);

  const filteredQuotes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = quotes.filter((quote) => {
      if (selectedBookFilter !== 'all' && quote.bookId !== selectedBookFilter) {
        return false;
      }
      if (!q) return true;
      return (
        quote.selectedText.toLowerCase().includes(q) ||
        quote.bookTitle.toLowerCase().includes(q) ||
        quote.chapter.toLowerCase().includes(q) ||
        (quote.locationLabel?.toLowerCase().includes(q) ?? false)
      );
    });

    list.sort((a, b) => {
      if (sortBy === 'oldest') {
        return Date.parse(a.createdAt) - Date.parse(b.createdAt);
      }
      if (sortBy === 'book-title') {
        const titleCompare = a.bookTitle.localeCompare(b.bookTitle);
        if (titleCompare !== 0) return titleCompare;
        if (a.sourceFormat === 'epub' && b.sourceFormat === 'epub') {
          const sa = a.spineIndex ?? Number.MAX_SAFE_INTEGER;
          const sb = b.spineIndex ?? Number.MAX_SAFE_INTEGER;
          if (sa !== sb) return sa - sb;
        }
        return a.pageNumber - b.pageNumber;
      }
      return Date.parse(b.createdAt) - Date.parse(a.createdAt);
    });

    return list;
  }, [quotes, searchQuery, selectedBookFilter, sortBy]);

  const selectedBookQuotesCount = useMemo(() => {
    if (selectedBookFilter === 'all') return 0;
    return quotes.filter((q) => q.bookId === selectedBookFilter).length;
  }, [quotes, selectedBookFilter]);

  const toggleSelectQuote = (highlightId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(highlightId)) next.delete(highlightId);
      else next.add(highlightId);
      return next;
    });
  };

  const runPdfExport = async (
    targetQuotes: HighlightWithBook[],
    title: string,
    subtitle: string,
    exportType: 'single' | 'selected' | 'book',
    bookId: string | null,
  ) => {
    if (isExporting || targetQuotes.length === 0) return;
    setIsExporting(true);
    setFeedback(null);
    try {
      let activeDriveToken: string | null = null;
      let tokenErrorMessage: string | null = null;
      if (driveConnected && onEnsureDriveToken) {
        const tokenResult = await onEnsureDriveToken();
        activeDriveToken = tokenResult.token;
        tokenErrorMessage = tokenResult.errorMessage ?? null;
      }

      const ordered = sortQuotesByReadingOrder(targetQuotes);
      const shouldGroupByChapter =
        exportType !== 'single' && hasReliableChapterInfo(ordered);
      const result = await generateQuotesPdf(
        ordered,
        {
          title,
          subtitle: shouldGroupByChapter ? 'Chapter-Wise Reading Notes' : subtitle,
          includeSourceBook: true,
          includePageNumbers: true,
          includeChapters: true,
          includeDates: true,
          groupByChapter: shouldGroupByChapter,
          fileNameBase: title,
        },
        exportType,
      );

      downloadPdfBytes(result.bytes, result.fileName);

      let uploadResult: DriveExportUploadResult | null = null;
      if (driveConnected && onUploadExportPdf) {
        if (activeDriveToken) {
          uploadResult = await onUploadExportPdf(
            result.fileName,
            result.bytes,
            {
              exportType,
              bookId,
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
        title,
        exportType,
        bookId,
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
          `Exact PDF copy saved to Google Drive › MARGIN › exports › ${result.fileName}.`,
        );
      } else if (uploadResult?.status === 'skipped_offline') {
        driveFailed = true;
        details.push(
          'Downloaded locally. You are offline, so the PDF could not be saved to Google Drive.',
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
            }).`
          : driveFailed
            ? `Downloaded "${result.fileName}" locally, but it was NOT saved to Google Drive.`
            : `Exported "${result.fileName}" (${result.quoteCount} ${
                result.quoteCount === 1 ? 'quote' : 'quotes'
              }).`,
        details: details.length > 0 ? details : undefined,
        driveUrl: savedToDrive ? (uploadResult?.webViewLink ?? null) : null,
      });
    } catch (error) {
      setFeedback({
        tone: 'error',
        title:
          error instanceof Error
            ? `Export failed: ${error.message}`
            : 'Could not export quotes as PDF.',
      });
    } finally {
      setIsExporting(false);
    }
  };

  const handleExportSingle = (quote: HighlightWithBook) => {
    const isEpub = quote.sourceFormat === 'epub' || Boolean(quote.epubCfi);
    const loc = isEpub
      ? quote.locationLabel || formatEpubLocationLabel(quote.chapter, quote.spineIndex)
      : `Page ${quote.pageNumber}`;
    void runPdfExport(
      [quote],
      `${quote.bookTitle} - ${loc}`,
      'Saved Highlight',
      'single',
      quote.bookId,
    );
  };

  const handleExportSelected = () => {
    const chosen = quotes.filter((q) => selectedIds.has(q.id));
    if (chosen.length === 0) return;
    const single = chosen[0];
    const singleIsEpub =
      single.sourceFormat === 'epub' || Boolean(single.epubCfi);
    const singleLoc = singleIsEpub
      ? single.locationLabel || formatEpubLocationLabel(single.chapter, single.spineIndex)
      : `Page ${single.pageNumber}`;
    void runPdfExport(
      chosen,
      chosen.length === 1
        ? `${single.bookTitle} - ${singleLoc}`
        : 'Selected Quotes',
      'Selected Reading Notes',
      chosen.length === 1 ? 'single' : 'selected',
      chosen.length === 1 ? single.bookId : null,
    );
  };

  const handleExportFilteredBook = () => {
    if (selectedBookFilter === 'all') return;
    const bookQuotes = quotes.filter((q) => q.bookId === selectedBookFilter);
    if (bookQuotes.length === 0) return;
    const bookTitle =
      bookFilterOptions.find((b) => b.id === selectedBookFilter)?.title ??
      bookQuotes[0].bookTitle;
    void runPdfExport(
      bookQuotes,
      bookTitle,
      'Book Highlights',
      'book',
      selectedBookFilter,
    );
  };

  const handleOpenInReader = (quote: HighlightWithBook) => {
    if (!quote.bookExists) return;
    onOpenQuote(quote.bookId, quote.pageNumber, quote.id, quote.epubCfi ?? null);
  };

  const handleChangeColor = async (
    highlightId: string,
    color: HighlightColor,
  ) => {
    setFeedback(null);
    try {
      await updateHighlightColor(highlightId, color);
    } catch (error) {
      setFeedback({
        tone: 'error',
        title:
          error instanceof Error
            ? error.message
            : 'Could not update highlight color.',
      });
    }
  };

  const confirmDelete = async () => {
    if (!quoteToDelete) return;
    setIsDeleting(true);
    setFeedback(null);
    try {
      await deleteHighlight(quoteToDelete.id);
      setQuoteToDelete(null);
      setFeedback({
        tone: 'success',
        title: 'Highlight deleted.',
      });
    } catch (error) {
      setFeedback({
        tone: 'error',
        title:
          error instanceof Error
            ? error.message
            : 'Could not delete this highlight.',
      });
      setQuoteToDelete(null);
    } finally {
      setIsDeleting(false);
    }
  };

  const hasFiltersActive =
    searchQuery.trim().length > 0 || selectedBookFilter !== 'all';

  return (
    <div className="space-y-8">
      <PageHeader
        title="My Quotes"
        description={
          quotes.length > 0
            ? `${quotes.length} saved ${
                quotes.length === 1 ? 'highlight' : 'highlights'
              } from your local reading library.`
            : 'A calm index of passages and highlights saved from your reading.'
        }
        action={
          quotes.length > 0 ? (
            <Button
              variant="secondary"
              leadingIcon={<Download size={15} />}
              onClick={() => onNavigate('export')}
            >
              Export Center
            </Button>
          ) : undefined
        }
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

      {quotes.length > 0 ? (
        <div className="space-y-3">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search
                size={15}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="Search saved quotes"
                aria-label="Search saved quotes"
                className="w-full min-h-[42px] sm:min-h-[38px] pl-9 pr-3 py-1.5 rounded-md border border-line bg-surface text-sm text-ink placeholder:text-ink-muted focus:border-line-strong focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-0"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <select
                value={selectedBookFilter}
                onChange={(event) => setSelectedBookFilter(event.target.value)}
                aria-label="Filter quotes by book"
                className="min-h-[42px] sm:min-h-[38px] px-3 py-1.5 rounded-md border border-line bg-surface text-xs font-medium text-ink max-w-[220px] focus:border-line-strong focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-0 cursor-pointer"
              >
                <option value="all">All books</option>
                {bookFilterOptions.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.title}
                  </option>
                ))}
              </select>

              <select
                value={sortBy}
                onChange={(event) =>
                  setSortBy(event.target.value as QuoteSortOption)
                }
                aria-label="Sort quotes"
                className="min-h-[42px] sm:min-h-[38px] px-3 py-1.5 rounded-md border border-line bg-surface text-xs font-medium text-ink focus:border-line-strong focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-0 cursor-pointer"
              >
                <option value="newest">Recently added</option>
                <option value="oldest">Oldest first</option>
                <option value="book-title">Book title</option>
              </select>

              {selectedBookFilter !== 'all' && selectedBookQuotesCount > 0 ? (
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={isExporting}
                  leadingIcon={
                    isExporting ? (
                      <Loader2 size={14} className="animate-spin" />
                    ) : (
                      <Download size={14} />
                    )
                  }
                  onClick={handleExportFilteredBook}
                  className="min-h-[38px]"
                >
                  Export book ({selectedBookQuotesCount})
                </Button>
              ) : null}

              <span className="text-xs text-ink-muted tabular-nums whitespace-nowrap pl-1">
                {filteredQuotes.length}{' '}
                {filteredQuotes.length === 1 ? 'quote' : 'quotes'}
              </span>
            </div>
          </div>

          {selectedIds.size > 0 ? (
            <div className="rounded-md border border-line bg-surface-subtle/70 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 text-xs">
                <span className="font-mono tabular-nums font-medium text-ink">
                  {selectedIds.size} selected
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const next = new Set(selectedIds);
                    for (const q of filteredQuotes) next.add(q.id);
                    setSelectedIds(next);
                  }}
                  className="text-ink-secondary hover:text-ink font-medium cursor-pointer"
                >
                  Select visible
                </button>
                <span aria-hidden="true" className="text-line-strong">
                  ·
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedIds(new Set())}
                  className="text-ink-secondary hover:text-ink font-medium cursor-pointer"
                >
                  Clear selection
                </button>
              </div>

              <Button
                variant="primary"
                size="sm"
                disabled={isExporting}
                leadingIcon={
                  isExporting ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <Download size={14} />
                  )
                }
                onClick={handleExportSelected}
                className="min-h-[36px]"
              >
                Export selected ({selectedIds.size})
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}

      <section aria-label="Saved quotes list">
        {isLoading ? (
          <div className="py-12 text-center text-sm text-ink-muted">
            Loading your saved quotes…
          </div>
        ) : quotes.length === 0 ? (
          <EmptyState
            icon={<Quote size={26} strokeWidth={1.5} />}
            title="No highlights saved yet"
            description="Open a text-based PDF in the Reader and select any passage to save it as a color-coded highlight. Every saved quote appears here automatically."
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
        ) : filteredQuotes.length === 0 ? (
          <EmptyState
            compact
            title="No matching quotes"
            description="No saved quotes match your current search or book filter."
            action={
              hasFiltersActive ? (
                <Button
                  variant="secondary"
                  onClick={() => {
                    setSearchQuery('');
                    setSelectedBookFilter('all');
                  }}
                >
                  Clear filters
                </Button>
              ) : undefined
            }
          />
        ) : (
          <div className="space-y-4">
            {filteredQuotes.map((quote) => (
              <QuoteCard
                key={quote.id}
                quote={quote}
                isSelected={selectedIds.has(quote.id)}
                isExporting={isExporting}
                onToggleSelect={toggleSelectQuote}
                onExportSingle={handleExportSingle}
                onOpenInReader={handleOpenInReader}
                onChangeColor={handleChangeColor}
                onRequestDelete={(target) => setQuoteToDelete(target)}
              />
            ))}
          </div>
        )}
      </section>

      <ConfirmDialog
        open={Boolean(quoteToDelete)}
        title="Delete saved highlight?"
        description="This will permanently remove the highlight from both My Quotes and its page in the Reader."
        confirmLabel="Delete highlight"
        isBusy={isDeleting}
        onConfirm={confirmDelete}
        onCancel={() => {
          if (!isDeleting) setQuoteToDelete(null);
        }}
      />
    </div>
  );
}
