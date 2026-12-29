import { db } from '../db/database';
import {
  applySyncedPreferences,
  getLocalSyncablePreferences,
} from '../db/preferencesService';
import {
  buildTombstoneId,
  getAllTombstones,
  getOrCreateDeviceId,
  setLastSyncedAt,
  setRemoteBookTitles,
} from '../db/syncMetaService';
import type {
  BookRecord,
  HighlightRecord,
  ReadingProgressRecord,
  SyncManifest,
  SyncSummaryResult,
  SyncTombstoneRecord,
  SyncableBookMetadata,
  SyncablePreferences,
  ThemeMode,
} from '../types';
import { normalizeSearchText } from '../utils/highlightAnchors';
import {
  DriveAuthExpiredError,
  buildAppDataAssetIndex,
  computeDriveSyncStorageBytes,
  deleteAppDataFilesForBook,
  downloadDriveBinary,
  ensureBookUploadedToAppData,
  ensureCoverUploadedToAppData,
  ensureMarginDriveFolders,
  listAppDataFiles,
  readRemoteManifest,
  writeRemoteManifest,
} from './googleDriveService';

export const SYNC_SCHEMA_VERSION = 1;

export interface MergeManifestsResult {
  merged: SyncManifest;
  idRemap: Map<string, string>;
  bookIdsToDeleteLocally: string[];
  highlightIdsToDeleteLocally: string[];
  mergedProgressCount: number;
  conflictNotices: string[];
}

