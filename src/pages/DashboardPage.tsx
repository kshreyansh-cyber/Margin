import { ArrowRight, BookOpen, Library } from 'lucide-react';
import type { AppSection, BookSummary } from '../types';
import { formatFileSize, formatRelativeDate, formatShortDate } from '../utils/format';
import { BookCoverTile } from '../components/ui/BookCoverTile';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { PageHeader } from '../components/ui/PageHeader';

interface DashboardPageProps {
  totalBooks: number;
  totalQuotes: number;
  totalBytes: number;
  continueReadingBook: BookSummary | null;
  recentlyOpenedBooks: BookSummary[];
  isLoading: boolean;
  onNavigate: (section: AppSection) => void;
  onOpenBook: (bookId: string) => void;
}

export function DashboardPage({
  totalBooks,
  totalQuotes,
  totalBytes,
  continueReadingBook,
  recentlyOpenedBooks,
  isLoading,
  onNavigate,
  onOpenBook,
}: DashboardPageProps) {
  return (
    <div className="space-y-12">
      <PageHeader
        title="Dashboard"
        description="Read. Reflect. Remember. Your private library stored locally in this browser."
        action={
          <Button
            variant="primary"
            onClick={() => onNavigate('library')}
            leadingIcon={<Library size={15} />}
          >
            {totalBooks === 0 ? 'Import your first book' : 'Open library'}
          </Button>
        }
      />

      {/* Quiet typographic summary strip backed by live Dexie data */}
      <section aria-label="Library overview" className="grid grid-cols-2 sm:grid-cols-3 gap-x-8 gap-y-6 pb-10 border-b border-line">
        <div>
          <p className="text-xs text-ink-muted">Total books</p>
          <p className="mt-2 font-serif text-3xl sm:text-4xl font-medium tracking-[-0.02em] text-ink tabular-nums">
            {isLoading ? '—' : totalBooks}
          </p>
        </div>

        <div>
          <p className="text-xs text-ink-muted">Saved quotes</p>
          <p className="mt-2 font-serif text-3xl sm:text-4xl font-medium tracking-[-0.02em] text-ink tabular-nums">
            {isLoading ? '—' : totalQuotes}
          </p>
        </div>

        <div className="col-span-2 sm:col-span-1">
          <p className="text-xs text-ink-muted">Library storage</p>
          <p className="mt-2 font-serif text-3xl sm:text-4xl font-medium tracking-[-0.02em] text-ink tabular-nums">
            {isLoading ? '—' : formatFileSize(totalBytes)}
          </p>
        </div>
      </section>

      {/* Continue reading */}
      <section aria-labelledby="continue-reading-heading">
        <div className="flex items-baseline justify-between gap-4 mb-5">
          <h2
            id="continue-reading-heading"
            className="font-serif text-xl sm:text-2xl font-medium tracking-[-0.015em] text-ink"
          >
            Continue reading
          </h2>
          {continueReadingBook ? (
            <button
              type="button"
              onClick={() => onNavigate('library')}
              className="text-xs font-medium text-ink-secondary hover:text-ink transition-colors inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
            >
              <span>All books</span>
              <ArrowRight size={13} aria-hidden="true" />
            </button>
          ) : null}
        </div>

        {isLoading ? (
          <div className="border border-line bg-surface rounded-lg p-6 text-sm text-ink-muted">
            Loading your library...
          </div>
        ) : continueReadingBook ? (
          <div className="border border-line bg-surface rounded-lg p-6 sm:p-7 flex flex-col sm:flex-row sm:items-center gap-6">
            <BookCoverTile
              title={continueReadingBook.title}
              tint={continueReadingBook.coverTint}
              coverBlob={continueReadingBook.coverBlob}
              size="lg"
            />
            <div className="min-w-0 flex-1">
              <p className="text-xs text-ink-muted">
                Last opened{' '}
                {continueReadingBook.lastOpenedAt
                  ? formatRelativeDate(continueReadingBook.lastOpenedAt)
                  : 'recently'}
              </p>
              <h3 className="mt-1.5 font-serif text-2xl font-medium leading-snug text-ink break-words">
                {continueReadingBook.title}
              </h3>
              <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-secondary">
                {continueReadingBook.author ? (
                  <>
                    <span>{continueReadingBook.author}</span>
                    <span aria-hidden="true">·</span>
                  </>
                ) : null}
                <span className="font-mono uppercase">{continueReadingBook.format}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  {formatFileSize(continueReadingBook.fileSize)}
                </span>
                <span aria-hidden="true">·</span>
                <span>Added {formatShortDate(continueReadingBook.importedAt)}</span>
              </div>
              {continueReadingBook.format === 'pdf' &&
              continueReadingBook.progress &&
              continueReadingBook.progress.totalPages &&
              continueReadingBook.progress.totalPages > 0 ? (
                <div className="mt-4 max-w-sm space-y-1.5">
                  <div className="flex items-center justify-between text-xs text-ink-secondary font-mono tabular-nums">
                    <span>
                      Page {continueReadingBook.progress.currentPage} of{' '}
                      {continueReadingBook.progress.totalPages}
                    </span>
                    <span>{continueReadingBook.progress.percentComplete}%</span>
                  </div>
                  <div
                    className="h-1 w-full rounded-full bg-surface-subtle overflow-hidden"
                    role="progressbar"
                    aria-valuenow={continueReadingBook.progress.percentComplete}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-label="Reading progress"
                  >
                    <div
                      className="h-full rounded-full bg-accent transition-[width] duration-200"
                      style={{
                        width: `${continueReadingBook.progress.percentComplete}%`,
                      }}
                    />
                  </div>
                </div>
              ) : continueReadingBook.format === 'epub' &&
                continueReadingBook.progress &&
                (continueReadingBook.progress.percentComplete > 0 ||
                  continueReadingBook.progress.epubCfi) ? (
                <div className="mt-4 max-w-sm space-y-1.5">
                  <div className="flex items-center justify-between gap-3 text-xs text-ink-secondary">
                    <span className="truncate">
                      {continueReadingBook.progress.currentChapter || 'In progress'}
                    </span>
                    <span className="font-mono tabular-nums shrink-0">
                      {continueReadingBook.progress.percentComplete}%
                    </span>
                  </div>
                  <div
                    className="h-1 w-full rounded-full bg-surface-subtle overflow-hidden"
                    role="progressbar"
                    aria-valuenow={continueReadingBook.progress.percentComplete}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-label="Reading progress"
                  >
                    <div
                      className="h-full rounded-full bg-accent transition-[width] duration-200"
                      style={{
                        width: `${continueReadingBook.progress.percentComplete}%`,
                      }}
                    />
                  </div>
                </div>
              ) : (
                <p className="mt-3 text-xs text-ink-muted">
                  Ready to open from the beginning.
                </p>
              )}
              <div className="mt-5">
                <Button
                  variant="primary"
                  size="md"
                  leadingIcon={<BookOpen size={15} />}
                  onClick={() => onOpenBook(continueReadingBook.id)}
                >
                  {continueReadingBook.format === 'pdf' &&
                  continueReadingBook.progress &&
                  continueReadingBook.progress.totalPages &&
                  continueReadingBook.progress.currentPage > 1
                    ? `Resume page ${continueReadingBook.progress.currentPage}`
                    : continueReadingBook.format === 'epub' &&
                        continueReadingBook.progress &&
                        continueReadingBook.progress.percentComplete > 0
                      ? `Resume at ${continueReadingBook.progress.percentComplete}%`
                      : 'Open in Reader'}
                </Button>
              </div>
            </div>
          </div>
        ) : (
          <EmptyState
            compact
            icon={<BookOpen size={24} strokeWidth={1.5} />}
            title="Nothing in progress yet"
            description={
              totalBooks === 0
                ? 'Import a PDF in My Library to begin building your personal reading shelf.'
                : 'Select any book from My Library to open it in the Reader and track it here.'
            }
            action={
              <Button
                variant="secondary"
                onClick={() => onNavigate('library')}
                leadingIcon={<Library size={15} />}
              >
                Go to My Library
              </Button>
            }
          />
        )}
      </section>

      {/* Recently opened books */}
      <section aria-labelledby="recently-opened-heading">
        <div className="flex items-baseline justify-between gap-4 mb-5">
          <h2
            id="recently-opened-heading"
            className="font-serif text-xl sm:text-2xl font-medium tracking-[-0.015em] text-ink"
          >
            Recently opened
          </h2>
        </div>

        {isLoading ? (
          <div className="border-t border-line py-6 text-sm text-ink-muted">
            Loading recent activity...
          </div>
        ) : recentlyOpenedBooks.length > 0 ? (
          <ul className="border-t border-line divide-y divide-line">
            {recentlyOpenedBooks.slice(0, 6).map((book) => {
              const hasPages = Boolean(
                book.progress?.totalPages && book.progress.totalPages > 0,
              );
              return (
                <li key={book.id}>
                  <button
                    type="button"
                    onClick={() => onOpenBook(book.id)}
                    className="w-full py-4 flex items-center gap-4 text-left hover:bg-surface/70 px-2 -mx-2 rounded-md transition-colors cursor-pointer group focus-visible:outline-2 focus-visible:outline-offset-2"
                  >
                    <BookCoverTile
                      title={book.title}
                      tint={book.coverTint}
                      coverBlob={book.coverBlob}
                      size="sm"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="font-serif text-base font-medium text-ink truncate">
                        {book.title}
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-ink-muted">
                        <span className="font-mono uppercase">{book.format}</span>
                        {book.format === 'pdf' && hasPages && book.progress ? (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">
                              Page {book.progress.currentPage} of{' '}
                              {book.progress.totalPages} ({book.progress.percentComplete}%)
                            </span>
                          </>
                        ) : book.format === 'epub' &&
                          book.progress &&
                          (book.progress.percentComplete > 0 || book.progress.epubCfi) ? (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">
                              {book.progress.percentComplete}% read
                            </span>
                          </>
                        ) : (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">
                              {formatFileSize(book.fileSize)}
                            </span>
                          </>
                        )}
                        {book.lastOpenedAt ? (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>Opened {formatRelativeDate(book.lastOpenedAt)}</span>
                          </>
                        ) : null}
                      </div>
                    </div>
                    <span className="shrink-0 text-xs font-medium text-ink-muted group-hover:text-accent transition-colors hidden sm:inline-flex items-center gap-1">
                      <span>{hasPages || book.progress?.epubCfi ? 'Resume' : 'Open'}</span>
                      <ArrowRight size={13} aria-hidden="true" />
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="border-t border-line pt-6">
            <p className="text-sm text-ink-secondary">
              {totalBooks === 0
                ? 'Books you import and open will appear here in chronological order.'
                : 'You have books saved in your library, but none have been opened yet.'}
            </p>
          </div>
        )}
      </section>
    </div>
  );
}
