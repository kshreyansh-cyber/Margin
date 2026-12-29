import type { BookRecord, SyncManifest } from '../types';
import {
  clearCachedDriveFolderIds,
  getCachedDriveFolderIds,
  setCachedDriveFolderIds,
  type CachedDriveFolderIds,
} from '../db/syncMetaService';
import { clearCachedAccessToken } from './googleAuthService';

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER_MIME = 'application/vnd.google-apps.folder';

export const MARGIN_DRIVE_FOLDER_NAME = 'MARGIN';
export const BOOKS_FOLDER_NAME = 'books';
export const COVERS_FOLDER_NAME = 'covers';
export const EXPORTS_FOLDER_NAME = 'exports';
export const MANIFEST_FILE_NAME = 'manifest.json';

export class DriveAuthExpiredError extends Error {
  constructor(
    message = 'Your Google Drive session has expired. Reconnect Google Drive to resume syncing.',
  ) {
    super(message);
    this.name = 'DriveAuthExpiredError';
  }
}

export class DriveApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'DriveApiError';
    this.status = status;
  }
}

export interface DriveFileMeta {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  appProperties?: Record<string, string>;
}

function escapeDriveQueryValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

async function driveFetch(
  url: string,
  token: string,
  init: RequestInit = {},
): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);

  let response: Response;
  try {
    response = await fetch(url, { ...init, headers });
  } catch {
    throw new Error(
      'Unable to reach Google Drive. Check your connection and try again.',
    );
  }

  if (response.status === 401) {
    clearCachedAccessToken();
    throw new DriveAuthExpiredError();
  }

  if (!response.ok) {
    let detail = `Google Drive request failed (HTTP ${response.status}).`;
    try {
      const payload = (await response.json()) as {
        error?: { message?: string };
      };
      if (payload.error?.message) {
        detail = `Google Drive error: ${payload.error.message}`;
      }
    } catch {
      // Keep default HTTP message.
    }
    throw new DriveApiError(detail, response.status);
  }

  return response;
}

async function searchDriveFiles(
  token: string,
  query: string,
  pageSize = 20,
  spaces: 'drive' | 'appDataFolder' = 'drive',
): Promise<DriveFileMeta[]> {
  const params = new URLSearchParams({
    q: query,
    pageSize: String(pageSize),
    spaces,
    fields: 'files(id,name,mimeType,size,modifiedTime,appProperties)',
    orderBy: 'modifiedTime desc',
  });
  const response = await driveFetch(`${DRIVE_API_BASE}/files?${params}`, token);
  const data = (await response.json()) as { files?: DriveFileMeta[] };
  return data.files ?? [];
}

async function verifyFolderExists(
  token: string,
  folderId: string,
): Promise<boolean> {
  try {
    const params = new URLSearchParams({ fields: 'id,trashed,mimeType' });
    const response = await driveFetch(
      `${DRIVE_API_BASE}/files/${encodeURIComponent(folderId)}?${params}`,
      token,
    );
    const data = (await response.json()) as {
      id?: string;
      trashed?: boolean;
      mimeType?: string;
    };
    return Boolean(data.id && !data.trashed && data.mimeType === FOLDER_MIME);
  } catch (error) {
    if (error instanceof DriveAuthExpiredError) throw error;
    if (error instanceof DriveApiError && error.status === 404) return false;
    return false;
  }
}

async function createDriveFolder(
  token: string,
  name: string,
  role: 'root' | 'books' | 'covers' | 'exports',
  parentId?: string,
): Promise<string> {
  const metadata: Record<string, unknown> = {
    name,
    mimeType: FOLDER_MIME,
    appProperties: { marginRole: role },
  };
  if (parentId) {
    metadata.parents = [parentId];
  }

  const response = await driveFetch(`${DRIVE_API_BASE}/files`, token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(metadata),
  });
  const created = (await response.json()) as { id: string };
  return created.id;
}

