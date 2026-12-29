import { Check, Copy, Download, Laptop, Tablet, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { InstallPlatformHint } from '../../hooks/usePWAInstall';
import { Button } from './Button';

interface PWAInstallDialogProps {
  open: boolean;
  isInIframe: boolean;
  platform: InstallPlatformHint;
  onClose: () => void;
}

export function PWAInstallDialog({
  open,
  isInIframe,
  platform,
  onClose,
}: PWAInstallDialogProps) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) return;
    setCopied(false);
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const appUrl =
    typeof window !== 'undefined' ? window.location.origin : '';

  const handleCopyUrl = async () => {
    if (!appUrl) return;
    try {
      await navigator.clipboard.writeText(appUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 dark:bg-black/65"
      role="dialog"
      aria-modal="true"
      aria-labelledby="install-dialog-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-xl border border-line bg-surface p-6 text-ink shadow-xl space-y-5"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <h2
              id="install-dialog-title"
              className="font-serif text-xl font-medium text-ink"
            >
              Install MARGIN
            </h2>
            <p className="text-sm leading-relaxed text-ink-secondary">
              Add MARGIN as a standalone app with its own icon, taskbar or home screen shortcut, and offline reading support.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close install instructions"
            className="p-1.5 -mr-1.5 -mt-1.5 rounded-md text-ink-muted hover:text-ink hover:bg-surface-subtle transition-colors cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        {isInIframe ? (
          <div className="rounded-lg border border-line bg-surface-subtle p-4 space-y-3">
            <p className="text-xs leading-relaxed text-ink-secondary">
              Browsers disable one-tap installation inside an embedded preview window. Open MARGIN directly in <strong className="text-ink">Chrome</strong> or <strong className="text-ink">Edge</strong> on your laptop or Android tablet to use the native install prompt.
            </p>
            <div className="flex items-center justify-between gap-2 rounded-md border border-line bg-surface px-3 py-2">
              <span className="font-mono text-xs text-ink-secondary truncate">
                {appUrl}
              </span>
              <button
                type="button"
                onClick={() => void handleCopyUrl()}
                className="inline-flex items-center gap-1.5 shrink-0 px-2.5 py-1 rounded-sm text-xs font-medium text-ink hover:bg-surface-subtle transition-colors cursor-pointer"
              >
                {copied ? (
                  <>
                    <Check size={13} className="text-accent" aria-hidden="true" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy size={13} aria-hidden="true" />
                    <span>Copy</span>
                  </>
                )}
              </button>
            </div>
          </div>
        ) : null}

        <div className="space-y-4">
          {platform === 'ios' ? (
            <div className="space-y-1.5 text-sm text-ink-secondary leading-relaxed">
              <p className="font-medium text-ink">Safari on iPhone / iPad</p>
              <ol className="list-decimal list-inside space-y-1 text-xs">
                <li>Tap the Share button in the Safari toolbar.</li>
                <li>Scroll down and choose Add to Home Screen.</li>
                <li>Tap Add to finish installing MARGIN.</li>
              </ol>
            </div>
          ) : (
            <>
              <div className="flex gap-3 items-start">
                <Tablet
                  size={17}
                  className="text-accent shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <div className="space-y-1">
                  <p className="text-sm font-medium text-ink">
                    Android tablet (Chrome)
                  </p>
                  <p className="text-xs leading-relaxed text-ink-secondary">
                    Open the three-dot menu (<span className="font-mono">⋮</span>) and tap <strong className="text-ink">Install app</strong> (or <strong className="text-ink">Add to Home screen</strong>).
                  </p>
                </div>
              </div>

              <div className="flex gap-3 items-start">
                <Laptop
                  size={17}
                  className="text-accent shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <div className="space-y-1">
                  <p className="text-sm font-medium text-ink">
                    Windows laptop (Chrome or Edge)
                  </p>
                  <p className="text-xs leading-relaxed text-ink-secondary">
                    Click the install icon in the right side of the address bar, or open the browser menu and select <strong className="text-ink">Install MARGIN</strong> (Edge: <strong className="text-ink">Apps → Install this site as an app</strong>).
                  </p>
                </div>
              </div>
            </>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-line">
          <Button
            variant="primary"
            leadingIcon={<Download size={14} />}
            onClick={onClose}
          >
            Got it
          </Button>
        </div>
      </div>
    </div>
  );
}
