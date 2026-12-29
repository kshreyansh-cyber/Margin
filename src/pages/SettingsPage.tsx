import {
  CheckCircle2,
  CloudOff,
  Loader2,
  LogOut,
  Moon,
  RefreshCw,
  Sun,
  Trash2,
} from 'lucide-react';
import { useState } from 'react';
import { clearAllLibraryData } from '../db/bookService';
import { DATABASE_NAME, DATABASE_VERSION } from '../db/database';
import { usePWAInstall } from '../hooks/usePWAInstall';
import type { SyncManagerState } from '../hooks/useSyncManager';
import type { StorageUsageInfo, ThemeMode } from '../types';
import { formatFileSize } from '../utils/format';
import { AlertBanner, type AlertTone } from '../components/ui/AlertBanner';
import { Button } from '../components/ui/Button';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { PageHeader } from '../components/ui/PageHeader';
import { PWAInstallButton } from '../components/ui/PWAInstallButton';

interface SettingsPageProps {
  theme: ThemeMode;
  onSelectTheme: (theme: ThemeMode) => void;
  totalBooks: number;
  totalQuotes: number;
  totalBytes: number;
  storageInfo: StorageUsageInfo | null;
  onLibraryCleared: () => void;
  sync: SyncManagerState;
}

function formatSyncTimestamp(iso: string | null): string {
  if (!iso) return 'Not synced yet';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Not synced yet';
  return date.toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

function getSyncStatusLabel(sync: SyncManagerState): string {
  if (sync.status === 'syncing') return sync.statusDetail ?? 'Syncing…';
  if (sync.status === 'offline') return 'Offline — changes stay on this device';
  if (sync.status === 'error') return 'Sync error';
  if (!sync.account) return 'Not connected';
  if (!sync.hasDriveToken) return 'Reconnect required';
  if (sync.status === 'synced') return 'Synced';
  return 'Ready to sync';
}

function GoogleSignInButton({
  label,
  disabled,
  loading,
  onClick,
}: {
  label: string;
  disabled?: boolean;
  loading?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled || loading}
      className="inline-flex items-center justify-center gap-3 px-4 min-h-[42px] sm:min-h-[40px] rounded-md border border-[#747775] bg-white text-[#1f1f1f] hover:bg-[#f8f9fa] active:bg-[#efefef] dark:border-[#8e918f] dark:bg-[#131314] dark:text-[#e3e3e3] dark:hover:bg-[#1f1f20] text-sm font-medium transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2"
    >
      {loading ? (
        <Loader2 size={16} className="animate-spin shrink-0" aria-hidden="true" />
      ) : (
        <svg
          width="18"
          height="18"
          viewBox="0 0 48 48"
          aria-hidden="true"
          className="shrink-0"
        >
          <path
            fill="#EA4335"
            d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
          />
          <path
            fill="#4285F4"
            d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
          />
          <path
            fill="#FBBC05"
            d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
          />
          <path
            fill="#34A853"
            d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
          />
        </svg>
      )}
      <span>{loading ? 'Connecting…' : label}</span>
    </button>
  );
}

