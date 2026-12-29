import { db } from './database';
import type {
  HighlightColor,
  HighlightPositionData,
  HighlightRecord,
  HighlightTextAnchor,
} from '../types';
import { formatEpubLocationLabel } from '../utils/epubEngine';
import {
  computeRectOverlapRatio,
  normalizeSearchText,
  normalizeSelectedText,
} from '../utils/highlightAnchors';
import {
  emitLocalDataChange,
  recordTombstoneInCurrentTransaction,
} from './syncMetaService';

function generateHighlightId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `hl-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
}

export interface CreateHighlightInput {
  bookId: string;
  selectedText: string;
  pageNumber: number;
  color: HighlightColor;
  chapter?: string;
  chapterOrder?: number | null;
  textAnchor: HighlightTextAnchor | null;
  positionData: HighlightPositionData | null;
  note?: string | null;
}

export interface CreateEpubHighlightInput {
  bookId: string;
  selectedText: string;
  epubCfi: string;
  spineIndex: number | null;
  color: HighlightColor;
  chapter?: string;
  chapterOrder?: number | null;
  note?: string | null;
}

export async function getHighlightsForBookPage(
  bookId: string,
  pageNumber: number,
): Promise<HighlightRecord[]> {
  return db.highlights
    .where('[bookId+pageNumber]')
    .equals([bookId, pageNumber])
    .toArray();
}

export async function getHighlightsForBook(
  bookId: string,
): Promise<HighlightRecord[]> {
  return db.highlights.where('bookId').equals(bookId).toArray();
}

export function isDuplicateHighlight(
  candidateText: string,
  candidateRects: HighlightPositionData | null,
  existingHighlights: HighlightRecord[],
): boolean {
  const normalizedCandidate = normalizeSearchText(candidateText);
  if (!normalizedCandidate) return true;

  for (const existing of existingHighlights) {
    const existingText = normalizeSearchText(
      existing.selectedText || existing.quoteText || '',
    );
    if (existingText !== normalizedCandidate) continue;

    if (candidateRects?.rects.length && existing.positionData?.rects.length) {
      const overlap = computeRectOverlapRatio(
        candidateRects.rects,
        existing.positionData.rects,
      );
      if (overlap >= 0.45) {
        return true;
      }
      // Same text at a completely different position on the same page is allowed.
      continue;
    }

    // Without coordinates, treat identical text on the same page as duplicate.
    return true;
  }

  return false;
}

function handleHighlightWriteError(error: unknown): never {
  if (
    error &&
    typeof error === 'object' &&
    (error as { name?: string }).name === 'QuotaExceededError'
  ) {
    throw new Error(
      'Browser storage is full. Remove unused books or highlights to save more.',
    );
  }
  throw error;
}

export async function saveHighlight(
  input: CreateHighlightInput,
): Promise<HighlightRecord> {
  const cleanedText = normalizeSelectedText(input.selectedText);
  if (!cleanedText) {
    throw new Error('Cannot save an empty highlight.');
  }

  const bookExists = await db.books.get(input.bookId);
  if (!bookExists) {
    throw new Error('This book is no longer in your library.');
  }

  const existingOnPage = await getHighlightsForBookPage(
    input.bookId,
    input.pageNumber,
  );

  if (isDuplicateHighlight(cleanedText, input.positionData, existingOnPage)) {
    throw new Error('This passage is already highlighted on this page.');
  }

  const now = new Date().toISOString();
  const record: HighlightRecord = {
    id: generateHighlightId(),
    bookId: input.bookId,
    sourceFormat: 'pdf',
    selectedText: cleanedText,
    note: input.note ?? null,
    pageNumber: input.pageNumber,
    chapter: input.chapter?.trim() || 'Unassigned',
    chapterOrder: input.chapterOrder ?? null,
    epubCfi: null,
    spineIndex: null,
    locationLabel: null,
    color: input.color,
    textAnchor: input.textAnchor,
    positionData: input.positionData,
    createdAt: now,
    updatedAt: now,
  };

  try {
    await db.highlights.add(record);
  } catch (error) {
    handleHighlightWriteError(error);
  }

  emitLocalDataChange();
  return record;
}

export async function saveEpubHighlight(
  input: CreateEpubHighlightInput,
): Promise<HighlightRecord> {
  const cleanedText = normalizeSelectedText(input.selectedText);
  if (!cleanedText) {
    throw new Error('Cannot save an empty highlight.');
  }

  const cfi = input.epubCfi.trim();
  if (!cfi) {
    throw new Error('Could not determine the location of this selection.');
  }

  const bookExists = await db.books.get(input.bookId);
  if (!bookExists) {
    throw new Error('This book is no longer in your library.');
  }

  const existingInBook = await getHighlightsForBook(input.bookId);
  const normalizedCandidate = normalizeSearchText(cleanedText);
  const isDuplicate = existingInBook.some((existing) => {
    if (existing.epubCfi && existing.epubCfi.trim() === cfi) {
      return true;
    }
    const existingText = normalizeSearchText(
      existing.selectedText || existing.quoteText || '',
    );
    return (
      existing.spineIndex === input.spineIndex &&
      existingText === normalizedCandidate
    );
  });

  if (isDuplicate) {
    throw new Error('This passage is already highlighted at this location.');
  }

  const chapter = input.chapter?.trim() || 'Unassigned';
  const now = new Date().toISOString();
  const record: HighlightRecord = {
    id: generateHighlightId(),
    bookId: input.bookId,
    sourceFormat: 'epub',
    selectedText: cleanedText,
    note: input.note ?? null,
    pageNumber: 0, // Non-paginated sentinel: EPUB never invents page numbers.
    chapter,
    chapterOrder: input.chapterOrder ?? null,
    epubCfi: cfi,
    spineIndex:
      typeof input.spineIndex === 'number' && Number.isFinite(input.spineIndex)
        ? input.spineIndex
        : null,
    locationLabel: formatEpubLocationLabel(chapter, input.spineIndex),
    color: input.color,
    textAnchor: null,
    positionData: null,
    createdAt: now,
    updatedAt: now,
  };

  try {
    await db.highlights.add(record);
  } catch (error) {
    handleHighlightWriteError(error);
  }

  emitLocalDataChange();
  return record;
}

export async function updateHighlightColor(
  highlightId: string,
  color: HighlightColor,
): Promise<void> {
  const updated = await db.highlights.update(highlightId, {
    color,
    updatedAt: new Date().toISOString(),
  });
  if (updated === 0) {
    throw new Error('This highlight could not be found.');
  }
  emitLocalDataChange();
}

export async function deleteHighlight(highlightId: string): Promise<void> {
  const deletedAt = new Date().toISOString();
  await db.transaction(
    'rw',
    [db.highlights, db.syncTombstones, db.syncMeta],
    async () => {
      await recordTombstoneInCurrentTransaction(
        'highlight',
        highlightId,
        deletedAt,
      );
      await db.highlights.delete(highlightId);
    },
  );
  emitLocalDataChange();
}
