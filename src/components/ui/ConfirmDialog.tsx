import { useEffect, useRef } from 'react';
import { Button } from './Button';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel?: string;
  isBusy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel = 'Cancel',
  isBusy = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    cancelRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isBusy) {
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, isBusy, onCancel]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 dark:bg-black/65"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
      aria-describedby="confirm-dialog-desc"
      onClick={(event) => {
        if (event.target === event.currentTarget && !isBusy) {
          onCancel();
        }
      }}
    >
      <div className="w-full max-w-md rounded-lg border border-line bg-surface p-6 text-ink">
        <h2
          id="confirm-dialog-title"
          className="font-serif text-xl font-medium tracking-[-0.01em] text-ink"
        >
          {title}
        </h2>
        <p
          id="confirm-dialog-desc"
          className="mt-2.5 text-sm leading-relaxed text-ink-secondary"
        >
          {description}
        </p>
        <div className="mt-6 flex items-center justify-end gap-3">
          <Button
            ref={cancelRef}
            variant="secondary"
            disabled={isBusy}
            onClick={onCancel}
            className="min-h-[40px]"
          >
            {cancelLabel}
          </Button>
          <Button
            variant="danger"
            disabled={isBusy}
            onClick={onConfirm}
            className="min-h-[40px]"
          >
            {isBusy ? 'Working...' : confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