export function SettingsPage({
  theme,
  onSelectTheme,
  totalBooks,
  totalQuotes,
  totalBytes,
  storageInfo,
  onLibraryCleared,
  sync,
}: SettingsPageProps) {
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [confirmDisconnectOpen, setConfirmDisconnectOpen] = useState(false);
  const [isClearing, setIsClearing] = useState(false);
  const [feedback, setFeedback] = useState<{
    tone: AlertTone;
    title: string;
  } | null>(null);
  const pwa = usePWAInstall();

  const handleClearLibrary = async () => {
    setIsClearing(true);
    setFeedback(null);
    try {
      await clearAllLibraryData();
      onLibraryCleared();
      setConfirmClearOpen(false);
      setFeedback({
        tone: 'success',
        title:
          'All locally stored books, progress records, and quotes were removed from this browser. Files in Google Drive were not deleted.',
      });
    } catch (error) {
      setFeedback({
        tone: 'error',
        title:
          error instanceof Error
            ? `Failed to clear data: ${error.message}`
            : 'Failed to clear local library data.',
      });
      setConfirmClearOpen(false);
    } finally {
      setIsClearing(false);
    }
  };

  const handleDisconnect = async () => {
    setConfirmDisconnectOpen(false);
    await sync.disconnect();
    setFeedback({
      tone: 'success',
      title:
        'Disconnected Google Drive. Your local library remains available on this device.',
    });
  };

  const hasLibraryData = totalBooks > 0 || totalQuotes > 0;
  const syncStatusLabel = getSyncStatusLabel(sync);

  return (
    <div className="space-y-10">
      <PageHeader
        title="Settings"
        description="Manage reading appearance, Google Drive sync, local storage, and application details."
      />

      {feedback ? (
        <AlertBanner
          tone={feedback.tone}
          title={feedback.title}
          onDismiss={() => setFeedback(null)}
        />
      ) : null}

      {/* Appearance */}
      <section aria-labelledby="appearance-heading" className="pb-10 border-b border-line">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-start">
          <div className="md:col-span-5">
            <h2
              id="appearance-heading"
              className="font-serif text-xl font-medium text-ink"
            >
              Appearance
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-ink-secondary">
              Choose a light or dark reading surface. Your preference is saved locally and restored automatically.
            </p>
          </div>

          <div className="md:col-span-7 flex md:justify-end">
            <div
              role="group"
              aria-label="Theme preference"
              className="inline-flex p-1 rounded-md border border-line bg-surface-subtle gap-1"
            >
              <button
                type="button"
                onClick={() => onSelectTheme('light')}
                aria-pressed={theme === 'light'}
                className={`inline-flex items-center gap-2 px-4 py-2 min-h-[42px] sm:min-h-[38px] rounded-sm text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  theme === 'light'
                    ? 'bg-surface text-ink border border-line'
                    : 'text-ink-secondary hover:text-ink border border-transparent'
                }`}
              >
                <Sun size={15} aria-hidden="true" />
                <span>Light</span>
              </button>
              <button
                type="button"
                onClick={() => onSelectTheme('dark')}
                aria-pressed={theme === 'dark'}
                className={`inline-flex items-center gap-2 px-4 py-2 min-h-[42px] sm:min-h-[38px] rounded-sm text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  theme === 'dark'
                    ? 'bg-surface text-ink border border-line'
                    : 'text-ink-secondary hover:text-ink border border-transparent'
                }`}
              >
                <Moon size={15} aria-hidden="true" />
                <span>Dark</span>
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Google Drive Sync */}
      <section aria-labelledby="sync-heading" className="pb-10 border-b border-line">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-start">
          <div className="md:col-span-5">
            <h2
              id="sync-heading"
              className="font-serif text-xl font-medium text-ink"
            >
              Google Drive sync
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-ink-secondary">
              Your books, covers, quotes, reading progress, and preferences sync automatically across your devices through Google Drive&apos;s hidden App Data space—so nothing clutters your visible Google Drive.
            </p>
            <p className="mt-2 text-xs leading-relaxed text-ink-muted">
              Only exported quote PDFs appear inside <span className="font-mono text-xs text-ink">MARGIN/exports/</span> in your Drive. Hidden sync data still counts toward your Google Account storage quota.
            </p>
          </div>

          <div className="md:col-span-7 space-y-4">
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

            {!sync.account ? (
              <div className="border border-line rounded-lg bg-surface p-5 space-y-4">
                <div className="space-y-1">
                  <p className="text-sm font-medium text-ink">
                    Sync is not connected
                  </p>
                  <p className="text-xs leading-relaxed text-ink-muted">
                    Sign in with Google to sync your books, covers, quotes, progress, and preferences across your laptop and tablet—without cluttering your visible Google Drive.
                  </p>
                </div>
                <GoogleSignInButton
                  label="Sign in with Google"
                  loading={sync.isConnecting}
                  onClick={() => void sync.connect()}
                />
              </div>
            ) : (
              <div className="space-y-4">
                <dl className="divide-y divide-line border border-line rounded-lg bg-surface px-5">
                  <div className="py-3.5 flex items-center justify-between gap-4 text-sm">
                    <dt className="text-ink-secondary">Account</dt>
                    <dd className="text-right min-w-0">
                      <span className="block text-ink truncate">
                        {sync.account.email ?? sync.account.displayName ?? 'Google account'}
                      </span>
                    </dd>
                  </div>

                  <div className="py-3.5 flex items-center justify-between gap-4 text-sm">
                    <dt className="text-ink-secondary">Status</dt>
                    <dd className="flex items-center gap-2 text-ink text-right">
                      {sync.status === 'syncing' ? (
                        <Loader2 size={14} className="animate-spin text-accent shrink-0" aria-hidden="true" />
                      ) : sync.status === 'offline' ? (
                        <CloudOff size={14} className="text-ink-muted shrink-0" aria-hidden="true" />
                      ) : null}
                      <span>{syncStatusLabel}</span>
                    </dd>
                  </div>

                  <div className="py-3.5 flex items-center justify-between gap-4 text-sm">
                    <dt className="text-ink-secondary">Last synced</dt>
                    <dd className="font-mono text-xs tabular-nums text-ink text-right">
                      {formatSyncTimestamp(sync.lastSyncedAt)}
                    </dd>
                  </div>

                  {sync.lastSummary ? (
                    <div className="py-3.5 flex items-center justify-between gap-4 text-sm">
                      <dt className="text-ink-secondary">Last sync result</dt>
                      <dd className="font-mono text-xs tabular-nums text-ink text-right">
                        {sync.lastSummary.uploadedBooks} uploaded ·{' '}
                        {sync.lastSummary.downloadedBooks} downloaded ·{' '}
                        {sync.lastSummary.mergedHighlights} quotes
                      </dd>
                    </div>
                  ) : null}

                  {sync.driveStorageBytes !== null ? (
                    <div className="py-3.5 flex items-center justify-between gap-4 text-sm">
                      <dt className="text-ink-secondary">Google Drive usage</dt>
                      <dd className="font-mono tabular-nums text-ink text-right">
                        {formatFileSize(sync.driveStorageBytes)}
                      </dd>
                    </div>
                  ) : null}

                  <div className="py-3.5 flex items-center justify-between gap-4 text-sm">
                    <div>
                      <dt className="text-ink-secondary">Automatic sync</dt>
                      <p className="text-xs text-ink-muted mt-0.5">
                        Sync changes automatically when online.
                      </p>
                    </div>
                    <dd>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={sync.autoSyncEnabled}
                        aria-label="Toggle automatic Google Drive sync"
                        onClick={() => void sync.toggleAutoSync(!sync.autoSyncEnabled)}
                        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 ${
                          sync.autoSyncEnabled
                            ? 'bg-accent border-accent'
                            : 'bg-surface-subtle border-line'
                        }`}
                      >
                        <span
                          className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                            sync.autoSyncEnabled ? 'translate-x-6' : 'translate-x-1'
                          }`}
                        />
                      </button>
                    </dd>
                  </div>
                </dl>

                {!sync.hasDriveToken ? (
                  <p className="text-xs leading-relaxed text-ink-muted">
                    For security, Drive access tokens are kept only in memory and cleared when you reload. Reconnect to resume syncing.
                  </p>
                ) : null}

                <div className="flex flex-wrap items-center gap-3">
                  {sync.hasDriveToken ? (
                    <Button
                      variant="primary"
                      disabled={sync.isSyncing || !sync.isOnline}
                      leadingIcon={
                        sync.isSyncing ? (
                          <Loader2 size={14} className="animate-spin" />
                        ) : (
                          <RefreshCw size={14} />
                        )
                      }
                      onClick={() => void sync.syncNow()}
                      className="min-h-[42px] sm:min-h-[40px]"
                    >
                      {sync.isSyncing ? 'Syncing…' : 'Sync now'}
                    </Button>
                  ) : (
                    <GoogleSignInButton
                      label="Reconnect Google Drive"
                      loading={sync.isConnecting}
                      onClick={() => void sync.connect()}
                    />
                  )}

                  <Button
                    variant="secondary"
                    disabled={sync.isSyncing}
                    leadingIcon={<LogOut size={14} />}
                    onClick={() => setConfirmDisconnectOpen(true)}
                    className="min-h-[42px] sm:min-h-[40px]"
                  >
                    Disconnect
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Install App */}
      <section aria-labelledby="install-heading" className="pb-10 border-b border-line">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-start">
          <div className="md:col-span-5">
            <h2
              id="install-heading"
              className="font-serif text-xl font-medium text-ink"
            >
              Install app
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-ink-secondary">
              Install MARGIN on your Windows laptop or Android tablet so it opens in its own window with an app icon and works offline.
            </p>
          </div>

          <div className="md:col-span-7">
            <div className="border border-line rounded-lg bg-surface p-5 space-y-4">
              {pwa.isInstalled ? (
                <div className="flex items-start gap-3">
                  <CheckCircle2
                    size={18}
                    className="text-accent shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <div className="space-y-1">
                    <p className="text-sm font-medium text-ink">
                      Installed on this device
                    </p>
                    <p className="text-xs leading-relaxed text-ink-muted">
                      MARGIN is running as a standalone app with offline caching enabled.
                    </p>
                  </div>
                </div>
              ) : (
                <>
                  <div className="space-y-1">
                    <p className="text-sm font-medium text-ink">
                      {pwa.isInstallable
                        ? 'Ready to install'
                        : 'Install via Chrome or Edge'}
                    </p>
                    <p className="text-xs leading-relaxed text-ink-muted">
                      {pwa.isInstallable
                        ? 'Click below to add MARGIN to your home screen, Start menu, or taskbar with one tap.'
                        : pwa.isInIframe
                          ? 'Open MARGIN directly in Chrome or Edge (outside the preview window) to trigger one-tap installation.'
                          : 'Use the button below to view the quick install steps for your Android tablet or Windows laptop.'}
                    </p>
                  </div>
                  <PWAInstallButton variant="settings" />
                </>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Local Data Management */}
      <section aria-labelledby="data-heading" className="pb-10 border-b border-line">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-start">
          <div className="md:col-span-5">
            <h2
              id="data-heading"
              className="font-serif text-xl font-medium text-ink"
            >
              Local data management
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-ink-secondary">
              Your books, reading progress, and highlights are stored locally in this browser&apos;s IndexedDB database for fast offline reading.
            </p>
          </div>

          <div className="md:col-span-7 space-y-6">
            <dl className="divide-y divide-line border border-line rounded-lg bg-surface px-5">
              <div className="py-3.5 flex items-center justify-between gap-4 text-sm">
                <dt className="text-ink-secondary">Stored books</dt>
                <dd className="font-mono tabular-nums text-ink">{totalBooks}</dd>
              </div>
              <div className="py-3.5 flex items-center justify-between gap-4 text-sm">
                <dt className="text-ink-secondary">Saved quotes</dt>
                <dd className="font-mono tabular-nums text-ink">{totalQuotes}</dd>
              </div>
              <div className="py-3.5 flex items-center justify-between gap-4 text-sm">
                <dt className="text-ink-secondary">Imported book files</dt>
                <dd className="font-mono tabular-nums text-ink">
                  {formatFileSize(totalBytes)}
                </dd>
              </div>
              {storageInfo?.supported &&
              storageInfo.usageBytes !== null &&
              storageInfo.quotaBytes !== null ? (
                <div className="py-3.5 flex items-center justify-between gap-4 text-sm">
                  <dt className="text-ink-secondary">Browser storage used</dt>
                  <dd className="font-mono tabular-nums text-ink">
                    {formatFileSize(storageInfo.usageBytes)} /{' '}
                    {formatFileSize(storageInfo.quotaBytes)}
                  </dd>
                </div>
              ) : null}
            </dl>

            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pt-1">
              <p className="text-xs text-ink-muted max-w-sm leading-relaxed">
                Clearing local library data removes all imported books, reading progress, and highlights from this browser only. Your theme preference and Google Drive files remain untouched.
              </p>
              <Button
                variant="danger"
                disabled={!hasLibraryData || isClearing}
                leadingIcon={<Trash2 size={14} />}
                onClick={() => setConfirmClearOpen(true)}
                className="min-h-[42px] sm:min-h-[40px] self-start sm:self-center"
              >
                Clear library data
              </Button>
            </div>
          </div>
        </div>
      </section>

      {/* Application Information */}
      <section aria-labelledby="about-heading">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-start">
          <div className="md:col-span-5">
            <h2
              id="about-heading"
              className="font-serif text-xl font-medium text-ink"
            >
              Application information
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-ink-secondary">
              Details about this build and local persistence engine.
            </p>
          </div>

          <div className="md:col-span-7">
            <dl className="divide-y divide-line border border-line rounded-lg bg-surface px-5">
              <div className="py-3.5 flex items-center justify-between gap-4 text-sm">
                <dt className="text-ink-secondary">Application</dt>
                <dd className="font-serif font-medium tracking-[0.06em] text-ink">
                  MARGIN
                </dd>
              </div>
              <div className="py-3.5 flex items-center justify-between gap-4 text-sm">
                <dt className="text-ink-secondary">Tagline</dt>
                <dd className="text-ink">Read. Reflect. Remember.</dd>
              </div>
              <div className="py-3.5 flex items-center justify-between gap-4 text-sm">
                <dt className="text-ink-secondary">Milestone</dt>
                <dd className="text-ink">
                  Phase 7 — Google Drive Sync &amp; EPUB Theme Fix
                </dd>
              </div>
              <div className="py-3.5 flex items-center justify-between gap-4 text-sm">
                <dt className="text-ink-secondary">Local database</dt>
                <dd className="font-mono text-xs text-ink">
                  {DATABASE_NAME} (schema v{DATABASE_VERSION})
                </dd>
              </div>
              <div className="py-3.5 flex items-center justify-between gap-4 text-sm">
                <dt className="text-ink-secondary">Persistence</dt>
                <dd className="text-ink">
                  IndexedDB (Dexie.js) + optional Google Drive sync
                </dd>
              </div>
            </dl>
          </div>
        </div>
      </section>

      <ConfirmDialog
        open={confirmClearOpen}
        title="Clear all local library data?"
        description={`This will permanently delete ${totalBooks} ${
          totalBooks === 1 ? 'book' : 'books'
        }, all reading progress, and ${totalQuotes} saved ${
          totalQuotes === 1 ? 'quote' : 'quotes'
        } from this browser. Files stored in Google Drive will not be deleted.`}
        confirmLabel="Clear all data"
        isBusy={isClearing}
        onConfirm={handleClearLibrary}
        onCancel={() => {
          if (!isClearing) setConfirmClearOpen(false);
        }}
      />

      <ConfirmDialog
        open={confirmDisconnectOpen}
        title="Disconnect Google Drive?"
        description="Your books, reading progress, and quotes stay safely on this device and in your Google Drive MARGIN/ folder. You can reconnect anytime."
        confirmLabel="Disconnect"
        onConfirm={handleDisconnect}
        onCancel={() => setConfirmDisconnectOpen(false)}
      />
    </div>
  );
}
