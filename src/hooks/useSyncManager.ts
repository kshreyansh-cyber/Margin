import { useCallback, useEffect, useRef, useState } from 'react';
import {
  clearCachedDriveFolderIds,
  getAutoSyncEnabled,
  getLastSyncedAt,
  setAutoSyncEnabled as persistAutoSyncEnabled,
  subscribeLocalDataChange,
} from '../db/syncMetaService';
import {
  getDriveAccessToken,
  initGoogleAuth,
  signInWithGoogle,
  signOutGoogle,
} from '../services/googleAuthService';
import {
  DriveAuthExpiredError,
  uploadExportedPdfToDrive,
} from '../services/googleDriveService';
import { runGoogleDriveSync } from '../services/syncEngine';
import type {
  ExportType,
  GoogleAccountInfo,
  SyncStatusState,
  SyncSummaryResult,
  ThemeMode,
} from '../types';

const AUTO_SYNC_DEBOUNCE_MS = 1500;
const VISIBILITY_SYNC_COOLDOWN_MS = 15_000;

export interface UseSyncManagerOptions {
  onRemoteThemeChange?: (theme: ThemeMode) => void;
}

export type DriveExportUploadStatus =
  | 'uploaded'
  | 'skipped_disconnected'
  | 'skipped_reconnect_required'
  | 'skipped_offline'
  | 'error';

export interface DriveExportUploadResult {
  status: DriveExportUploadStatus;
  fileId?: string;
  webViewLink?: string | null;
  errorMessage?: string;
}

export interface SyncManagerState {
  status: SyncStatusState;
  account: GoogleAccountInfo | null;
  hasDriveToken: boolean;
  isOnline: boolean;
  isConnecting: boolean;
  isSyncing: boolean;
  autoSyncEnabled: boolean;
  lastSyncedAt: string | null;
  statusDetail: string | null;
  errorMessage: string | null;
  conflictNotices: string[];
  lastSummary: SyncSummaryResult | null;
  driveStorageBytes: number | null;
  connect: () => Promise<void>;
  disconnect: () => Promise<void>;
  syncNow: () => Promise<void>;
  toggleAutoSync: (enabled: boolean) => Promise<void>;
  ensureDriveTokenForExport: () => Promise<{
    token: string | null;
    errorMessage?: string;
  }>;
  uploadExportPdf: (
    fileName: string,
    bytes: Uint8Array,
    meta: { exportType: ExportType; bookId: string | null },
    explicitToken?: string | null,
  ) => Promise<DriveExportUploadResult>;
  dismissError: () => void;
  dismissConflictNotices: () => void;
}