async function findOrCreateFolder(
  token: string,
  name: string,
  role: 'root' | 'books' | 'covers' | 'exports',
  parentId?: string,
): Promise<string> {
  const clauses = [
    `mimeType = '${FOLDER_MIME}'`,
    'trashed = false',
    `appProperties has { key='marginRole' and value='${escapeDriveQueryValue(role)}' }`,
  ];
  if (parentId) {
    clauses.push(`'${escapeDriveQueryValue(parentId)}' in parents`);
  }

  const matches = await searchDriveFiles(token, clauses.join(' and '), 5);
  if (matches.length > 0) {
    return matches[0].id;
  }

  // Fallback search by exact name inside parent (if user previously created folder cleanly).
  const byNameClauses = [
    `mimeType = '${FOLDER_MIME}'`,
    'trashed = false',
    `name = '${escapeDriveQueryValue(name)}'`,
  ];
  if (parentId) {
    byNameClauses.push(`'${escapeDriveQueryValue(parentId)}' in parents`);
  }
  const nameMatches = await searchDriveFiles(
    token,
    byNameClauses.join(' and '),
    5,
  );
  if (nameMatches.length > 0) {
    return nameMatches[0].id;
  }

  return createDriveFolder(token, name, role, parentId);
}

/**
 * Resolves the user-visible `MARGIN/` Drive root folder idempotently.
 * Book binaries (PDF/EPUB) are intentionally kept local in the app and never
 * uploaded to Google Drive.
 */
export async function ensureMarginDriveFolders(
  token: string,
): Promise<CachedDriveFolderIds> {
  const cached = await getCachedDriveFolderIds();
  if (cached && (await verifyFolderExists(token, cached.rootId))) {
    return cached;
  }
  if (cached) {
    await clearCachedDriveFolderIds();
  }

  const rootId = await findOrCreateFolder(
    token,
    MARGIN_DRIVE_FOLDER_NAME,
    'root',
  );

  const ids: CachedDriveFolderIds = {
    rootId,
    exportsId: null,
    manifestId: null,
  };
  await setCachedDriveFolderIds(ids);
  return ids;
}

/**
 * Ensures the `MARGIN/exports/` subfolder exists idempotently.
 */
export async function ensureExportsDriveFolder(
  token: string,
): Promise<{ folders: CachedDriveFolderIds; exportsId: string }> {
  const folders = await ensureMarginDriveFolders(token);
  if (folders.exportsId && (await verifyFolderExists(token, folders.exportsId))) {
    return { folders, exportsId: folders.exportsId };
  }
  const exportsId = await findOrCreateFolder(
    token,
    EXPORTS_FOLDER_NAME,
    'exports',
    folders.rootId,
  );
  const updated: CachedDriveFolderIds = { ...folders, exportsId };
  await setCachedDriveFolderIds(updated);
  return { folders: updated, exportsId };
}

