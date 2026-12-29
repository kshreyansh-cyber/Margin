import { db } from './database';
import type { SyncEntityType, SyncTombstoneRecord } from '../types';

const DEVICE_ID_KEY = 'deviceId';
const AUTO_SYNC_KEY = 'autoSyncEnabled';
const LAST_SYNCED_AT_KEY = 'lastSyncedAt';
const DRIVE_FOLDERS_KEY = 'driveFolderIds';
const REMOTE_BOOK_TITLES_KEY = 'remoteBookTitles';
const PREF_TIMESTAMPS_STORAGE_KEY = 'margin-pref-timestamps';

export type SyncablePreferenceKey =
  | 'appTheme'
  | 'epubTheme'
  | 'epubFontSize'
  | 'epubWidth';

export interface CachedDriveFolderIds {
  rootId: string;
  exportsId?: string | null;
  appDataManifestId?: string | null;
  manifestId?: string | null;
  /** Legacy optional fields kept for backward compatibility with older cached entries */
  booksId?: string | null;
  coversId?: string | null;
}

function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `sync-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
}

// ── Lightweight local-change event bus for debounced auto-sync ───────────────

type LocalChangeListener = () => void;
const localChangeListeners = new Set<LocalChangeListener>();

export function subscribeLocalDataChange(
  listener: LocalChangeListener,
): () => void {
  localChangeListeners.add(listener);
  return () => {
    localChangeListeners.delete(listener);
  };
}

export function emitLocalDataChange(): void {
  for (const listener of localChangeListeners) {
    try {
      listener();
    } catch {
      // Never let a sync listener break a local write.
    }
  }
}

// ── Sync metadata helpers ────────────────────────────────────────────────────

export async function getSyncMeta(key: string): Promise<string | null> {
  const row = await db.syncMeta.get(key);
  return row ? row.value : null;
}

export async function setSyncMeta(key: string, value: string): Promise<void> {
  await db.syncMeta.put({
    key,
    value,
    updatedAt: new Date().toISOString(),
  });
}

export async function deleteSyncMeta(key: string): Promise<void> {
  await db.syncMeta.delete(key);
}

let cachedDeviceId: string | null = null;

export async function getOrCreateDeviceId(): Promise<string> {
  if (cachedDeviceId) return cachedDeviceId;
  const existing = await getSyncMeta(DEVICE_ID_KEY);
  if (existing) {
    cachedDeviceId = existing;
    return existing;
  }
  const newId = `dev-${generateId()}`;
  await setSyncMeta(DEVICE_ID_KEY, newId);
  cachedDeviceId = newId;
  return newId;
}

export async function getAutoSyncEnabled(): Promise<boolean> {
  const raw = await getSyncMeta(AUTO_SYNC_KEY);
  if (raw === null) return true;
  return raw === 'true';
}

export async function setAutoSyncEnabled(enabled: boolean): Promise<void> {
  await setSyncMeta(AUTO_SYNC_KEY, enabled ? 'true' : 'false');
}

export async function getLastSyncedAt(): Promise<string | null> {
  return getSyncMeta(LAST_SYNCED_AT_KEY);
}

export async function setLastSyncedAt(iso: string): Promise<void> {
  await setSyncMeta(LAST_SYNCED_AT_KEY, iso);
}

export async function getCachedDriveFolderIds(): Promise<CachedDriveFolderIds | null> {
  const raw = await getSyncMeta(DRIVE_FOLDERS_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<CachedDriveFolderIds>;
    if (typeof parsed.rootId === 'string') {
      return {
        rootId: parsed.rootId,
        exportsId:
          typeof parsed.exportsId === 'string' ? parsed.exportsId : null,
        appDataManifestId:
          typeof parsed.appDataManifestId === 'string'
            ? parsed.appDataManifestId
            : null,
        manifestId:
          typeof parsed.manifestId === 'string' ? parsed.manifestId : null,
        booksId: typeof parsed.booksId === 'string' ? parsed.booksId : null,
        coversId: typeof parsed.coversId === 'string' ? parsed.coversId : null,
      };
    }
  } catch {
    // Corrupted cache entry; caller will rediscover folders.
  }
  return null;
}

export async function getRemoteBookTitles(): Promise<Record<string, string>> {
  const raw = await getSyncMeta(REMOTE_BOOK_TITLES_KEY);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object') {
      return parsed as Record<string, string>;
    }
  } catch {
    // Ignore malformed cache entry.
  }
  return {};
}

export async function setRemoteBookTitles(
  titles: Record<string, string>,
): Promise<void> {
  await setSyncMeta(REMOTE_BOOK_TITLES_KEY, JSON.stringify(titles));
}

export async function setCachedDriveFolderIds(
  ids: CachedDriveFolderIds,
): Promise<void> {
  await setSyncMeta(DRIVE_FOLDERS_KEY, JSON.stringify(ids));
}

export async function clearCachedDriveFolderIds(): Promise<void> {
  await deleteSyncMeta(DRIVE_FOLDERS_KEY);
}

// ── Tombstone helpers ────────────────────────────────────────────────────────

export function buildTombstoneId(
  entityType: SyncEntityType,
  entityId: string,
): string {
  return `${entityType}:${entityId}`;
}

export async function recordTombstoneInCurrentTransaction(
  entityType: SyncEntityType,
  entityId: string,
  deletedAt = new Date().toISOString(),
): Promise<SyncTombstoneRecord> {
  const deviceRow = await db.syncMeta.get(DEVICE_ID_KEY);
  let deviceId = deviceRow?.value ?? cachedDeviceId;
  if (!deviceId) {
    deviceId = `dev-${generateId()}`;
    await db.syncMeta.put({
      key: DEVICE_ID_KEY,
      value: deviceId,
      updatedAt: deletedAt,
    });
    cachedDeviceId = deviceId;
  }

  const tombstone: SyncTombstoneRecord = {
    id: buildTombstoneId(entityType, entityId),
    entityType,
    entityId,
    deletedAt,
    deviceId,
  };
  await db.syncTombstones.put(tombstone);
  return tombstone;
}

export async function getAllTombstones(): Promise<SyncTombstoneRecord[]> {
  return db.syncTombstones.toArray();
}

// ── Synchronous preference timestamp tracking (localStorage) ─────────────────

export type PreferenceTimestampsMap = Partial<
  Record<SyncablePreferenceKey, string>
>;

export function getPreferenceTimestamps(): PreferenceTimestampsMap {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(PREF_TIMESTAMPS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    return parsed as PreferenceTimestampsMap;
  } catch {
    return {};
  }
}

export function setPreferenceTimestamp(
  key: SyncablePreferenceKey,
  iso: string = new Date().toISOString(),
): void {
  if (typeof window === 'undefined') return;
  try {
    const current = getPreferenceTimestamps();
    current[key] = iso;
    window.localStorage.setItem(
      PREF_TIMESTAMPS_STORAGE_KEY,
      JSON.stringify(current),
    );
  } catch {
    // Ignore storage access restrictions.
  }
}
