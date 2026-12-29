import { BookOpen, Check, Download, Trash2 } from 'lucide-react';
import type { HighlightColor, HighlightWithBook } from '../../types';
import { formatEpubLocationLabel } from '../../utils/epubEngine';
import { formatShortDate } from '../../utils/format';
import {
  HIGHLIGHT_COLOR_MAP,
  HIGHLIGHT_COLORS,
} from '../../utils/highlightColors';
import { Button } from '../ui/Button';

interface QuoteCardProps {
  quote: HighlightWithBook;
  isSelected?: boolean;
  isExporting?: boolean;
  onToggleSelect?: (highlightId: string) => void;
  onExportSingle?: (quote: HighlightWithBook) => void;
  onOpenInReader: (quote: HighlightWithBook) => void;
  onChangeColor: (highlightId: string, color: HighlightColor) => void;
  onRequestDelete: (quote: HighlightWithBook) => void;
}

export function QuoteCard({
  quote,
  isSelected = false,
  isExporting = false,
  onToggleSelect,
  onExportSingle,
  onOpenInReader,
  onChangeColor,
  onRequestDelete,
}: QuoteCardProps) {
  const colorMeta =
    HIGHLIGHT_COLOR_MAP[quote.color] ?? HIGHLIGHT_COLOR_MAP.yellow;
  const isEpub = quote.sourceFormat === 'epub' || Boolean(quote.epubCfi);
  const locationText = isEpub
    ? quote.locationLabel || formatEpubLocationLabel(quote.chapter, quote.spineIndex)
    : `Page ${quote.pageNumber}`;
  const showSeparateChapter =
    !isEpub ||
    (quote.chapter &&
      quote.chapter.trim().toLowerCase() !== 'unassigned' &&
      quote.chapter.trim().toLowerCase() !== locationText.trim().toLowerCase());

  return (
    <article
      className={`border bg-surface rounded-lg p-5 sm:p-6 flex flex-col gap-4 transition-colors duration-150 ${
        isSelected
          ? 'border-accent'
          : 'border-line hover:border-line-strong'
      }`}
    >
      {/* Unboxed quiet color & source metadata */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0 text-xs text-ink-muted">
          <span className="inline-flex items-center gap-1.5 text-ink-secondary shrink-0">
            <span
              className={`w-2.5 h-2.5 rounded-full shrink-0 ${colorMeta.swatchClass}`}
              aria-hidden="true"
            />
            <span>{colorMeta.label}</span>
          </span>
          <span aria-hidden="true">·</span>
          <span className="font-medium text-ink truncate max-w-[260px]" title={quote.bookTitle}>
            {quote.bookTitle}
          </span>
          {isEpub ? (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-mono uppercase text-[11px] text-accent">EPUB</span>
            </>
          ) : null}
          <span aria-hidden="true">·</span>
          <span
            className={`${isEpub ? 'truncate max-w-[180px]' : 'font-mono tabular-nums whitespace-nowrap'}`}
            title={locationText}
          >
            {locationText}
          </span>
          {showSeparateChapter ? (
            <>
              <span aria-hidden="true">·</span>
              <span className="truncate max-w-[180px]" title={quote.chapter}>
                {quote.chapter}
              </span>
            </>
          ) : null}
          <span aria-hidden="true">·</span>
          <span className="whitespace-nowrap">{formatShortDate(quote.createdAt)}</span>
        </div>

        {onToggleSelect ? (
          <label className="inline-flex items-center justify-center min-w-[36px] min-h-[36px] -m-1.5 shrink-0 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={isSelected}
              onChange={() => onToggleSelect(quote.id)}
              aria-label={`Select quote from ${quote.bookTitle}, ${locationText}`}
              className="sr-only"
            />
            <span
              aria-hidden="true"
              className={`w-4.5 h-4.5 rounded-[4px] border flex items-center justify-center transition-colors ${
                isSelected
                  ? 'bg-accent border-accent text-accent-ink'
                  : 'border-line-strong bg-canvas hover:border-ink-muted'
              }`}
            >
              {isSelected ? <Check size={12} strokeWidth={2.5} /> : null}
            </span>
          </label>
        ) : null}
      </div>

      {/* Quoted passage */}
      <blockquote className="font-serif text-[17px] sm:text-lg leading-relaxed text-ink max-w-prose">
        “{quote.selectedText}”
      </blockquote>

      {/* Actions */}
      <div className="pt-3.5 border-t border-line flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            disabled={!quote.bookExists}
            leadingIcon={<BookOpen size={14} />}
            onClick={() => onOpenInReader(quote)}
            className="min-h-[38px]"
            title={
              quote.bookExists
                ? isEpub
                  ? `Open this quote inside ${quote.bookTitle}`
                  : `Open page ${quote.pageNumber} of ${quote.bookTitle}`
                : 'Import this book file on this device to open it in the Reader'
            }
          >
            {isEpub ? 'Open in Reader' : `Open page ${quote.pageNumber}`}
          </Button>

          <div
            role="group"
            aria-label={`Change highlight color for quote from ${quote.bookTitle}`}
            className="flex items-center gap-1 pl-1"
          >
            {HIGHLIGHT_COLORS.map((option) => {
              const active = quote.color === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => onChangeColor(quote.id, option.id)}
                  aria-label={`Set color to ${option.label}`}
                  aria-pressed={active}
                  title={option.label}
                  className={`w-7 h-7 rounded-full flex items-center justify-center transition-transform cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 ${
                    active
                      ? 'ring-2 ring-ink ring-offset-2 ring-offset-surface'
                      : 'opacity-65 hover:opacity-100'
                  }`}
                >
                  <span
                    className={`w-4 h-4 rounded-full ${option.swatchClass}`}
                    aria-hidden="true"
                  />
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex items-center gap-1">
          {onExportSingle ? (
            <Button
              variant="ghost"
              size="sm"
              disabled={isExporting}
              leadingIcon={<Download size={14} />}
              onClick={() => onExportSingle(quote)}
              aria-label="Export this quote as PDF"
              className="min-h-[38px]"
            >
              Export
            </Button>
          ) : null}

          <Button
            variant="ghost"
            size="sm"
            leadingIcon={<Trash2 size={14} />}
            onClick={() => onRequestDelete(quote)}
            aria-label="Delete quote"
            className="min-h-[38px] text-ink-muted hover:text-danger hover:bg-danger-soft"
          >
            Delete
          </Button>
        </div>
      </div>
    </article>
  );
}