function buildMultipartBody(
  metadata: Record<string, unknown>,
  blob: Blob,
  contentType: string,
): { body: Blob; boundary: string } {
  const boundary = `margin_boundary_${Date.now()}_${Math.random()
    .toString(36)
    .slice(2, 10)}`;
  const metaPart =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: ${contentType}\r\n\r\n`;
  const closing = `\r\n--${boundary}--`;
  return {
    body: new Blob([metaPart, blob, closing], {
      type: `multipart/related; boundary=${boundary}`,
    }),
    boundary,
  };
}

export async function findAppDataManifestFileId(
  token: string,
  folders: CachedDriveFolderIds,
): Promise<string | null> {
  if (folders.appDataManifestId) {
    try {
      const params = new URLSearchParams({ fields: 'id,trashed' });
      const response = await driveFetch(
        `${DRIVE_API_BASE}/files/${encodeURIComponent(folders.appDataManifestId)}?${params}`,
        token,
      );
      const data = (await response.json()) as { id?: string; trashed?: boolean };
      if (data.id && !data.trashed) {
        return data.id;
      }
    } catch (error) {
      if (error instanceof DriveAuthExpiredError) throw error;
    }
  }

  const matches = await searchDriveFiles(
    token,
    `'appDataFolder' in parents and trashed = false and name = '${MANIFEST_FILE_NAME}'`,
    5,
    'appDataFolder',
  );
  if (matches.length > 0) {
    const appDataManifestId = matches[0].id;
    await setCachedDriveFolderIds({ ...folders, appDataManifestId });
    return appDataManifestId;
  }
  return null;
}

export async function findLegacyVisibleManifestFileId(
  token: string,
  folders: CachedDriveFolderIds,
): Promise<string | null> {
  if (folders.manifestId) {
    try {
      const params = new URLSearchParams({ fields: 'id,trashed' });
      const response = await driveFetch(
        `${DRIVE_API_BASE}/files/${encodeURIComponent(folders.manifestId)}?${params}`,
        token,
      );
      const data = (await response.json()) as { id?: string; trashed?: boolean };
      if (data.id && !data.trashed) {
        return data.id;
      }
    } catch (error) {
      if (error instanceof DriveAuthExpiredError) throw error;
    }
  }

  const matches = await searchDriveFiles(
    token,
    `'${escapeDriveQueryValue(folders.rootId)}' in parents and trashed = false and name = '${MANIFEST_FILE_NAME}'`,
    5,
    'drive',
  );
  return matches.length > 0 ? matches[0].id : null;
}

/** Kept as alias for any callers checking appData manifest */
export const findManifestFileId = findAppDataManifestFileId;

async function parseManifestFile(
  token: string,
  fileId: string,
): Promise<SyncManifest | null> {
  const response = await driveFetch(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?alt=media`,
    token,
  );
  const text = await response.text();
  if (!text.trim()) {
    return null;
  }

  try {
    const parsed = JSON.parse(text) as SyncManifest;
    if (parsed && typeof parsed === 'object' && Array.isArray(parsed.books)) {
      return parsed;
    }
  } catch {
    throw new Error(
      'The remote sync manifest in Google Drive appears corrupted and could not be parsed.',
    );
  }
  return null;
}

/**
 * Reads sync manifest from Google Drive's hidden `appDataFolder`.
 * If not migrated yet, reads the legacy visible `MARGIN/manifest.json` so zero data
 * is lost, and returns `legacyVisibleManifestId` so it can be deleted once safely
 * copied into `appDataFolder`.
 */
export async function readRemoteManifest(
  token: string,
  folders: CachedDriveFolderIds,
): Promise<{
  manifest: SyncManifest | null;
  manifestFileId: string | null;
  legacyVisibleManifestId: string | null;
}> {
  const [appDataManifestId, legacyVisibleManifestId] = await Promise.all([
    findAppDataManifestFileId(token, folders),
    findLegacyVisibleManifestFileId(token, folders),
  ]);

  if (appDataManifestId) {
    const manifest = await parseManifestFile(token, appDataManifestId);
    return {
      manifest,
      manifestFileId: appDataManifestId,
      legacyVisibleManifestId,
    };
  }

  if (legacyVisibleManifestId) {
    const manifest = await parseManifestFile(token, legacyVisibleManifestId);
    return {
      manifest,
      manifestFileId: null,
      legacyVisibleManifestId,
    };
  }

  return {
    manifest: null,
    manifestFileId: null,
    legacyVisibleManifestId: null,
  };
}

/**
 * Writes `manifest.json` strictly into Google Drive's hidden `appDataFolder`.
 * Once safely saved, removes any legacy visible `MARGIN/manifest.json` so the
 * user's Drive never shows that file.
 */
