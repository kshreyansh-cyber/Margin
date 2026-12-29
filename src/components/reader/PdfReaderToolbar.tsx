import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Maximize2,
  Minimize2,
  MoveHorizontal,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { MAX_ZOOM, MIN_ZOOM } from '../../utils/pdfEngine';

interface PdfReaderToolbarProps {
  title: string;
  currentPage: number;
  totalPages: number;
  scale: number;
  isFitWidth: boolean;
  isFullscreen: boolean;
  disabled?: boolean;
  onBack: () => void;
  onGoToPage: (page: number) => void;
  onPrevPage: () => void;
  onNextPage: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFitWidth: () => void;
  onToggleFullscreen: () => void;
}

export function PdfReaderToolbar({
  title,
  currentPage,
  totalPages,
  scale,
  isFitWidth,
  isFullscreen,
  disabled = false,
  onBack,
  onGoToPage,
  onPrevPage,
  onNextPage,
  onZoomIn,
  onZoomOut,
  onFitWidth,
  onToggleFullscreen,
}: PdfReaderToolbarProps) {
  const [pageInput, setPageInput] = useState(String(currentPage));

  useEffect(() => {
    setPageInput(String(currentPage));
  }, [currentPage]);

  const commitPageInput = () => {
    const trimmed = pageInput.trim();
    const parsed = Number.parseInt(trimmed, 10);
    if (!Number.isFinite(parsed) || totalPages <= 0) {
      setPageInput(String(currentPage));
      return;
    }
    const clamped = Math.min(Math.max(parsed, 1), totalPages);
    setPageInput(String(clamped));
    if (clamped !== currentPage) {
      onGoToPage(clamped);
    }
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    commitPageInput();
  };

  const canGoPrev = !disabled && totalPages > 0 && currentPage > 1;
  const canGoNext = !disabled && totalPages > 0 && currentPage < totalPages;
  const canZoomOut = !disabled && scale > MIN_ZOOM + 0.001;
  const canZoomIn = !disabled && scale < MAX_ZOOM - 0.001;
  const zoomPercent = Math.round(scale * 100);

  return (
    <div
      role="toolbar"
      aria-label="PDF reader controls"
      className="shrink-0 bg-surface border-b border-line px-3 py-2.5 sm:px-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2"
    >
      {/* Left: Back & Book Title */}
      <div className="flex items-center gap-2.5 min-w-0 max-w-full sm:max-w-[34%]">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back to Library"
          className="inline-flex items-center justify-center gap-1.5 min-h-[38px] min-w-[38px] px-2 rounded-md text-xs font-medium text-ink-secondary hover:bg-surface-subtle hover:text-ink transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          <ArrowLeft size={16} aria-hidden="true" />
          <span className="hidden sm:inline">Library</span>
        </button>
        <span className="h-4 w-px bg-line shrink-0" aria-hidden="true" />
        <h2
          className="font-serif text-sm sm:text-[15px] font-medium text-ink truncate"
          title={title}
        >
          {title}
        </h2>
      </div>

      {/* Center: Page navigation */}
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={onPrevPage}
          disabled={!canGoPrev}
          aria-label="Previous page"
          className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-md text-ink-secondary hover:bg-surface-subtle hover:text-ink disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          <ChevronLeft size={17} aria-hidden="true" />
        </button>

        <form onSubmit={handleSubmit} className="flex items-center gap-1.5">
          <label htmlFor="reader-page-input" className="sr-only">
            Page number
          </label>
          <input
            id="reader-page-input"
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            disabled={disabled || totalPages <= 0}
            value={pageInput}
            onChange={(event) => {
              const digitsOnly = event.target.value.replace(/[^0-9]/g, '');
              setPageInput(digitsOnly);
            }}
            onBlur={commitPageInput}
            className="w-12 h-8 px-1.5 text-center rounded border border-line bg-canvas text-xs font-mono tabular-nums text-ink focus:border-line-strong focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-0 disabled:opacity-50"
          />
          <span className="text-xs font-mono tabular-nums text-ink-muted whitespace-nowrap">
            / {totalPages > 0 ? totalPages : '—'}
          </span>
        </form>

        <button
          type="button"
          onClick={onNextPage}
          disabled={!canGoNext}
          aria-label="Next page"
          className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-md text-ink-secondary hover:bg-surface-subtle hover:text-ink disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          <ChevronRight size={17} aria-hidden="true" />
        </button>
      </div>

      {/* Right: Zoom & Fullscreen */}
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={onZoomOut}
          disabled={!canZoomOut}
          aria-label="Zoom out"
          className="min-w-[36px] min-h-[38px] flex items-center justify-center rounded-md text-ink-secondary hover:bg-surface-subtle hover:text-ink disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          <ZoomOut size={16} aria-hidden="true" />
        </button>

        <span
          aria-live="polite"
          className="w-12 text-center text-xs font-mono tabular-nums text-ink-secondary select-none"
        >
          {zoomPercent}%
        </span>

        <button
          type="button"
          onClick={onZoomIn}
          disabled={!canZoomIn}
          aria-label="Zoom in"
          className="min-w-[36px] min-h-[38px] flex items-center justify-center rounded-md text-ink-secondary hover:bg-surface-subtle hover:text-ink disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          <ZoomIn size={16} aria-hidden="true" />
        </button>

        <span className="mx-1 h-4 w-px bg-line hidden sm:block" aria-hidden="true" />

        <button
          type="button"
          onClick={onFitWidth}
          disabled={disabled || totalPages <= 0}
          aria-pressed={isFitWidth}
          aria-label="Fit page to width"
          title="Fit to width"
          className={`inline-flex items-center gap-1.5 min-h-[38px] px-2.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 ${
            isFitWidth
              ? 'bg-surface-subtle text-ink border border-line'
              : 'text-ink-secondary border border-transparent hover:bg-surface-subtle hover:text-ink'
          }`}
        >
          <MoveHorizontal size={15} aria-hidden="true" />
          <span className="hidden md:inline">Fit width</span>
        </button>

        <button
          type="button"
          onClick={onToggleFullscreen}
          aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
          title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen reading mode'}
          className="inline-flex items-center gap-1.5 min-h-[38px] px-2.5 rounded-md text-xs font-medium text-ink-secondary hover:bg-surface-subtle hover:text-ink transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          {isFullscreen ? (
            <>
              <Minimize2 size={15} aria-hidden="true" />
              <span className="hidden sm:inline">Exit fullscreen</span>
            </>
          ) : (
            <>
              <Maximize2 size={15} aria-hidden="true" />
              <span className="hidden md:inline">Fullscreen</span>
            </>
          )}
        </button>
      </div>
    </div>
  );
}
