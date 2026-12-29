import { Highlighter, X } from 'lucide-react';
import type { HighlightColor } from '../../types';
import { HIGHLIGHT_COLORS } from '../../utils/highlightColors';
import { Button } from '../ui/Button';

interface HighlightActionBarProps {
  selectedText: string;
  selectedColor: HighlightColor;
  isSaving: boolean;
  onSelectColor: (color: HighlightColor) => void;
  onSave: () => void;
  onCancel: () => void;
}

export function HighlightActionBar({
  selectedText,
  selectedColor,
  isSaving,
  onSelectColor,
  onSave,
  onCancel,
}: HighlightActionBarProps) {
  const preview =
    selectedText.length > 72
      ? `${selectedText.slice(0, 72).trim()}…`
      : selectedText;

  return (
    <div
      role="region"
      aria-label="Save selected highlight"
      className="absolute bottom-4 left-1/2 -translate-x-1/2 z-40 w-[calc(100%-2rem)] max-w-xl rounded-lg border border-line-strong bg-surface px-4 py-3 shadow-[0_6px_28px_rgba(0,0,0,0.14)] dark:shadow-[0_8px_32px_rgba(0,0,0,0.55)]"
      onPointerDown={(event) => {
        // Keep browser text selection alive when clicking swatches or buttons.
        event.preventDefault();
      }}
    >
      <div className="flex flex-col sm:flex-row sm:items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-xs text-ink-muted">Selected text</p>
          <p className="mt-0.5 text-xs sm:text-sm text-ink truncate" title={selectedText}>
            “{preview}”
          </p>
        </div>

        <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
          {/* Color swatches */}
          <div
            role="group"
            aria-label="Highlight color"
            className="flex items-center gap-1.5"
          >
            {HIGHLIGHT_COLORS.map((colorOption) => {
              const active = selectedColor === colorOption.id;
              return (
                <button
                  key={colorOption.id}
                  type="button"
                  onClick={() => onSelectColor(colorOption.id)}
                  aria-label={`${colorOption.label} highlight`}
                  aria-pressed={active}
                  title={colorOption.label}
                  className={`w-7 h-7 rounded-full flex items-center justify-center transition-transform cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 ${
                    active
                      ? 'ring-2 ring-ink ring-offset-2 ring-offset-surface scale-105'
                      : 'opacity-80 hover:opacity-100'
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
              variant="primary"
              size="sm"
              disabled={isSaving}
              leadingIcon={<Highlighter size={14} />}
              onClick={onSave}
              className="min-h-[36px]"
            >
              {isSaving ? 'Saving…' : 'Save'}
            </Button>
            <button
              type="button"
              onClick={onCancel}
              disabled={isSaving}
              aria-label="Cancel highlight selection"
              title="Cancel"
              className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-md text-ink-muted hover:bg-surface-subtle hover:text-ink transition-colors cursor-pointer disabled:opacity-40"
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