export async function writeRemoteManifest(
  token: string,
  folders: CachedDriveFolderIds,
  manifest: SyncManifest,
  existingAppDataManifestId: string | null,
  legacyVisibleManifestId?: string | null,
): Promise<string> {
  const jsonText = JSON.stringify(manifest);
  const jsonBlob = new Blob([jsonText], { type: 'application/json' });
  let savedId = existingAppDataManifestId;

  if (savedId) {
    await driveFetch(
      `${DRIVE_UPLOAD_BASE}/files/${encodeURIComponent(savedId)}?uploadType=media`,
      token,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json; charset=UTF-8' },
        body: jsonBlob,
      },
    );
  } else {
    const { body, boundary } = buildMultipartBody(
      {
        name: MANIFEST_FILE_NAME,
        mimeType: 'application/json',
        parents: ['appDataFolder'],
        appProperties: { marginRole: 'manifest' },
      },
      jsonBlob,
      'application/json',
    );

    const response = await driveFetch(
      `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id`,
      token,
      {
        method: 'POST',
        headers: {
          'Content-Type': `multipart/related; boundary=${boundary}`,
        },
        body,
      },
    );
    const created = (await response.json()) as { id: string };
    savedId = created.id;
  }

  await setCachedDriveFolderIds({
    ...folders,
    appDataManifestId: savedId,
    manifestId: null,
  });

  // Remove old visible MARGIN/manifest.json only AFTER appDataFolder copy is written cleanly.
  if (legacyVisibleManifestId) {
    try {
      await deleteDriveFile(token, legacyVisibleManifestId);
    } catch (error) {
      if (error instanceof DriveAuthExpiredError) throw error;
      // Ignore 404/already-deleted legacy file.
    }
  }

  return savedId;
}

async function verifyFileExists(token: string, fileId: string): Promise<boolean> {
  try {
    const params = new URLSearchParams({ fields: 'id,trashed' });
    const response = await driveFetch(
      `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?${params}`,
      token,
    );
    const data = (await response.json()) as { id?: string; trashed?: boolean };
    return Boolean(data.id && !data.trashed);
  } catch (error) {
    if (error instanceof DriveAuthExpiredError) throw error;
    return false;
  }
}

function sanitizeDriveFileName(fileName: string): string {
  const cleaned = fileName.replace(/[/\\:*?"<>|]/g, '_').trim();
  return cleaned || 'book-file';
}

const RESUMABLE_THRESHOLD_BYTES = 15 * 1024 * 1024;

export interface AppDataAssetIndex {
  booksById: Map<string, DriveFileMeta>;
  booksByHash: Map<string, DriveFileMeta>;
  coversByBookId: Map<string, DriveFileMeta>;
  allFiles: DriveFileMeta[];
}

/**
 * Lists all files currently stored in Google Drive's hidden `appDataFolder` in a
 * single paginated pass so sync can deduplicate books/covers with zero N+1 lookups.
 */
export async function listAppDataFiles(token: string): Promise<DriveFileMeta[]> {
  const allFiles: DriveFileMeta[] = [];
  let pageToken: string | undefined;

  do {
    const params = new URLSearchParams({
      spaces: 'appDataFolder',
      q: `'appDataFolder' in parents and trashed = false`,
      pageSize: '100',
      fields: 'nextPageToken,files(id,name,mimeType,size,modifiedTime,appProperties)',
    });
    if (pageToken) {
      params.set('pageToken', pageToken);
    }
    const response = await driveFetch(`${DRIVE_API_BASE}/files?${params}`, token);
    const data = (await response.json()) as {
      files?: DriveFileMeta[];
      nextPageToken?: string;
    };
    if (data.files) {
      allFiles.push(...data.files);
    }
    pageToken = data.nextPageToken;
  } while (pageToken);

  return allFiles;
}

export function buildAppDataAssetIndex(files: DriveFileMeta[]): AppDataAssetIndex {
  const booksById = new Map<string, DriveFileMeta>();
  const booksByHash = new Map<string, DriveFileMeta>();
  const coversByBookId = new Map<string, DriveFileMeta>();

  for (const file of files) {
    const props = file.appProperties;
    if (!props) continue;

    if (props.marginKind === 'book') {
      if (props.marginBookId && !booksById.has(props.marginBookId)) {
        booksById.set(props.marginBookId, file);
      }
      if (props.marginFileHash && !booksByHash.has(props.marginFileHash)) {
        booksByHash.set(props.marginFileHash, file);
      }
    } else if (props.marginKind === 'cover' && props.marginCoverBookId) {
      if (!coversByBookId.has(props.marginCoverBookId)) {
        coversByBookId.set(props.marginCoverBookId, file);
      }
    }
  }

  return { booksById, booksByHash, coversByBookId, allFiles: files };
}

async function uploadBinaryToAppData(
  token: string,
  metadata: Record<string, unknown>,
  blob: Blob,
  contentType: string,
): Promise<{ id: string; size?: string }> {
  const payloadMeta = {
    ...metadata,
    parents: ['appDataFolder'],
  };

  if (blob.size <= RESUMABLE_THRESHOLD_BYTES) {
    const { body, boundary } = buildMultipartBody(payloadMeta, blob, contentType);
    const response = await driveFetch(
      `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id,size`,
      token,
      {
        method: 'POST',
        headers: {
          'Content-Type': `multipart/related; boundary=${boundary}`,
        },
        body,
      },
    );
    return (await response.json()) as { id: string; size?: string };
  }

  // Resumable upload for large PDFs / EPUBs (> 4 MB) for reliability on tablet & desktop.
  const initResponse = await driveFetch(
    `${DRIVE_UPLOAD_BASE}/files?uploadType=resumable&fields=id,size`,
    token,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': contentType,
        'X-Upload-Content-Length': String(blob.size),
      },
      body: JSON.stringify(payloadMeta),
    },
  );

  const uploadUrl = initResponse.headers.get('Location');
  if (!uploadUrl) {
    throw new Error('Google Drive did not return a resumable upload URL.');
  }

  const putResponse = await driveFetch(uploadUrl, token, {
    method: 'PUT',
    headers: {
      'Content-Type': contentType,
    },
    body: blob,
  });
  return (await putResponse.json()) as { id: string; size?: string };
}

