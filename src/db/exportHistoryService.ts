import { useLiveQuery } from 'dexie-react-hooks';
import { db } from './database';
import type { ExportHistoryRecord, ExportType } from '../types';

function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `exp-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export interface RecordExportInput {
  fileName: string;
  title: string;
  exportType: ExportType;
  bookId: string | null;
  quoteCount: number;
  pageCount: number;
  savedToDrive?: boolean;
  driveFileId?: string | null;
  driveWebViewLink?: string | null;
}

export async function recordExportHistory(
  input: RecordExportInput,
): Promise<ExportHistoryRecord> {
  const entry: ExportHistoryRecord = {
    id: generateId(),
    fileName: input.fileName,
    title: input.title,
    exportType: input.exportType,
    bookId: input.bookId,
    quoteCount: input.quoteCount,
    pageCount: input.pageCount,
    savedToDrive: Boolean(input.savedToDrive),
    driveFileId: input.driveFileId ?? null,
    driveWebViewLink: input.driveWebViewLink ?? null,
    createdAt: new Date().toISOString(),
  };

  await db.exportHistory.add(entry);
  return entry;
}

export async function clearExportHistory(): Promise<void> {
  await db.exportHistory.clear();
}

export function useExportHistory(limit = 10): ExportHistoryRecord[] {
  const records = useLiveQuery(async () => {
    return db.exportHistory.orderBy('createdAt').reverse().limit(limit).toArray();
  }, [limit]);

  return records ?? [];
}