export function useSyncManager(
  options: UseSyncManagerOptions = {},
): SyncManagerState {
  const { onRemoteThemeChange } = options;
  const onRemoteThemeChangeRef = useRef(onRemoteThemeChange);
  onRemoteThemeChangeRef.current = onRemoteThemeChange;

  const [account, setAccount] = useState<GoogleAccountInfo | null>(null);
  const [hasDriveToken, setHasDriveToken] = useState<boolean>(() =>
    Boolean(getDriveAccessToken()),
  );
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [status, setStatus] = useState<SyncStatusState>('disconnected');
  const [isConnecting, setIsConnecting] = useState(false);
  const [autoSyncEnabled, setAutoSyncState] = useState(true);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [statusDetail, setStatusDetail] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [conflictNotices, setConflictNotices] = useState<string[]>([]);
  const [lastSummary, setLastSummary] = useState<SyncSummaryResult | null>(null);
  const [driveStorageBytes, setDriveStorageBytes] = useState<number | null>(null);

  const syncingRef = useRef(false);
  const pendingResyncRef = useRef(false);
  const debounceTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const autoSyncRef = useRef(autoSyncEnabled);
  autoSyncRef.current = autoSyncEnabled;
  const accountRef = useRef(account);
  accountRef.current = account;
  const isOnlineRef = useRef(isOnline);
  isOnlineRef.current = isOnline;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
    };
  }, []);

  // Hydrate persisted sync preferences (non-token metadata only)
  useEffect(() => {
    let active = true;
    Promise.all([getAutoSyncEnabled(), getLastSyncedAt()])
      .then(([autoEnabled, lastIso]) => {
        if (!active) return;
        setAutoSyncState(autoEnabled);
        setLastSyncedAt(lastIso);
      })
      .catch(() => {
        // Keep safe defaults if IndexedDB is busy.
      });
    return () => {
      active = false;
    };
  }, []);

  const executeSync = useCallback(async (explicitToken?: string) => {
    if (syncingRef.current) {
      pendingResyncRef.current = true;
      return;
    }

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      if (mountedRef.current) {
        setStatus('offline');
        setStatusDetail(null);
      }
      return;
    }

    const token = explicitToken ?? getDriveAccessToken();
    if (!token) {
      if (mountedRef.current) {
        setHasDriveToken(false);
        setStatus(accountRef.current ? 'idle' : 'disconnected');
        setStatusDetail(null);
      }
      return;
    }

    syncingRef.current = true;
    pendingResyncRef.current = false;

    if (mountedRef.current) {
      setStatus('syncing');
      setErrorMessage(null);
      setStatusDetail('Starting sync…');
    }

    try {
      const output = await runGoogleDriveSync(token, (detail) => {
        if (mountedRef.current) {
          setStatusDetail(detail);
        }
      });

      if (!mountedRef.current) return;

      setLastSyncedAt(output.summary.syncedAt);
      setLastSummary(output.summary);
      setDriveStorageBytes(output.driveStorageBytes);
      if (output.summary.conflictNotices.length > 0) {
        setConflictNotices(output.summary.conflictNotices);
      }
      if (output.updatedAppTheme && onRemoteThemeChangeRef.current) {
        onRemoteThemeChangeRef.current(output.updatedAppTheme);
      }
      setStatus('synced');
      setStatusDetail(null);
    } catch (error) {
      if (!mountedRef.current) return;

      if (error instanceof DriveAuthExpiredError) {
        setHasDriveToken(false);
        setStatus('error');
        setErrorMessage(error.message);
      } else if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setStatus('offline');
        setErrorMessage(null);
      } else {
        setStatus('error');
        setErrorMessage(
          error instanceof Error
            ? error.message
            : 'Sync failed. Your local library is safe on this device.',
        );
      }
      setStatusDetail(null);
    } finally {
      syncingRef.current = false;
      if (pendingResyncRef.current && mountedRef.current && autoSyncRef.current) {
        pendingResyncRef.current = false;
        window.setTimeout(() => {
          void executeSync();
        }, 1200);
      }
    }
  }, []);

  const scheduleAutoSync = useCallback(() => {
    if (!autoSyncRef.current || !accountRef.current || !getDriveAccessToken()) {
      return;
    }
    if (!isOnlineRef.current) {
      if (mountedRef.current) setStatus('offline');
      return;
    }
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
    }
    debounceTimerRef.current = window.setTimeout(() => {
      debounceTimerRef.current = null;
      void executeSync();
    }, AUTO_SYNC_DEBOUNCE_MS);
  }, [executeSync]);

  // Listen to Firebase Auth state changes (does NOT auto-sign-in or gate the app)
  useEffect(() => {
    return initGoogleAuth(
      (signedInAccount) => {
        if (!mountedRef.current) return;
        setAccount(signedInAccount);
        const tokenPresent = Boolean(getDriveAccessToken());
        setHasDriveToken(tokenPresent);
        if (!isOnlineRef.current) {
          setStatus('offline');
        } else if (tokenPresent) {
          setStatus((prev) => (prev === 'disconnected' ? 'idle' : prev));
        } else {
          // Signed-in session persisted by Firebase Auth, but in-memory Drive token needs reconnect.
          setStatus('idle');
        }
      },
      () => {
        if (!mountedRef.current) return;
        setAccount(null);
        setHasDriveToken(false);
        setDriveStorageBytes(null);
        setStatus('disconnected');
        setStatusDetail(null);
      },
    );
  }, []);

  // Listen to online/offline transitions
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handleOnline = () => {
      setIsOnline(true);
      if (accountRef.current && getDriveAccessToken()) {
        if (autoSyncRef.current) {
          void executeSync();
        } else {
          setStatus('idle');
        }
      } else if (accountRef.current) {
        setStatus('idle');
      }
    };

    const handleOffline = () => {
      setIsOnline(false);
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      if (accountRef.current) {
        setStatus('offline');
        setStatusDetail(null);
      }
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [executeSync]);

  // Subscribe to local DB writes for debounced auto-sync
  useEffect(() => {
    return subscribeLocalDataChange(() => {
      scheduleAutoSync();
    });
  }, [scheduleAutoSync]);

  // Pull changes from other devices automatically when returning to the app/tab
  useEffect(() => {
    if (typeof document === 'undefined') return;
    let lastFocusSyncMs = 0;

    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return;
      if (!autoSyncRef.current || !accountRef.current || !getDriveAccessToken()) {
        return;
      }
      if (!isOnlineRef.current) return;
      const now = Date.now();
      if (now - lastFocusSyncMs < VISIBILITY_SYNC_COOLDOWN_MS) return;
      lastFocusSyncMs = now;
      void executeSync();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [executeSync]);

  const connect = useCallback(async () => {
    if (isConnecting) return;
    setIsConnecting(true);
    setErrorMessage(null);
    setConflictNotices([]);

    try {
      const { account: connectedAccount, accessToken } = await signInWithGoogle();
      if (!mountedRef.current) return;
      setAccount(connectedAccount);
      setHasDriveToken(true);
      setIsConnecting(false);
      await executeSync(accessToken);
    } catch (error) {
      if (!mountedRef.current) return;
      setIsConnecting(false);
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'Unable to connect Google Drive.',
      );
      if (accountRef.current) {
        setStatus('error');
      }
    }
  }, [executeSync, isConnecting]);

  const disconnect = useCallback(async () => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    await signOutGoogle();
    await clearCachedDriveFolderIds();
    if (!mountedRef.current) return;
    setAccount(null);
    setHasDriveToken(false);
    setDriveStorageBytes(null);
    setErrorMessage(null);
    setConflictNotices([]);
    setStatusDetail(null);
    setStatus('disconnected');
  }, []);

  const syncNow = useCallback(async () => {
    await executeSync();
  }, [executeSync]);

  const toggleAutoSync = useCallback(
    async (enabled: boolean) => {
      setAutoSyncState(enabled);
      await persistAutoSyncEnabled(enabled);
      if (enabled && accountRef.current && getDriveAccessToken() && isOnlineRef.current) {
        scheduleAutoSync();
      }
    },
    [scheduleAutoSync],
  );

  const ensureDriveTokenForExport = useCallback(async (): Promise<{
    token: string | null;
    errorMessage?: string;
  }> => {
    if (!accountRef.current) {
      return { token: null };
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      return { token: null, errorMessage: 'You are offline.' };
    }
    const existing = getDriveAccessToken();
    if (existing) {
      return { token: existing };
    }
    // Must be called directly inside the user's click gesture so the popup isn't blocked.
    try {
      const { account: connectedAccount, accessToken } = await signInWithGoogle();
      if (mountedRef.current) {
        setAccount(connectedAccount);
        setHasDriveToken(true);
        setErrorMessage(null);
      }
      return { token: accessToken };
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : 'Google Drive authorization was not granted.';
      return { token: null, errorMessage: message };
    }
  }, []);

  const uploadExportPdf = useCallback(
    async (
      fileName: string,
      bytes: Uint8Array,
      meta: { exportType: ExportType; bookId: string | null },
      explicitToken?: string | null,
    ): Promise<DriveExportUploadResult> => {
      if (!accountRef.current && !explicitToken) {
        return { status: 'skipped_disconnected' };
      }
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        return { status: 'skipped_offline' };
      }
      const token = explicitToken ?? getDriveAccessToken();
      if (!token) {
        if (mountedRef.current) {
          setHasDriveToken(false);
        }
        return { status: 'skipped_reconnect_required' };
      }

      try {
        const result = await uploadExportedPdfToDrive(token, fileName, bytes, meta);
        if (mountedRef.current) {
          setDriveStorageBytes((prev) =>
            prev !== null ? prev + (result.sizeBytes ?? bytes.byteLength) : null,
          );
        }
        return {
          status: 'uploaded',
          fileId: result.fileId,
          webViewLink: result.webViewLink,
        };
      } catch (error) {
        if (error instanceof DriveAuthExpiredError) {
          if (mountedRef.current) {
            setHasDriveToken(false);
            setStatus('error');
            setErrorMessage(error.message);
          }
          return {
            status: 'skipped_reconnect_required',
            errorMessage: error.message,
          };
        }
        return {
          status: 'error',
          errorMessage:
            error instanceof Error
              ? error.message
              : 'Could not upload exported PDF to Google Drive.',
        };
      }
    },
    [],
  );

  const dismissError = useCallback(() => setErrorMessage(null), []);
  const dismissConflictNotices = useCallback(() => setConflictNotices([]), []);

  return {
    status,
    account,
    hasDriveToken,
    isOnline,
    isConnecting,
    isSyncing: status === 'syncing',
    autoSyncEnabled,
    lastSyncedAt,
    statusDetail,
    errorMessage,
    conflictNotices,
    lastSummary,
    driveStorageBytes,
    connect,
    disconnect,
    syncNow,
    toggleAutoSync,
    ensureDriveTokenForExport,
    uploadExportPdf,
    dismissError,
    dismissConflictNotices,
  };
}