/**
 * Ensures a book binary (PDF or EPUB) exists inside Google Drive's hidden
 * `appDataFolder` so it syncs seamlessly across devices without appearing in My Drive.
 */
export async function ensureBookUploadedToAppData(
  token: string,
  book: BookRecord,
  index: AppDataAssetIndex,
): Promise<{ driveFileId: string; uploaded: boolean }> {
  const existingById = index.booksById.get(book.id);
  if (existingById) {
    return { driveFileId: existingById.id, uploaded: false };
  }
  if (book.fileHash) {
    const existingByHash = index.booksByHash.get(book.fileHash);
    if (existingByHash) {
      index.booksById.set(book.id, existingByHash);
      return { driveFileId: existingByHash.id, uploaded: false };
    }
  }

  const mimeType =
    book.mimeType ||
    (book.format === 'epub' ? 'application/epub+zip' : 'application/pdf');
  const appProperties: Record<string, string> = {
    marginKind: 'book',
    marginBookId: book.id,
  };
  if (book.fileHash) {
    appProperties.marginFileHash = book.fileHash;
  }

  const created = await uploadBinaryToAppData(
    token,
    {
      name: sanitizeDriveFileName(book.fileName),
      mimeType,
      appProperties,
    },
    book.fileBlob,
    mimeType,
  );

  const createdMeta: DriveFileMeta = {
    id: created.id,
    name: sanitizeDriveFileName(book.fileName),
    mimeType,
    size: created.size ?? String(book.fileBlob.size),
    appProperties,
  };
  index.booksById.set(book.id, createdMeta);
  if (book.fileHash) {
    index.booksByHash.set(book.fileHash, createdMeta);
  }
  index.allFiles.push(createdMeta);

  return { driveFileId: created.id, uploaded: true };
}

/**
 * Ensures a book cover image exists inside Google Drive's hidden `appDataFolder`.
 */
