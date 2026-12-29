import { BookOpen, Trash2 } from 'lucide-react';
import type { BookSummary } from '../../types';
import {
  formatFileSize,
  formatRelativeDate,
  formatShortDate,
} from '../../utils/format';
import { BookCoverTile } from '../ui/BookCoverTile';
import { Button } from '../ui/Button';

interface BookCardProps {
  book: BookSummary;
  onOpen: (bookId: string) => void;
  onRemove: (book: BookSummary) => void;
  compact?: boolean;
}

export function BookCard({
  book,
  onOpen,
  onRemove,
  compact = false,
}: BookCardProps) {
  const isEpub = book.format === 'epub';
  const hasPdfPages = Boolean(
    !isEpub && book.progress?.totalPages && book.progress.totalPages > 0,
  );
  const hasEpubProgress = Boolean(
    isEpub &&
      book.progress &&
      (book.progress.percentComplete > 0 || book.progress.epubCfi),
  );

  return (
    <article className="group border border-line bg-surface rounded-lg p-5 flex flex-col justify-between gap-5 transition-colors duration-150 hover:border-line-strong">
      <div className="flex items-start gap-4 min-w-0">
        <BookCoverTile
          title={book.title}
          tint={book.coverTint}
          coverBlob={book.coverBlob}
          size={compact ? 'sm' : 'md'}
        />

        <div className="min-w-0 flex-1">
          <h3 className="font-serif text-[17px] sm:text-lg font-medium leading-snug text-ink break-words line-clamp-2">
            {book.title}
          </h3>

          {book.author ? (
            <p className="mt-1 text-xs text-ink-secondary truncate" title={book.author}>
              {book.author}
              {book.publisher ? ` · ${book.publisher}` : ''}
            </p>
          ) : null}

          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-muted">
            <span
              className={`font-mono uppercase font-medium ${
                isEpub ? 'text-accent' : 'text-ink-secondary'
              }`}
            >
              {book.format}
            </span>
            {isEpub && book.chapterCount && book.chapterCount > 0 ? (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  {book.chapterCount} {book.chapterCount === 1 ? 'section' : 'sections'}
                </span>
              </>
            ) : null}
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              {formatFileSize(book.fileSize)}
            </span>
            <span aria-hidden="true">·</span>
            <span>Added {formatShortDate(book.importedAt)}</span>
          </div>

          {!compact && !book.author ? (
            <p className="mt-2 text-xs text-ink-secondary truncate" title={book.fileName}>
              {book.fileName}
            </p>
          ) : null}

          <div className="mt-2 text-xs text-ink-muted flex flex-wrap items-center gap-x-2 gap-y-0.5">
            {hasPdfPages && book.progress ? (
              <>
                <span className="font-mono tabular-nums text-ink-secondary">
                  Page {book.progress.currentPage} of {book.progress.totalPages} ·{' '}
                  {book.progress.percentComplete}%
                </span>
                {book.lastOpenedAt ? (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>Opened {formatRelativeDate(book.lastOpenedAt)}</span>
                  </>
                ) : null}
              </>
            ) : hasEpubProgress && book.progress ? (
              <>
                <span className="font-mono tabular-nums text-ink-secondary">
                  {book.progress.percentComplete}% read
                </span>
                {book.progress.currentChapter ? (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="truncate max-w-[160px]" title={book.progress.currentChapter}>
                      {book.progress.currentChapter}
                    </span>
                  </>
                ) : null}
                {book.lastOpenedAt ? (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>Opened {formatRelativeDate(book.lastOpenedAt)}</span>
                  </>
                ) : null}
              </>
            ) : book.lastOpenedAt ? (
              <span>Opened {formatRelativeDate(book.lastOpenedAt)}</span>
            ) : (
              <span>Not opened yet</span>
            )}
          </div>

          {(hasPdfPages || hasEpubProgress) && book.progress ? (
            <div
              className="mt-2 h-1 w-full max-w-[200px] rounded-full bg-surface-subtle overflow-hidden"
              role="progressbar"
              aria-valuenow={book.progress.percentComplete}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label={`Reading progress for ${book.title}`}
            >
              <div
                className="h-full rounded-full bg-accent transition-[width] duration-200"
                style={{ width: `${book.progress.percentComplete}%` }}
              />
            </div>
          ) : null}
        </div>
      </div>

      <div className="pt-3.5 border-t border-line flex items-center justify-between gap-3">
        <Button
          variant="secondary"
          size="sm"
          leadingIcon={<BookOpen size={14} />}
          onClick={() => onOpen(book.id)}
          className="min-h-[38px]"
        >
          {hasPdfPages && book.progress && book.progress.currentPage > 1
            ? `Resume p. ${book.progress.currentPage}`
            : hasEpubProgress && book.progress && book.progress.percentComplete > 0
              ? `Resume ${book.progress.percentComplete}%`
              : 'Open in Reader'}
        </Button>

        <Button
          variant="ghost"
          size="sm"
          leadingIcon={<Trash2 size={14} />}
          onClick={() => onRemove(book)}
          aria-label={`Remove ${book.title}`}
          className="min-h-[38px] text-ink-muted hover:text-danger hover:bg-danger-soft"
        >
          Remove
        </Button>
      </div>
    </article>
  );
}