function parseIsoMs(value: string | null | undefined): number {
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function pickNewerIso(a: string | null | undefined, b: string | null | undefined): string | null {
  const aMs = parseIsoMs(a);
  const bMs = parseIsoMs(b);
  if (aMs === 0 && bMs === 0) return a ?? b ?? null;
  return bMs > aMs ? (b ?? null) : (a ?? null);
}

function mergeTwoBookMeta(
  canonical: SyncableBookMetadata,
  incoming: SyncableBookMetadata,
): SyncableBookMetadata {
  const incomingNewer = parseIsoMs(incoming.updatedAt) > parseIsoMs(canonical.updatedAt);
  const primary = incomingNewer ? incoming : canonical;
  const secondary = incomingNewer ? canonical : incoming;

  return {
    ...secondary,
    ...primary,
    // Keep canonical ID stable so progress/highlights remain linked.
    id: canonical.id,
    title: primary.title || secondary.title,
    author: primary.author ?? secondary.author ?? null,
    publisher: primary.publisher ?? secondary.publisher ?? null,
    pageCount: primary.pageCount ?? secondary.pageCount ?? null,
    chapterCount: primary.chapterCount ?? secondary.chapterCount ?? null,
    toc: primary.toc?.length ? primary.toc : (secondary.toc ?? null),
    fileHash: canonical.fileHash ?? incoming.fileHash ?? null,
    driveFileId: canonical.driveFileId ?? incoming.driveFileId ?? null,
    driveCoverFileId:
      canonical.driveCoverFileId ?? incoming.driveCoverFileId ?? null,
    coverMimeType: canonical.coverMimeType ?? incoming.coverMimeType ?? null,
    coverSize: canonical.coverSize ?? incoming.coverSize ?? null,
    importedAt:
      parseIsoMs(canonical.importedAt) <= parseIsoMs(incoming.importedAt)
        ? canonical.importedAt
        : incoming.importedAt,
    lastOpenedAt: pickNewerIso(canonical.lastOpenedAt, incoming.lastOpenedAt),
    updatedAt:
      pickNewerIso(canonical.updatedAt, incoming.updatedAt) ?? primary.updatedAt,
  };
}

function isAtInitialStartPosition(
  progress: ReadingProgressRecord,
  isEpub: boolean,
): boolean {
  if (isEpub) {
    const pct = progress.percentComplete || 0;
    const chapterIdx = progress.currentChapterIndex ?? 0;
    return pct <= 1 && chapterIdx <= 0;
  }
  const page = progress.currentPage || 1;
  const scroll = progress.scrollOffset ?? 0;
  const pct = progress.percentComplete || 0;
  return page <= 1 && scroll <= 0 && pct <= 1;
}

function hasMeaningfulReadingProgress(
  progress: ReadingProgressRecord,
  isEpub: boolean,
): boolean {
  if (isEpub) {
    return (
      (progress.percentComplete || 0) > 1 ||
      (typeof progress.currentChapterIndex === 'number' &&
        progress.currentChapterIndex > 0)
    );
  }
  return (progress.currentPage || 1) > 1 || (progress.percentComplete || 0) > 1;
}

function mergeProgressPair(
  local: ReadingProgressRecord,
  remote: ReadingProgressRecord,
  book: SyncableBookMetadata,
): { winner: ReadingProgressRecord; notice: string | null } {
  const localReadMs = parseIsoMs(local.lastReadAt);
  const remoteReadMs = parseIsoMs(remote.lastReadAt);
  const localMs = parseIsoMs(local.lastReadAt ?? local.updatedAt);
  const remoteMs = parseIsoMs(remote.lastReadAt ?? remote.updatedAt);

  const isEpub = book.format === 'epub';
  let useRemote = false;

  if (remoteReadMs > 0 && localReadMs === 0) {
    useRemote = true;
  } else if (localReadMs > 0 && remoteReadMs === 0) {
    useRemote = false;
  } else if (
    isAtInitialStartPosition(local, isEpub) &&
    hasMeaningfulReadingProgress(remote, isEpub)
  ) {
    useRemote = true;
  } else if (
    isAtInitialStartPosition(remote, isEpub) &&
    hasMeaningfulReadingProgress(local, isEpub)
  ) {
    useRemote = false;
  } else if (remoteMs > localMs) {
    useRemote = true;
  } else if (remoteMs === localMs) {
    if (isEpub) {
      const localScore = (local.percentComplete || 0) + (local.epubCfi ? 1 : 0);
      const remoteScore =
        (remote.percentComplete || 0) + (remote.epubCfi ? 1 : 0);
      useRemote = remoteScore > localScore;
    } else {
      useRemote =
        (remote.percentComplete || 0) > (local.percentComplete || 0) ||
        (remote.currentPage || 0) > (local.currentPage || 0);
    }
  }

  const chosen = useRemote ? remote : local;
  const normalized: ReadingProgressRecord = isEpub
    ? {
        id: local.id,
        bookId: book.id,
        currentPage: 1,
        totalPages: null,
        percentComplete: Math.min(100, Math.max(0, chosen.percentComplete || 0)),
        scrollOffset: null,
        epubCfi: chosen.epubCfi ?? (useRemote ? local.epubCfi : remote.epubCfi) ?? null,
        currentChapter: chosen.currentChapter ?? null,
        currentChapterIndex:
          typeof chosen.currentChapterIndex === 'number'
            ? chosen.currentChapterIndex
            : null,
        lastReadAt: chosen.lastReadAt ?? chosen.updatedAt,
        updatedAt: chosen.updatedAt,
      }
    : {
        id: local.id,
        bookId: book.id,
        currentPage: Math.max(1, chosen.currentPage || 1),
        totalPages: chosen.totalPages ?? book.pageCount ?? null,
        percentComplete: Math.min(100, Math.max(0, chosen.percentComplete || 0)),
        scrollOffset: chosen.scrollOffset ?? null,
        epubCfi: null,
        currentChapter: null,
        currentChapterIndex: null,
        lastReadAt: chosen.lastReadAt ?? chosen.updatedAt,
        updatedAt: chosen.updatedAt,
      };

  let notice: string | null = null;
  if (useRemote) {
    const localPct = Math.round(local.percentComplete || 0);
    const remotePct = Math.round(remote.percentComplete || 0);
    if (
      isEpub &&
      ((remote.epubCfi && remote.epubCfi !== local.epubCfi) ||
        remotePct !== localPct)
    ) {
      notice = `Updated EPUB reading position for "${book.title}" to ${remotePct}% from Google Drive.`;
    } else if (!isEpub && remote.currentPage !== local.currentPage) {
      notice = `Updated reading position for "${book.title}" to page ${remote.currentPage} from Google Drive.`;
    }
  }

  return { winner: normalized, notice };
}

function getSemanticHighlightKey(hl: HighlightRecord, targetBookId: string): string {
  const normalizedText = normalizeSearchText(
    hl.selectedText || hl.quoteText || '',
  );
  const format =
    hl.sourceFormat ?? (hl.epubCfi && hl.epubCfi.length > 0 ? 'epub' : 'pdf');

  if (format === 'epub') {
    if (hl.epubCfi && hl.epubCfi.trim().length > 0) {
      return `epub:${targetBookId}:cfi:${hl.epubCfi.trim()}`;
    }
    return `epub:${targetBookId}:spine:${hl.spineIndex ?? 'none'}:${normalizedText}`;
  }
  return `pdf:${targetBookId}:p${hl.pageNumber}:${normalizedText}`;
}

function mergePreferences(
  local: SyncablePreferences,
  remote: SyncablePreferences,
): SyncablePreferences {
  const pick = <T extends { value: unknown; updatedAt: string }>(
    a: T | undefined,
    b: T | undefined,
  ): T | undefined => {
    if (!a) return b;
    if (!b) return a;
    return parseIsoMs(b.updatedAt) > parseIsoMs(a.updatedAt) ? b : a;
  };

  return {
    appTheme: pick(local.appTheme, remote.appTheme),
    epubTheme: pick(local.epubTheme, remote.epubTheme),
    epubFontSize: pick(local.epubFontSize, remote.epubFontSize),
    epubWidth: pick(local.epubWidth, remote.epubWidth),
  };
}

/**
 * Pure conflict-resolution function merging a local manifest and remote manifest.
 * Safe to run in Node.js unit tests without IndexedDB or Google Drive.
 */
export function mergeManifests(
  localManifest: SyncManifest,
  remoteManifest: SyncManifest | null,
  deviceId: string,
  nowIso: string = new Date().toISOString(),
): MergeManifestsResult {
  const remote: SyncManifest = remoteManifest ?? {
    schemaVersion: SYNC_SCHEMA_VERSION,
    updatedAt: new Date(0).toISOString(),
    deviceId: 'remote-empty',
    books: [],
    readingProgress: [],
    highlights: [],
    tombstones: [],
    preferences: {},
  };

  const idRemap = new Map<string, string>();
  const conflictNotices: string[] = [];

  // 1. Merge tombstones (newest deletedAt wins per entity)
  const tombstonesByKey = new Map<string, SyncTombstoneRecord>();
  for (const t of [...localManifest.tombstones, ...remote.tombstones]) {
    const key = buildTombstoneId(t.entityType, t.entityId);
    const existing = tombstonesByKey.get(key);
    if (!existing || parseIsoMs(t.deletedAt) > parseIsoMs(existing.deletedAt)) {
      tombstonesByKey.set(key, { ...t, id: key });
    }
  }

  const getBookTombstoneMs = (bookId: string): number => {
    const t = tombstonesByKey.get(buildTombstoneId('book', bookId));
    return t ? parseIsoMs(t.deletedAt) : 0;
  };
  const getHighlightTombstoneMs = (hlId: string): number => {
    const t = tombstonesByKey.get(buildTombstoneId('highlight', hlId));
    return t ? parseIsoMs(t.deletedAt) : 0;
  };

  // 2. Merge books with tombstone suppression + fileHash deduplication
  const allCandidates: Array<{ source: 'local' | 'remote'; meta: SyncableBookMetadata }> = [
    ...localManifest.books.map((meta) => ({ source: 'local' as const, meta })),
    ...remote.books.map((meta) => ({ source: 'remote' as const, meta })),
  ];

  const mergedBooksById = new Map<string, SyncableBookMetadata>();
  const canonicalIdByHash = new Map<string, string>();
  const tombstonedBookIds = new Set<string>();

  for (const { meta } of allCandidates) {
    const deletedMs = getBookTombstoneMs(meta.id);
    const updatedMs = parseIsoMs(meta.updatedAt);

    if (deletedMs > 0 && deletedMs >= updatedMs) {
      tombstonedBookIds.add(meta.id);
      continue;
    }

    // Re-imported after deletion: clear stale tombstone so it stays visible.
    if (deletedMs > 0 && updatedMs > deletedMs) {
      tombstonesByKey.delete(buildTombstoneId('book', meta.id));
    }

    // Match by existing ID first, then by content hash for cross-device dedupe.
    const existingById = mergedBooksById.get(meta.id);
    if (existingById) {
      mergedBooksById.set(meta.id, mergeTwoBookMeta(existingById, meta));
      if (meta.fileHash) {
        canonicalIdByHash.set(meta.fileHash, meta.id);
      }
      continue;
    }

    if (meta.fileHash && canonicalIdByHash.has(meta.fileHash)) {
      const canonicalId = canonicalIdByHash.get(meta.fileHash)!;
      const canonical = mergedBooksById.get(canonicalId)!;
      idRemap.set(meta.id, canonicalId);
      mergedBooksById.set(canonicalId, mergeTwoBookMeta(canonical, meta));
      continue;
    }

    mergedBooksById.set(meta.id, { ...meta });
    if (meta.fileHash) {
      canonicalIdByHash.set(meta.fileHash, meta.id);
    }
  }

  const localBookIds = new Set(localManifest.books.map((b) => b.id));
  const bookIdsToDeleteLocally: string[] = [];
  for (const localId of localBookIds) {
    if (idRemap.has(localId) || (tombstonedBookIds.has(localId) && !mergedBooksById.has(localId))) {
      bookIdsToDeleteLocally.push(localId);
    }
  }

  // 3. Merge reading progress (format-safe, real progress & newest timestamp wins)
  const localProgressByBook = new Map<string, ReadingProgressRecord>();
  for (const p of localManifest.readingProgress) {
    const mappedId = idRemap.get(p.bookId) ?? p.bookId;
    const targetBook = mergedBooksById.get(mappedId);
    if (!targetBook) continue;
    const prev = localProgressByBook.get(mappedId);
    if (!prev) {
      localProgressByBook.set(mappedId, { ...p, bookId: mappedId });
    } else {
      const { winner } = mergeProgressPair(prev, { ...p, bookId: mappedId }, targetBook);
      localProgressByBook.set(mappedId, winner);
    }
  }

  const remoteProgressByBook = new Map<string, ReadingProgressRecord>();
  for (const p of remote.readingProgress) {
    const mappedId = idRemap.get(p.bookId) ?? p.bookId;
    const targetBook = mergedBooksById.get(mappedId);
    if (!targetBook) continue;
    const prev = remoteProgressByBook.get(mappedId);
    if (!prev) {
      remoteProgressByBook.set(mappedId, { ...p, bookId: mappedId });
    } else {
      const { winner } = mergeProgressPair(prev, { ...p, bookId: mappedId }, targetBook);
      remoteProgressByBook.set(mappedId, winner);
    }
  }

  const mergedProgress: ReadingProgressRecord[] = [];
  for (const [bookId, book] of mergedBooksById.entries()) {
    const localP = localProgressByBook.get(bookId);
    const remoteP = remoteProgressByBook.get(bookId);
    if (localP && remoteP) {
      const { winner, notice } = mergeProgressPair(localP, remoteP, book);
      mergedProgress.push(winner);
      if (notice) conflictNotices.push(notice);
    } else if (localP) {
      mergedProgress.push(localP);
    } else if (remoteP) {
      mergedProgress.push({
        ...remoteP,
        bookId,
        ...(book.format === 'epub'
          ? { currentPage: 1, totalPages: null, scrollOffset: null }
          : { epubCfi: null, currentChapter: null, currentChapterIndex: null }),
      });
    }
  }

  // 4. Union-merge highlights with tombstone suppression + ID/semantic dedupe
  const mergedHighlightsById = new Map<string, HighlightRecord>();
  const idBySemanticKey = new Map<string, string>();
  const suppressedHighlightIds = new Set<string>();

  for (const hl of [...localManifest.highlights, ...remote.highlights]) {
    const mappedBookId = idRemap.get(hl.bookId) ?? hl.bookId;
    if (!mergedBooksById.has(mappedBookId)) {
      suppressedHighlightIds.add(hl.id);
      continue;
    }

    const deletedMs = getHighlightTombstoneMs(hl.id);
    const updatedMs = parseIsoMs(hl.updatedAt);
    if (deletedMs > 0 && deletedMs >= updatedMs) {
      suppressedHighlightIds.add(hl.id);
      continue;
    }
    if (deletedMs > 0 && updatedMs > deletedMs) {
      tombstonesByKey.delete(buildTombstoneId('highlight', hl.id));
    }

    const candidate: HighlightRecord = { ...hl, bookId: mappedBookId };
    const existingById = mergedHighlightsById.get(candidate.id);
    if (existingById) {
      if (parseIsoMs(candidate.updatedAt) > parseIsoMs(existingById.updatedAt)) {
        mergedHighlightsById.set(candidate.id, candidate);
      }
      continue;
    }

    const semKey = getSemanticHighlightKey(candidate, mappedBookId);
    const existingSemId = idBySemanticKey.get(semKey);
    if (existingSemId) {
      const existingSem = mergedHighlightsById.get(existingSemId);
      if (
        existingSem &&
        parseIsoMs(candidate.updatedAt) > parseIsoMs(existingSem.updatedAt)
      ) {
        mergedHighlightsById.set(existingSemId, {
          ...candidate,
          id: existingSemId,
        });
      }
      suppressedHighlightIds.add(candidate.id);
      continue;
    }

    mergedHighlightsById.set(candidate.id, candidate);
    idBySemanticKey.set(semKey, candidate.id);
  }

  const highlightIdsToDeleteLocally: string[] = [];
  for (const localHl of localManifest.highlights) {
    if (
      suppressedHighlightIds.has(localHl.id) ||
      !mergedHighlightsById.has(localHl.id)
    ) {
      highlightIdsToDeleteLocally.push(localHl.id);
    }
  }

  // 5. Preferences LWW merge
  const mergedPreferences = mergePreferences(
    localManifest.preferences,
    remote.preferences,
  );

  const merged: SyncManifest = {
    schemaVersion: SYNC_SCHEMA_VERSION,
    updatedAt: nowIso,
    deviceId,
    books: Array.from(mergedBooksById.values()),
    readingProgress: mergedProgress,
    highlights: Array.from(mergedHighlightsById.values()),
    tombstones: Array.from(tombstonesByKey.values()),
    preferences: mergedPreferences,
  };

  return {
    merged,
    idRemap,
    bookIdsToDeleteLocally,
    highlightIdsToDeleteLocally,
    mergedProgressCount: mergedProgress.length,
    conflictNotices,
  };
}

function toSyncableBookMeta(book: BookRecord): SyncableBookMetadata {
  const { fileBlob: _fileBlob, coverBlob, ...rest } = book;
  void _fileBlob;
  return {
    ...rest,
    coverMimeType: coverBlob ? coverBlob.type || 'image/jpeg' : null,
    coverSize: coverBlob ? coverBlob.size : null,
  };
}

export interface RunSyncOutput {
  summary: SyncSummaryResult;
  driveStorageBytes: number;
  updatedAppTheme: ThemeMode | null;
}

export async function runGoogleDriveSync(
  accessToken: string,
  onStatusDetail?: (detail: string) => void,
): Promise<RunSyncOutput> {
  const deviceId = await getOrCreateDeviceId();
  const nowIso = new Date().toISOString();

  onStatusDetail?.('Connecting to Google Drive…');
  const folders = await ensureMarginDriveFolders(accessToken);

  onStatusDetail?.('Reading sync data…');
  const [
    { manifest: remoteManifest, manifestFileId, legacyVisibleManifestId },
    appDataFiles,
    localBooks,
    localProgress,
    localHighlights,
    localTombstones,
    localPreferences,
  ] = await Promise.all([
    readRemoteManifest(accessToken, folders),
    listAppDataFiles(accessToken),
    db.books.toArray(),
    db.readingProgress.toArray(),
    db.highlights.toArray(),
    getAllTombstones(),
    getLocalSyncablePreferences(),
  ]);

  const appDataIndex = buildAppDataAssetIndex(appDataFiles);

  const localManifest: SyncManifest = {
    schemaVersion: SYNC_SCHEMA_VERSION,
    updatedAt: nowIso,
    deviceId,
    books: localBooks.map(toSyncableBookMeta),
    readingProgress: localProgress,
    highlights: localHighlights,
    tombstones: localTombstones,
    preferences: localPreferences,
  };

  const mergeResult = mergeManifests(localManifest, remoteManifest, deviceId, nowIso);
  const {
    merged,
    bookIdsToDeleteLocally,
    highlightIdsToDeleteLocally,
    conflictNotices,
  } = mergeResult;

  const mergedBookIdSet = new Set(merged.books.map((b) => b.id));

  // Delete hidden appDataFolder copies for books that are permanently tombstoned.
  for (const tombstone of merged.tombstones) {
    if (tombstone.entityType === 'book' && !mergedBookIdSet.has(tombstone.entityId)) {
      await deleteAppDataFilesForBook(accessToken, tombstone.entityId, appDataIndex);
    }
  }

  const localBooksById = new Map<string, BookRecord>();
  for (const b of localBooks) {
    localBooksById.set(b.id, b);
  }

  // Handle cross-device duplicate hash ID remapping: keep the local blob under canonical ID if needed.
  const localBlobByHash = new Map<string, BookRecord>();
  for (const b of localBooks) {
    if (b.fileHash) {
      localBlobByHash.set(b.fileHash, b);
    }
  }

  let uploadedBooks = 0;
  let downloadedBooks = 0;

  // Build title lookup for every book in the merged manifest so quotes always show real titles.
  const remoteBookTitles: Record<string, string> = {};
  for (const meta of merged.books) {
    remoteBookTitles[meta.id] = meta.title;
  }

  // Synchronize book files and covers strictly inside hidden `appDataFolder`.
  // Visible Google Drive stays completely clean (only exported PDFs appear in `MARGIN/exports/`).
  for (let i = 0; i < merged.books.length; i += 1) {
    const meta = merged.books[i];
    let localBook = localBooksById.get(meta.id);

    // If not found by ID, check if this device already has the exact same file by hash.
    if (!localBook && meta.fileHash) {
      const sameHashLocal = localBlobByHash.get(meta.fileHash);
      if (sameHashLocal) {
        const { coverMimeType: _cm, coverSize: _cs, ...bookMeta } = meta;
        void _cm;
        void _cs;
        localBook = {
          ...bookMeta,
          fileBlob: sameHashLocal.fileBlob,
          coverBlob: sameHashLocal.coverBlob ?? null,
        };
        await db.books.put(localBook);
        localBooksById.set(localBook.id, localBook);
      }
    }

    if (localBook) {
      let nextDriveFileId: string | null = localBook.driveFileId ?? null;
      let nextDriveCoverFileId: string | null = localBook.driveCoverFileId ?? null;
      let nextCoverBlob: Blob | null = localBook.coverBlob ?? null;

      try {
        const existingAppDataBook =
          appDataIndex.booksById.get(localBook.id) ??
          (localBook.fileHash ? appDataIndex.booksByHash.get(localBook.fileHash) : undefined);

        if (!existingAppDataBook) {
          onStatusDetail?.(`Syncing book "${meta.title}"…`);
        }

        const bookUpload = await ensureBookUploadedToAppData(
          accessToken,
          localBook,
          appDataIndex,
        );
        nextDriveFileId = bookUpload.driveFileId;
        if (bookUpload.uploaded) {
          uploadedBooks += 1;
        }
      } catch (error) {
        if (error instanceof DriveAuthExpiredError) throw error;
        conflictNotices.push(
          `Could not upload "${meta.title}" to account sync: ${
            error instanceof Error ? error.message : 'network error.'
          }`,
        );
      }

      if (nextCoverBlob) {
        try {
          const coverUpload = await ensureCoverUploadedToAppData(
            accessToken,
            localBook.id,
            localBook.fileHash ?? null,
            nextCoverBlob,
            appDataIndex,
          );
          nextDriveCoverFileId = coverUpload.driveCoverFileId;
        } catch (error) {
          if (error instanceof DriveAuthExpiredError) throw error;
          // Cover sync failure is non-fatal; keep book usable.
        }
      } else {
        const remoteCover = appDataIndex.coversByBookId.get(localBook.id);
        if (remoteCover) {
          try {
            nextCoverBlob = await downloadDriveBinary(
              accessToken,
              remoteCover.id,
              remoteCover.mimeType || meta.coverMimeType || 'image/jpeg',
            );
            nextDriveCoverFileId = remoteCover.id;
          } catch (error) {
            if (error instanceof DriveAuthExpiredError) throw error;
            // Non-fatal cover download error.
          }
        }
      }

      const updatedMeta: SyncableBookMetadata = {
        ...meta,
        driveFileId: nextDriveFileId,
        driveCoverFileId: nextDriveCoverFileId,
        coverMimeType: nextCoverBlob
          ? nextCoverBlob.type || 'image/jpeg'
          : meta.coverMimeType ?? null,
        coverSize: nextCoverBlob ? nextCoverBlob.size : meta.coverSize ?? null,
      };
      merged.books[i] = updatedMeta;

      await db.books.update(localBook.id, {
        title: updatedMeta.title,
        author: updatedMeta.author,
        publisher: updatedMeta.publisher,
        pageCount: updatedMeta.pageCount,
        chapterCount: updatedMeta.chapterCount,
        toc: updatedMeta.toc,
        driveFileId: nextDriveFileId,
        driveCoverFileId: nextDriveCoverFileId,
        ...(nextCoverBlob && !localBook.coverBlob ? { coverBlob: nextCoverBlob } : {}),
        lastOpenedAt: updatedMeta.lastOpenedAt,
        updatedAt: updatedMeta.updatedAt,
      });
      continue;
    }

    // Remote book does not exist on this device yet — download from hidden appDataFolder.
    const appDataBook =
      appDataIndex.booksById.get(meta.id) ??
      (meta.fileHash ? appDataIndex.booksByHash.get(meta.fileHash) : undefined);

    if (!appDataBook) {
      conflictNotices.push(
        `"${meta.title}" is waiting to sync from your other device. Open MARGIN there and tap Sync now once.`,
      );
      continue;
    }

    try {
      onStatusDetail?.(`Downloading "${meta.title}"…`);
      const expectedMime =
        meta.mimeType ||
        appDataBook.mimeType ||
        (meta.format === 'epub' ? 'application/epub+zip' : 'application/pdf');
      const fileBlob = await downloadDriveBinary(
        accessToken,
        appDataBook.id,
        expectedMime,
      );

      let coverBlob: Blob | null = null;
      let driveCoverFileId: string | null = null;
      const appDataCover = appDataIndex.coversByBookId.get(meta.id);
      if (appDataCover) {
        driveCoverFileId = appDataCover.id;
        try {
          coverBlob = await downloadDriveBinary(
            accessToken,
            appDataCover.id,
            appDataCover.mimeType || meta.coverMimeType || 'image/jpeg',
          );
        } catch (error) {
          if (error instanceof DriveAuthExpiredError) throw error;
          // Non-fatal cover download error.
        }
      }

      const { coverMimeType: _cm, coverSize: _cs, ...bookMeta } = meta;
      void _cm;
      void _cs;
      const downloadedRecord: BookRecord = {
        ...bookMeta,
        mimeType: expectedMime,
        fileSize: fileBlob.size || meta.fileSize,
        fileBlob,
        coverBlob,
        driveFileId: appDataBook.id,
        driveCoverFileId,
      };
      await db.books.put(downloadedRecord);
      localBooksById.set(downloadedRecord.id, downloadedRecord);
      merged.books[i] = {
        ...meta,
        driveFileId: appDataBook.id,
        driveCoverFileId,
        coverMimeType: coverBlob ? coverBlob.type || 'image/jpeg' : meta.coverMimeType ?? null,
        coverSize: coverBlob ? coverBlob.size : meta.coverSize ?? null,
      };
      downloadedBooks += 1;
    } catch (error) {
      if (error instanceof DriveAuthExpiredError) throw error;
      conflictNotices.push(
        `Could not download "${meta.title}": ${
          error instanceof Error ? error.message : 'network error.'
        }`,
      );
    }
  }

  // Persist deletions, tombstones, merged progress, and ALL merged highlights atomically.
  onStatusDetail?.('Applying synced quotes and progress…');
  await setRemoteBookTitles(remoteBookTitles);

  await db.transaction(
    'rw',
    [db.books, db.readingProgress, db.highlights, db.syncTombstones],
    async () => {
      if (highlightIdsToDeleteLocally.length > 0) {
        await db.highlights.bulkDelete(highlightIdsToDeleteLocally);
      }
      if (bookIdsToDeleteLocally.length > 0) {
        for (const bookId of bookIdsToDeleteLocally) {
          await db.readingProgress.where('bookId').equals(bookId).delete();
          await db.books.delete(bookId);
        }
      }

      if (merged.tombstones.length > 0) {
        await db.syncTombstones.bulkPut(merged.tombstones);
      }

      for (const prog of merged.readingProgress) {
        if (!localBooksById.has(prog.bookId)) continue;
        const existing = await db.readingProgress
          .where('bookId')
          .equals(prog.bookId)
          .first();
        if (existing) {
          await db.readingProgress.update(existing.id, {
            currentPage: prog.currentPage,
            totalPages: prog.totalPages,
            percentComplete: prog.percentComplete,
            scrollOffset: prog.scrollOffset,
            epubCfi: prog.epubCfi ?? null,
            currentChapter: prog.currentChapter ?? null,
            currentChapterIndex: prog.currentChapterIndex ?? null,
            lastReadAt: prog.lastReadAt,
            updatedAt: prog.updatedAt,
          });
        } else {
          await db.readingProgress.put(prog);
        }
      }

      if (merged.highlights.length > 0) {
        await db.highlights.bulkPut(merged.highlights);
      }
    },
  );

  // Apply merged preferences (without triggering another sync event)
  const { appThemeChanged } = await applySyncedPreferences(merged.preferences);

  // Write updated manifest into hidden appDataFolder (and delete any legacy visible manifest.json)
  onStatusDetail?.('Updating sync data…');
  await writeRemoteManifest(
    accessToken,
    folders,
    merged,
    manifestFileId,
    legacyVisibleManifestId,
  );

  const syncedAt = new Date().toISOString();
  await setLastSyncedAt(syncedAt);

  let driveStorageBytes = 0;
  try {
    driveStorageBytes = await computeDriveSyncStorageBytes(
      accessToken,
      folders,
      appDataIndex.allFiles,
    );
  } catch {
    // Non-fatal storage estimate error.
  }

  return {
    summary: {
      syncedAt,
      uploadedBooks,
      downloadedBooks,
      mergedHighlights: merged.highlights.length,
      mergedProgress: merged.readingProgress.length,
      appliedDeletions:
        bookIdsToDeleteLocally.length + highlightIdsToDeleteLocally.length,
      conflictNotices,
    },
    driveStorageBytes,
    updatedAppTheme: appThemeChanged,
  };
}