export async function ensureCoverUploadedToAppData(
  token: string,
  bookId: string,
  fileHash: string | null,
  coverBlob: Blob,
  index: AppDataAssetIndex,
): Promise<{ driveCoverFileId: string; uploaded: boolean }> {
  const existing = index.coversByBookId.get(bookId);
  if (existing) {
    return { driveCoverFileId: existing.id, uploaded: false };
  }

  const mimeType = coverBlob.type || 'image/jpeg';
  const ext = mimeType.includes('png')
    ? 'png'
    : mimeType.includes('webp')
      ? 'webp'
      : 'jpg';
  const appProperties: Record<string, string> = {
    marginKind: 'cover',
    marginCoverBookId: bookId,
  };
  if (fileHash) {
    appProperties.marginFileHash = fileHash;
  }

  const created = await uploadBinaryToAppData(
    token,
    {
      name: `${sanitizeDriveFileName(bookId)}.${ext}`,
      mimeType,
      appProperties,
    },
    coverBlob,
    mimeType,
  );

  const createdMeta: DriveFileMeta = {
    id: created.id,
    name: `${sanitizeDriveFileName(bookId)}.${ext}`,
    mimeType,
    size: created.size ?? String(coverBlob.size),
    appProperties,
  };
  index.coversByBookId.set(bookId, createdMeta);
  index.allFiles.push(createdMeta);

  return { driveCoverFileId: created.id, uploaded: true };
}

/**
 * Deletes book and cover copies belonging to a tombstoned book strictly inside
 * hidden `appDataFolder` (never touches user-visible files in My Drive).
 */
export async function deleteAppDataFilesForBook(
  token: string,
  bookId: string,
  index: AppDataAssetIndex,
): Promise<void> {
  const idsToDelete = new Set<string>();
  const bookFile = index.booksById.get(bookId);
  if (bookFile) idsToDelete.add(bookFile.id);
  const coverFile = index.coversByBookId.get(bookId);
  if (coverFile) idsToDelete.add(coverFile.id);

  for (const fileId of idsToDelete) {
    try {
      await deleteDriveFile(token, fileId);
    } catch (error) {
      if (error instanceof DriveAuthExpiredError) throw error;
      // Ignore already-deleted files.
    }
  }
  index.booksById.delete(bookId);
  index.coversByBookId.delete(bookId);
}

/**
 * Legacy helper kept for compatibility. Prefer `ensureBookUploadedToAppData`.
 */
