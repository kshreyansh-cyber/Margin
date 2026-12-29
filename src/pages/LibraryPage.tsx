import { Cloud, Library, Loader2, RefreshCw, Search, Upload } from 'lucide-react';
import { useMemo, useRef, useState, type ChangeEvent } from 'react';
import { importBookFiles, removeBook } from '../db/bookService';
import type { SyncManagerState } from '../hooks/useSyncManager';
import type { BookFormat, BookSummary } from '../types';
import { BookCard } from '../components/library/BookCard';
import { ImportDropzone } from '../components/library/ImportDropzone';
import { AlertBanner, type AlertTone } from '../components/ui/AlertBanner';
import { Button } from '../components/ui/Button';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { EmptyState } from '../components/ui/EmptyState';
import { PageHeader } from '../components/ui/PageHeader';

type SortOption = 'imported-desc' | 'title-asc' | 'opened-desc';
type FormatFilter = 'all' | BookFormat;

interface FeedbackState {
  tone: AlertTone;
  title: string;
  details?: string[];
}

interface LibraryPageProps {
  books: BookSummary[];
  isLoading: boolean;
  onOpenBook: (bookId: string) => void;
  sync?: SyncManagerState;
}

export function LibraryPage({
  books,
  isLoading,
  onOpenBook,
  sync,
}: LibraryPageProps) {
  const headerInputRef = useRef<HTMLInputElement>(null);
  const [isImporting, setIsImporting] = useState(false);
  const [feedback, setFeedback] = useState<FeedbackState | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [formatFilter, setFormatFilter] = useState<FormatFilter>('all');
  const [sortBy, setSortBy] = useState<SortOption>('imported-desc');
  const [bookToRemove, setBookToRemove] = useState<BookSummary | null>(null);
  const [isRemoving, setIsRemoving] = useState(false);

  const handleImport = async (files: FileList | File[]) => {
    setIsImporting(true);
    setFeedback(null);

    try {
      const result = await importBookFiles(files);
      const errorLines = result.errors.map(
        (err) => `${err.fileName}: ${err.reason}`,
      );

      if (result.imported.length > 0 && result.errors.length === 0) {
        const count = result.imported.length;
        const needsReconnect = Boolean(sync?.account && !sync.hasDriveToken);
        const autoSyncNote = needsReconnect
          ? ' Tap "Reconnect & sync" below to upload it to your other devices.'
          : sync?.hasDriveToken && sync.isOnline
            ? ' Syncing to your Google account automatically.'
            : '';
        setFeedback({
          tone: 'success',
          title:
            (count === 1
              ? `Imported "${result.imported[0].title}" into your library.`
              : `Imported ${count} books into your library.`) + autoSyncNote,
        });
      } else if (result.imported.length > 0 && result.errors.length > 0) {
        setFeedback({
          tone: 'error',
          title: `Imported ${result.imported.length} ${
            result.imported.length === 1 ? 'book' : 'books'
          }, but ${result.errors.length} could not be added.`,
          details: errorLines,
        });
      } else if (result.errors.length > 0) {
        setFeedback({
          tone: 'error',
          title:
            result.errors.length === 1
              ? 'Could not import book.'
              : `Could not import ${result.errors.length} files.`,
          details: errorLines,
        });
      }
    } catch (error) {
      setFeedback({
        tone: 'error',
        title: 'Import failed unexpectedly.',
        details: [
          error instanceof Error
            ? error.message
            : 'Please verify available browser storage and try again.',
        ],
      });
    } finally {
      setIsImporting(false);
    }
  };

  const handleHeaderFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    if (event.target.files && event.target.files.length > 0) {
      void handleImport(event.target.files);
      event.target.value = '';
    }
  };

  const confirmRemoveBook = async () => {
    if (!bookToRemove) return;
    setIsRemoving(true);
    try {
      await removeBook(bookToRemove.id);
      setFeedback({
        tone: 'success',
        title: `Removed "${bookToRemove.title}" from your local library.`,
      });
      setBookToRemove(null);
    } catch (error) {
      setFeedback({
        tone: 'error',
        title: 'Unable to remove book.',
        details: [
          error instanceof Error ? error.message : 'Please try again.',
        ],
      });
    } finally {
      setIsRemoving(false);
    }
  };

  const filteredBooks = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    const list = books.filter((book) => {
      if (formatFilter !== 'all' && book.format !== formatFilter) {
        return false;
      }
      if (!query) return true;
      return (
        book.title.toLowerCase().includes(query) ||
        book.fileName.toLowerCase().includes(query) ||
        (book.author?.toLowerCase().includes(query) ?? false) ||
        (book.publisher?.toLowerCase().includes(query) ?? false)
      );
    });

    list.sort((a, b) => {
      if (sortBy === 'title-asc') {
        return a.title.localeCompare(b.title);
      }
      if (sortBy === 'opened-desc') {
        const aTime = a.lastOpenedAt ? Date.parse(a.lastOpenedAt) : 0;
        const bTime = b.lastOpenedAt ? Date.parse(b.lastOpenedAt) : 0;
        if (bTime !== aTime) return bTime - aTime;
      }
      return Date.parse(b.importedAt) - Date.parse(a.importedAt);
    });

    return list;
  }, [books, searchQuery, formatFilter, sortBy]);

  const hasActiveFilters = searchQuery.trim().length > 0 || formatFilter !== 'all';

  return (
    <div className="space-y-8">
      <input
        ref={headerInputRef}
        type="file"
        accept="application/pdf,.pdf,application/epub+zip,.epub"
        multiple
        onChange={handleHeaderFileChange}
        className="sr-only"
        aria-label="Import PDF or EPUB book"
      />

      <PageHeader
        title="My Library"
        description="Import PDF and EPUB books to keep them available offline inside this browser."
        action={
          <Button
            variant="primary"
            disabled={isImporting}
            leadingIcon={<Upload size={15} />}
            onClick={() => headerInputRef.current?.click()}
            className="min-h-[44px] sm:min-h-[40px]"
          >
            {isImporting ? 'Importing...' : 'Import book'}
          </Button>
        }
      />

      {feedback ? (
        <AlertBanner
          tone={feedback.tone}
          title={feedback.title}
          details={feedback.details}
          onDismiss={() => setFeedback(null)}
        />
      ) : null}

      {sync?.account ? (
        <div className="space-y-3">
          {sync.errorMessage ? (
            <AlertBanner
              tone="error"
              title={sync.errorMessage}
              onDismiss={sync.dismissError}
            />
          ) : null}

          {sync.conflictNotices.length > 0 ? (
            <AlertBanner
              tone="success"
              title={
                sync.conflictNotices.length === 1
                  ? sync.conflictNotices[0]
                  : `${sync.conflictNotices.length} sync updates from your Google account.`
              }
              details={
                sync.conflictNotices.length > 1
                  ? sync.conflictNotices
                  : undefined
              }
              onDismiss={sync.dismissConflictNotices}
            />
          ) : null}

          {!sync.hasDriveToken ? (
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 rounded-lg border border-line bg-surface px-4 py-3">
              <div className="flex items-start gap-2.5 min-w-0">
                <Cloud
                  size={16}
                  className="text-accent shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <p className="text-xs leading-relaxed text-ink-secondary">
                  Signed in as <strong className="text-ink">{sync.account.email ?? 'Google account'}</strong>. Reconnect Drive to upload or pull books across your laptop and tablet.
                </p>
              </div>
              <Button
                variant="secondary"
                disabled={sync.isConnecting || !sync.isOnline}
                leadingIcon={
                  sync.isConnecting ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <RefreshCw size={14} />
                  )
                }
                onClick={() => void sync.connect()}
                className="min-h-[40px] sm:min-h-[34px] shrink-0 self-start sm:self-center"
              >
                {sync.isConnecting ? 'Connecting…' : 'Reconnect & sync'}
              </Button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-surface px-4 py-2.5 text-xs text-ink-secondary">
              <span className="flex items-center gap-2 min-w-0">
                {sync.isSyncing ? (
                  <Loader2 size={13} className="animate-spin text-accent shrink-0" aria-hidden="true" />
                ) : (
                  <Cloud size={13} className="text-ink-muted shrink-0" aria-hidden="true" />
                )}
                <span className="truncate">
                  {sync.isSyncing
                    ? sync.statusDetail ?? 'Syncing books…'
                    : sync.lastSummary
                      ? `Account sync ready · ${sync.lastSummary.uploadedBooks} uploaded, ${sync.lastSummary.downloadedBooks} downloaded`
                      : 'Account sync ready'}
                </span>
              </span>
              <button
                type="button"
                disabled={sync.isSyncing || !sync.isOnline}
                onClick={() => void sync.syncNow()}
                className="inline-flex items-center gap-1.5 font-medium text-accent hover:underline disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap"
              >
                <RefreshCw size={12} aria-hidden="true" />
                <span>{sync.isSyncing ? 'Syncing…' : 'Sync now'}</span>
              </button>
            </div>
          )}
        </div>
      ) : null}

      <ImportDropzone isImporting={isImporting} onFilesSelected={handleImport} />

      {books.length > 0 ? (
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-2">
          <div className="relative flex-1 max-w-sm">
            <Search
              size={15}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Filter by title, author, or filename"
              aria-label="Filter library by title, author, or filename"
              className="w-full min-h-[42px] sm:min-h-[38px] pl-9 pr-3 py-1.5 rounded-md border border-line bg-surface text-sm text-ink placeholder:text-ink-muted focus:border-line-strong focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-0"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <span className="text-xs text-ink-muted tabular-nums whitespace-nowrap">
              {filteredBooks.length}{' '}
              {filteredBooks.length === 1 ? 'book' : 'books'}
            </span>
            <select
              value={formatFilter}
              onChange={(event) => setFormatFilter(event.target.value as FormatFilter)}
              aria-label="Filter books by format"
              className="min-h-[42px] sm:min-h-[38px] px-3 py-1.5 rounded-md border border-line bg-surface text-xs font-medium text-ink focus:border-line-strong focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-0 cursor-pointer"
            >
              <option value="all">All formats</option>
              <option value="pdf">PDF</option>
              <option value="epub">EPUB</option>
            </select>
            <select
              value={sortBy}
              onChange={(event) => setSortBy(event.target.value as SortOption)}
              aria-label="Sort books"
              className="min-h-[42px] sm:min-h-[38px] px-3 py-1.5 rounded-md border border-line bg-surface text-xs font-medium text-ink focus:border-line-strong focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-0 cursor-pointer"
            >
              <option value="imported-desc">Recently added</option>
              <option value="title-asc">Title A–Z</option>
              <option value="opened-desc">Recently opened</option>
            </select>
          </div>
        </div>
      ) : null}

      <section aria-label="Book collection">
        {isLoading ? (
          <div className="py-12 text-center text-sm text-ink-muted">
            Loading your local collection...
          </div>
        ) : books.length === 0 ? (
          <EmptyState
            icon={<Library size={26} strokeWidth={1.5} />}
            title="Your library is empty"
            description="Import your first PDF or EPUB using the button or drop area above. Files stay on this device and remain available after refreshing the browser."
          />
        ) : filteredBooks.length === 0 ? (
          <EmptyState
            compact
            title="No matching books"
            description="No books match your current search or format filter."
            action={
              hasActiveFilters ? (
                <Button
                  variant="secondary"
                  onClick={() => {
                    setSearchQuery('');
                    setFormatFilter('all');
                  }}
                >
                  Clear filters
                </Button>
              ) : undefined
            }
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {filteredBooks.map((book) => (
              <BookCard
                key={book.id}
                book={book}
                onOpen={onOpenBook}
                onRemove={(target) => setBookToRemove(target)}
              />
            ))}
          </div>
        )}
      </section>

      <ConfirmDialog
        open={Boolean(bookToRemove)}
        title="Remove book from library?"
        description={
          bookToRemove
            ? `This will permanently remove "${bookToRemove.title}", its reading progress, and any saved quotes from this book from this browser's local database.`
            : ''
        }
        confirmLabel="Remove book"
        isBusy={isRemoving}
        onConfirm={confirmRemoveBook}
        onCancel={() => {
          if (!isRemoving) setBookToRemove(null);
        }}
      />
    </div>
  );
}
