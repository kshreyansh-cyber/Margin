import { db } from './database';
import type {
  BookRecord,
  ImportBatchResult,
  ImportErrorDetail,
  ReadingProgressRecord,
  StorageUsageInfo,
} from '../types';
import {
  classifyEpubError,
  hasZipMagicBytes,
  validateAndExtractEpubMetadata,
} from '../utils/epubEngine';
import { deriveTitleFromFileName, pickCoverTint } from '../utils/format';
import {
  emitLocalDataChange,
  recordTombstoneInCurrentTransaction,
} from './syncMetaService';

const MAX_PDF_SIZE_BYTES = 250 * 1024 * 1024; // 250 MB practical browser storage guard for PDFs
const PDF_HEADER_SIGNATURE = '%PDF-';

function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `id-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
}

async function hasPdfHeader(file: File): Promise<boolean> {
  const headerSlice = file.slice(0, 1024);
  const buffer = await headerSlice.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const decoder = new TextDecoder('ascii');
  const text = decoder.decode(bytes);
  return text.includes(PDF_HEADER_SIGNATURE);
}

async function computeFileHashFromBuffer(buffer: ArrayBuffer): Promise<string | null> {
  try {
    if (typeof crypto === 'undefined' || !crypto.subtle) {
      return null;
    }
    const digest = await crypto.subtle.digest('SHA-256', buffer);
    return Array.from(new Uint8Array(digest))
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('');
  } catch {
    return null;
  }
}

async function computeFileHash(file: File): Promise<string | null> {
  try {
    const buffer = await file.arrayBuffer();
    return computeFileHashFromBuffer(buffer);
  } catch {
    return null;
  }
}

function isQuotaError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const name = (error as { name?: string }).name;
  return name === 'QuotaExceededError' || name === 'DatabaseClosedError';
}

export async function validatePdfFile(file: File): Promise<string | null> {
  const lowerName = file.name.toLowerCase();
  const isPdfExtension = lowerName.endsWith('.pdf');
  const isPdfMime = file.type === 'application/pdf';

  if (!isPdfExtension && !isPdfMime) {
    return 'Unsupported file type. Import a PDF (.pdf) or EPUB (.epub) file.';
  }

  if (file.size === 0) {
    return 'This file is empty and cannot be imported.';
  }

  if (file.size > MAX_PDF_SIZE_BYTES) {
    return 'This file exceeds the 250 MB local import limit.';
  }

  try {
    const validHeader = await hasPdfHeader(file);
    if (!validHeader) {
      return 'This file does not appear to be a valid PDF document.';
    }
  } catch {
    return 'Unable to read file contents. Please try another file.';
  }

  return null;
}

export async function validateEpubFile(file: File): Promise<string | null> {
  const lowerName = file.name.toLowerCase();
  const isEpubExtension = lowerName.endsWith('.epub');
  const isEpubMime = file.type === 'application/epub+zip';

  if (!isEpubExtension && !isEpubMime) {
    return 'Unsupported file type. Import a PDF (.pdf) or EPUB (.epub) file.';
  }

  if (file.size === 0) {
    return 'This EPUB file is empty and cannot be imported.';
  }

  try {
    const isZip = await hasZipMagicBytes(file);
    if (!isZip) {
      return 'This file does not appear to be a valid EPUB archive.';
    }
  } catch {
    return 'Unable to read file contents. Please try another file.';
  }

  return null;
}

export async function importPdfBook(file: File): Promise<BookRecord> {
  const validationError = await validatePdfFile(file);
  if (validationError) {
    throw new Error(validationError);
  }

  const fileHash = await computeFileHash(file);
  if (fileHash) {
    const duplicate = await db.books.where('fileHash').equals(fileHash).first();
    if (duplicate) {
      throw new Error(`Already in your library as "${duplicate.title}".`);
    }
  }

  const now = new Date().toISOString();
  const id = generateId();
  const title = deriveTitleFromFileName(file.name);
  const pdfBlob = new Blob([await file.arrayBuffer()], {
    type: 'application/pdf',
  });

  const book: BookRecord = {
    id,
    title,
    author: null,
    publisher: null,
    fileName: file.name,
    fileSize: pdfBlob.size,
    mimeType: 'application/pdf',
    format: 'pdf',
    pageCount: null,
    chapterCount: null,
    toc: null,
    coverBlob: null,
    fileBlob: pdfBlob,
    fileHash,
    coverTint: pickCoverTint(fileHash ?? `${file.name}-${file.size}`),
    importedAt: now,
    lastOpenedAt: null,
    updatedAt: now,
  };

  const progress: ReadingProgressRecord = {
    id: generateId(),
    bookId: id,
    currentPage: 1,
    totalPages: null,
    percentComplete: 0,
    scrollOffset: null,
    lastReadAt: null,
    updatedAt: now,
  };

  try {
    await db.transaction('rw', db.books, db.readingProgress, async () => {
      await db.books.add(book);
      await db.readingProgress.add(progress);
    });
  } catch (error) {
    if (isQuotaError(error)) {
      throw new Error(
        'Browser storage is full. Remove unused books from My Library and try again.',
      );
    }
    throw error;
  }

  emitLocalDataChange();
  return book;
}

export async function importEpubBook(file: File): Promise<BookRecord> {
  const validationError = await validateEpubFile(file);
  if (validationError) {
    throw new Error(validationError);
  }

  let arrayBuffer: ArrayBuffer;
  try {
    arrayBuffer = await file.arrayBuffer();
  } catch {
    throw new Error('Unable to read EPUB file contents from your device.');
  }

  const fileHash = await computeFileHashFromBuffer(arrayBuffer);
  if (fileHash) {
    const duplicate = await db.books.where('fileHash').equals(fileHash).first();
    if (duplicate) {
      throw new Error(`Already in your library as "${duplicate.title}".`);
    }
  }

  let extracted;
  try {
    extracted = await validateAndExtractEpubMetadata(arrayBuffer);
  } catch (error) {
    throw new Error(classifyEpubError(error));
  }

  const now = new Date().toISOString();
  const id = generateId();
  const fallbackTitle = deriveTitleFromFileName(file.name);
  const title = extracted.title || fallbackTitle;
  const epubBlob = new Blob([arrayBuffer], {
    type: 'application/epub+zip',
  });

  const book: BookRecord = {
    id,
    title,
    author: extracted.author,
    publisher: extracted.publisher,
    fileName: file.name,
    fileSize: epubBlob.size,
    mimeType: 'application/epub+zip',
    format: 'epub',
    pageCount: null, // Never invent page counts for reflowable EPUBs
    chapterCount: extracted.chapterCount,
    toc: extracted.toc,
    coverBlob: extracted.coverBlob,
    fileBlob: epubBlob,
    fileHash,
    coverTint: pickCoverTint(fileHash ?? `${file.name}-${file.size}`),
    importedAt: now,
    lastOpenedAt: null,
    updatedAt: now,
  };

  const progress: ReadingProgressRecord = {
    id: generateId(),
    bookId: id,
    currentPage: 1,
    totalPages: null,
    percentComplete: 0,
    scrollOffset: null,
    epubCfi: null,
    currentChapter: null,
    currentChapterIndex: 0,
    lastReadAt: null,
    updatedAt: now,
  };

  try {
    await db.transaction('rw', db.books, db.readingProgress, async () => {
      await db.books.add(book);
      await db.readingProgress.add(progress);
    });
  } catch (error) {
    if (isQuotaError(error)) {
      throw new Error(
        'Browser storage is full. Remove unused books from My Library and try again.',
      );
    }
    throw error;
  }

  emitLocalDataChange();
  return book;
}

export async function importBookFiles(
  files: FileList | File[],
): Promise<ImportBatchResult> {
  const fileArray = Array.from(files);
  const imported: BookRecord[] = [];
  const errors: ImportErrorDetail[] = [];

  for (const file of fileArray) {
    const lowerName = file.name.toLowerCase();
    const isEpub =
      lowerName.endsWith('.epub') || file.type === 'application/epub+zip';
    const isPdf =
      lowerName.endsWith('.pdf') || file.type === 'application/pdf';

    try {
      if (isEpub) {
        const record = await importEpubBook(file);
        imported.push(record);
      } else if (isPdf) {
        const record = await importPdfBook(file);
        imported.push(record);
      } else {
        throw new Error(
          'Unsupported file type. Only PDF (.pdf) and EPUB (.epub) files are supported.',
        );
      }
    } catch (error) {
      const reason =
        error instanceof Error
          ? error.message
          : 'An unexpected error occurred while importing this file.';
      errors.push({ fileName: file.name, reason });
    }
  }

  return { imported, errors };
}

/** Kept for backwards compatibility with existing imports */
export const importPdfFiles = importBookFiles;

export async function markBookOpened(bookId: string): Promise<void> {
  const now = new Date().toISOString();
  await db.transaction('rw', db.books, db.readingProgress, async () => {
    const existingBook = await db.books.get(bookId);
    if (!existingBook) return;

    await db.books.update(bookId, {
      lastOpenedAt: now,
      updatedAt: now,
    });

    const existingProgress = await db.readingProgress
      .where('bookId')
      .equals(bookId)
      .first();

    // Only create a baseline record if none exists yet, with lastReadAt: null so
    // opening an unread book on another device never outranks real reading progress.
    if (!existingProgress) {
      await db.readingProgress.add({
        id: generateId(),
        bookId,
        currentPage: 1,
        totalPages: existingBook.format === 'pdf' ? existingBook.pageCount : null,
        percentComplete: 0,
        scrollOffset: null,
        epubCfi: null,
        currentChapter: null,
        currentChapterIndex: null,
        lastReadAt: null,
        updatedAt: existingBook.importedAt || now,
      });
    }
  });
}

export async function syncPdfPageCountMeta(
  bookId: string,
  totalPages: number,
): Promise<void> {
  const safeTotal =
    Number.isFinite(totalPages) && totalPages > 0 ? Math.round(totalPages) : 0;
  if (safeTotal <= 0) return;

  await db.transaction('rw', db.books, db.readingProgress, async () => {
    const existingBook = await db.books.get(bookId);
    if (!existingBook) return;

    if (existingBook.pageCount !== safeTotal) {
      await db.books.update(bookId, { pageCount: safeTotal });
    }

    const existingProgress = await db.readingProgress
      .where('bookId')
      .equals(bookId)
      .first();

    if (existingProgress && existingProgress.totalPages !== safeTotal) {
      const safePage = clampPageNumber(existingProgress.currentPage, safeTotal);
      const percentComplete = calculatePercentComplete(safePage, safeTotal);
      await db.readingProgress.update(existingProgress.id, {
        currentPage: safePage,
        totalPages: safeTotal,
        percentComplete,
      });
    }
  });
}

export async function removeBook(bookId: string): Promise<void> {
  const deletedAt = new Date().toISOString();
  await db.transaction(
    'rw',
    [db.books, db.readingProgress, db.highlights, db.syncTombstones, db.syncMeta],
    async () => {
      const bookHighlights = await db.highlights
        .where('bookId')
        .equals(bookId)
        .toArray();
      for (const hl of bookHighlights) {
        await recordTombstoneInCurrentTransaction('highlight', hl.id, deletedAt);
      }
      await recordTombstoneInCurrentTransaction('book', bookId, deletedAt);
      await db.highlights.where('bookId').equals(bookId).delete();
      await db.readingProgress.where('bookId').equals(bookId).delete();
      await db.books.delete(bookId);
    },
  );
  emitLocalDataChange();
}

export async function clearAllLibraryData(): Promise<void> {
  await db.transaction(
    'rw',
    db.books,
    db.readingProgress,
    db.highlights,
    async () => {
      await db.highlights.clear();
      await db.readingProgress.clear();
      await db.books.clear();
    },
  );
}

export async function getStorageUsageInfo(
  booksTotalBytes: number,
): Promise<StorageUsageInfo> {
  if (
    typeof navigator !== 'undefined' &&
    navigator.storage &&
    typeof navigator.storage.estimate === 'function'
  ) {
    try {
      const estimate = await navigator.storage.estimate();
      return {
        usageBytes: typeof estimate.usage === 'number' ? estimate.usage : null,
        quotaBytes: typeof estimate.quota === 'number' ? estimate.quota : null,
        booksTotalBytes,
        supported: true,
      };
    } catch {
      return {
        usageBytes: null,
        quotaBytes: null,
        booksTotalBytes,
        supported: false,
      };
    }
  }

  return {
    usageBytes: null,
    quotaBytes: null,
    booksTotalBytes,
    supported: false,
  };
}

export function clampPageNumber(page: number, totalPages: number): number {
  if (!Number.isFinite(totalPages) || totalPages <= 0) {
    return 1;
  }
  if (!Number.isFinite(page)) {
    return 1;
  }
  return Math.min(Math.max(Math.round(page), 1), totalPages);
}

export function calculatePercentComplete(
  currentPage: number,
  totalPages: number,
): number {
  if (!Number.isFinite(totalPages) || totalPages <= 0) return 0;
  const clamped = clampPageNumber(currentPage, totalPages);
  return Math.min(100, Math.max(0, Math.round((clamped / totalPages) * 100)));
}

export async function getBookWithBlob(
  bookId: string,
): Promise<BookRecord | undefined> {
  return db.books.get(bookId);
}

export async function getReadingProgress(
  bookId: string,
): Promise<ReadingProgressRecord | undefined> {
  return db.readingProgress.where('bookId').equals(bookId).first();
}

export interface SaveReadingProgressInput {
  bookId: string;
  currentPage: number;
  totalPages: number;
  scrollOffset?: number | null;
}

export async function saveReadingProgress({
  bookId,
  currentPage,
  totalPages,
  scrollOffset,
}: SaveReadingProgressInput): Promise<void> {
  const safeTotal =
    Number.isFinite(totalPages) && totalPages > 0 ? Math.round(totalPages) : 0;
  const safePage = safeTotal > 0 ? clampPageNumber(currentPage, safeTotal) : 1;
  const percentComplete =
    safeTotal > 0 ? calculatePercentComplete(safePage, safeTotal) : 0;
  const safeScroll =
    typeof scrollOffset === 'number' &&
    Number.isFinite(scrollOffset) &&
    scrollOffset >= 0
      ? Math.round(scrollOffset)
      : undefined;
  const now = new Date().toISOString();

  await db.transaction('rw', db.books, db.readingProgress, async () => {
    const existingBook = await db.books.get(bookId);
    if (!existingBook) return;

    if (safeTotal > 0 && existingBook.pageCount !== safeTotal) {
      await db.books.update(bookId, {
        pageCount: safeTotal,
        updatedAt: now,
      });
    }

    const existingProgress = await db.readingProgress
      .where('bookId')
      .equals(bookId)
      .first();

    if (existingProgress) {
      await db.readingProgress.update(existingProgress.id, {
        currentPage: safePage,
        totalPages: safeTotal > 0 ? safeTotal : existingProgress.totalPages,
        percentComplete,
        ...(safeScroll !== undefined ? { scrollOffset: safeScroll } : {}),
        lastReadAt: now,
        updatedAt: now,
      });
    } else {
      await db.readingProgress.add({
        id: generateId(),
        bookId,
        currentPage: safePage,
        totalPages: safeTotal > 0 ? safeTotal : null,
        percentComplete,
        scrollOffset: safeScroll ?? 0,
        lastReadAt: now,
        updatedAt: now,
      });
    }
  });
  emitLocalDataChange();
}

export interface SaveEpubProgressInput {
  bookId: string;
  epubCfi: string;
  percentComplete: number;
  currentChapter?: string | null;
  currentChapterIndex?: number | null;
}

export async function saveEpubReadingProgress({
  bookId,
  epubCfi,
  percentComplete,
  currentChapter,
  currentChapterIndex,
}: SaveEpubProgressInput): Promise<void> {
  const safePercent = Number.isFinite(percentComplete)
    ? Math.min(100, Math.max(0, Math.round(percentComplete)))
    : 0;
  const now = new Date().toISOString();

  await db.transaction('rw', db.books, db.readingProgress, async () => {
    const existingBook = await db.books.get(bookId);
    if (!existingBook) return;

    const existingProgress = await db.readingProgress
      .where('bookId')
      .equals(bookId)
      .first();

    if (existingProgress) {
      await db.readingProgress.update(existingProgress.id, {
        epubCfi,
        percentComplete: safePercent,
        currentChapter: currentChapter ?? null,
        currentChapterIndex:
          typeof currentChapterIndex === 'number' &&
          Number.isFinite(currentChapterIndex)
            ? currentChapterIndex
            : existingProgress.currentChapterIndex ?? null,
        lastReadAt: now,
        updatedAt: now,
      });
    } else {
      await db.readingProgress.add({
        id: generateId(),
        bookId,
        currentPage: 1,
        totalPages: null,
        percentComplete: safePercent,
        scrollOffset: null,
        epubCfi,
        currentChapter: currentChapter ?? null,
        currentChapterIndex:
          typeof currentChapterIndex === 'number' &&
          Number.isFinite(currentChapterIndex)
            ? currentChapterIndex
            : null,
        lastReadAt: now,
        updatedAt: now,
      });
    }
  });
  emitLocalDataChange();
}