export async function ensureBookUploadedToDrive(
  token: string,
  booksFolderId: string,
  book: BookRecord,
): Promise<{ driveFileId: string; uploaded: boolean }> {
  if (book.driveFileId && (await verifyFileExists(token, book.driveFileId))) {
    return { driveFileId: book.driveFileId, uploaded: false };
  }

  // Dedupe check via content hash or book ID in Drive appProperties.
  if (book.fileHash) {
    const byHash = await searchDriveFiles(
      token,
      `'${escapeDriveQueryValue(booksFolderId)}' in parents and trashed = false and appProperties has { key='marginFileHash' and value='${escapeDriveQueryValue(book.fileHash)}' }`,
      3,
    );
    if (byHash.length > 0) {
      return { driveFileId: byHash[0].id, uploaded: false };
    }
  }

  const byBookId = await searchDriveFiles(
    token,
    `'${escapeDriveQueryValue(booksFolderId)}' in parents and trashed = false and appProperties has { key='marginBookId' and value='${escapeDriveQueryValue(book.id)}' }`,
    3,
  );
  if (byBookId.length > 0) {
    return { driveFileId: byBookId[0].id, uploaded: false };
  }

  const mimeType =
    book.mimeType ||
    (book.format === 'epub' ? 'application/epub+zip' : 'application/pdf');
  const appProperties: Record<string, string> = {
    marginKind: 'book',
    marginBookId: book.id,
  };
  if (book.fileHash) {
    appProperties.marginFileHash = book.fileHash;
  }

  const { body, boundary } = buildMultipartBody(
    {
      name: sanitizeDriveFileName(book.fileName),
      mimeType,
      parents: [booksFolderId],
      appProperties,
    },
    book.fileBlob,
    mimeType,
  );

  const response = await driveFetch(
    `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id`,
    token,
    {
      method: 'POST',
      headers: {
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    },
  );
  const created = (await response.json()) as { id: string };
  return { driveFileId: created.id, uploaded: true };
}

export async function ensureCoverUploadedToDrive(
  token: string,
  coversFolderId: string,
  bookId: string,
  fileHash: string | null,
  existingCoverFileId: string | null | undefined,
  coverBlob: Blob,
): Promise<{ driveCoverFileId: string; uploaded: boolean }> {
  if (
    existingCoverFileId &&
    (await verifyFileExists(token, existingCoverFileId))
  ) {
    return { driveCoverFileId: existingCoverFileId, uploaded: false };
  }

  const byBookId = await searchDriveFiles(
    token,
    `'${escapeDriveQueryValue(coversFolderId)}' in parents and trashed = false and appProperties has { key='marginCoverBookId' and value='${escapeDriveQueryValue(bookId)}' }`,
    3,
  );
  if (byBookId.length > 0) {
    return { driveCoverFileId: byBookId[0].id, uploaded: false };
  }

  const mimeType = coverBlob.type || 'image/jpeg';
  const ext = mimeType.includes('png')
    ? 'png'
    : mimeType.includes('webp')
      ? 'webp'
      : 'jpg';
  const appProperties: Record<string, string> = {
    marginKind: 'cover',
    marginCoverBookId: bookId,
  };
  if (fileHash) {
    appProperties.marginFileHash = fileHash;
  }

  const { body, boundary } = buildMultipartBody(
    {
      name: `${sanitizeDriveFileName(bookId)}.${ext}`,
      mimeType,
      parents: [coversFolderId],
      appProperties,
    },
    coverBlob,
    mimeType,
  );

  const response = await driveFetch(
    `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id`,
    token,
    {
      method: 'POST',
      headers: {
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    },
  );
  const created = (await response.json()) as { id: string };
  return { driveCoverFileId: created.id, uploaded: true };
}

export async function downloadDriveBinary(
  token: string,
  fileId: string,
  expectedMimeType: string,
): Promise<Blob> {
  const response = await driveFetch(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?alt=media`,
    token,
  );
  const buffer = await response.arrayBuffer();
  return new Blob([buffer], { type: expectedMimeType });
}

export async function listFolderFiles(
  token: string,
  folderId: string,
): Promise<DriveFileMeta[]> {
  const allFiles: DriveFileMeta[] = [];
  let pageToken: string | undefined;

  do {
    const params = new URLSearchParams({
      q: `'${escapeDriveQueryValue(folderId)}' in parents and trashed = false`,
      pageSize: '100',
      fields: 'nextPageToken,files(id,name,mimeType,size,modifiedTime,appProperties)',
    });
    if (pageToken) {
      params.set('pageToken', pageToken);
    }
    const response = await driveFetch(`${DRIVE_API_BASE}/files?${params}`, token);
    const data = (await response.json()) as {
      files?: DriveFileMeta[];
      nextPageToken?: string;
    };
    if (data.files) {
      allFiles.push(...data.files);
    }
    pageToken = data.nextPageToken;
  } while (pageToken);

  return allFiles;
}

export async function computeDriveSyncStorageBytes(
  token: string,
  folders: CachedDriveFolderIds,
  appDataFiles?: DriveFileMeta[],
): Promise<number> {
  const folderLists: Promise<DriveFileMeta[]>[] = [
    listFolderFiles(token, folders.rootId),
  ];
  if (folders.exportsId) {
    folderLists.push(listFolderFiles(token, folders.exportsId));
  }
  const results = await Promise.all(folderLists);
  const combined = [...results.flat(), ...(appDataFiles ?? [])];

  const seenIds = new Set<string>();
  let total = 0;
  for (const file of combined) {
    if (file.mimeType === FOLDER_MIME || seenIds.has(file.id)) continue;
    seenIds.add(file.id);
    const parsed = file.size ? Number.parseInt(file.size, 10) : 0;
    if (Number.isFinite(parsed) && parsed > 0) {
      total += parsed;
    }
  }
  return total;
}

export interface UploadExportedPdfResult {
  fileId: string;
  fileName: string;
  webViewLink: string | null;
  mimeType: string | null;
  sizeBytes: number | null;
  folders: CachedDriveFolderIds;
}

function ensurePdfExtension(fileName: string): string {
  const cleaned = sanitizeDriveFileName(fileName);
  return cleaned.toLowerCase().endsWith('.pdf') ? cleaned : `${cleaned}.pdf`;
}

/**
 * Builds the multipart/related payload sent to Google Drive's upload API
 * for an exported PDF file. Exported for automated verification.
 */
export function buildExportPdfMultipartPayload(
  fileName: string,
  bytes: Uint8Array,
  parentFolderId: string,
  appProperties: Record<string, string>,
): { body: Blob; boundary: string; safeName: string } {
  const safeName = ensurePdfExtension(fileName);
  const safeCopy = new Uint8Array(bytes.byteLength);
  safeCopy.set(bytes);
  const pdfBlob = new Blob([safeCopy], { type: 'application/pdf' });
  const { body, boundary } = buildMultipartBody(
    {
      name: safeName,
      mimeType: 'application/pdf',
      parents: [parentFolderId],
      appProperties,
    },
    pdfBlob,
    'application/pdf',
  );
  return { body, boundary, safeName };
}

/**
 * Uploads the exact exported quotes PDF bytes into the user's `MARGIN/exports/`
 * Google Drive folder and returns its real Drive metadata + view link.
 */
export async function uploadExportedPdfToDrive(
  token: string,
  fileName: string,
  bytes: Uint8Array,
  meta?: { exportType?: string; bookId?: string | null },
): Promise<UploadExportedPdfResult> {
  if (!bytes || bytes.byteLength < 5) {
    throw new Error('Generated PDF is empty and could not be uploaded.');
  }
  const headerAscii = String.fromCharCode(
    bytes[0],
    bytes[1],
    bytes[2],
    bytes[3],
    bytes[4],
  );
  if (headerAscii !== '%PDF-') {
    throw new Error('Generated file does not have a valid PDF header.');
  }

  const { folders, exportsId } = await ensureExportsDriveFolder(token);
  const appProperties: Record<string, string> = {
    marginKind: 'export',
  };
  if (meta?.exportType) {
    appProperties.marginExportType = meta.exportType;
  }
  if (meta?.bookId) {
    appProperties.marginBookId = meta.bookId;
  }

  const { body, boundary, safeName } = buildExportPdfMultipartPayload(
    fileName,
    bytes,
    exportsId,
    appProperties,
  );

  const response = await driveFetch(
    `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id,name,mimeType,size,webViewLink`,
    token,
    {
      method: 'POST',
      headers: {
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    },
  );
  const created = (await response.json()) as {
    id?: string;
    name?: string;
    mimeType?: string;
    size?: string;
    webViewLink?: string;
  };
  if (!created.id) {
    throw new Error('Google Drive did not return a file ID for the uploaded PDF.');
  }
  const parsedSize = created.size ? Number.parseInt(created.size, 10) : NaN;
  return {
    fileId: created.id,
    fileName: created.name ?? safeName,
    webViewLink:
      typeof created.webViewLink === 'string' && created.webViewLink.length > 0
        ? created.webViewLink
        : `https://drive.google.com/file/d/${encodeURIComponent(created.id)}/view`,
    mimeType: created.mimeType ?? 'application/pdf',
    sizeBytes: Number.isFinite(parsedSize) ? parsedSize : null,
    folders,
  };
}

/**
 * Deletes a single file from Google Drive.
 * Only invoke from an explicit user-confirmed action in the UI.
 */
export async function deleteDriveFile(
  token: string,
  fileId: string,
): Promise<void> {
  await driveFetch(`${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}`, token, {
    method: 'DELETE',
  });
}
