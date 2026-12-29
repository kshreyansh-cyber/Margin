import Dexie, { type Table } from 'dexie';
import type {
  BookRecord,
  ExportHistoryRecord,
  HighlightColor,
  HighlightRecord,
  ReadingProgressRecord,
  SyncMetaRecord,
  SyncTombstoneRecord,
  UserPreferenceRecord,
} from '../types';

export const DATABASE_NAME = 'margin-local-db';
export const DATABASE_VERSION = 5;

const LEGACY_COLOR_MAP: Record<string, HighlightColor> = {
  sage: 'green',
  amber: 'yellow',
  slate: 'blue',
  rose: 'pink',
  yellow: 'yellow',
  green: 'green',
  blue: 'blue',
  pink: 'pink',
};

export class MarginDatabase extends Dexie {
  books!: Table<BookRecord, string>;
  readingProgress!: Table<ReadingProgressRecord, string>;
  highlights!: Table<HighlightRecord, string>;
  preferences!: Table<UserPreferenceRecord, string>;
  exportHistory!: Table<ExportHistoryRecord, string>;
  syncTombstones!: Table<SyncTombstoneRecord, string>;
  syncMeta!: Table<SyncMetaRecord, string>;

  constructor() {
    super(DATABASE_NAME);

    // Phase 1 & 2 schema (preserved intact for clean migration)
    this.version(1).stores({
      books: 'id, title, author, importedAt, lastOpenedAt, fileHash, format',
      readingProgress: 'id, &bookId, updatedAt, lastReadAt',
      highlights: 'id, bookId, pageNumber, createdAt, updatedAt, color',
      preferences: 'key, updatedAt',
    });

    // Phase 3 migration: compound [bookId+pageNumber] index and chapter field.
    this.version(2)
      .stores({
        books: 'id, title, author, importedAt, lastOpenedAt, fileHash, format',
        readingProgress: 'id, &bookId, updatedAt, lastReadAt',
        highlights:
          'id, bookId, pageNumber, [bookId+pageNumber], chapter, createdAt, updatedAt, color',
        preferences: 'key, updatedAt',
      })
      .upgrade(async (tx) => {
        await tx
          .table('highlights')
          .toCollection()
          .modify((record: Record<string, unknown>) => {
            const legacyText =
              typeof record.quoteText === 'string' ? record.quoteText : '';
            if (typeof record.selectedText !== 'string') {
              record.selectedText = legacyText;
            }
            if (typeof record.chapter !== 'string' || !record.chapter.trim()) {
              record.chapter = 'Unassigned';
            }
            const rawColor = typeof record.color === 'string' ? record.color : '';
            record.color = LEGACY_COLOR_MAP[rawColor] ?? 'yellow';
            if (record.textAnchor === undefined) {
              record.textAnchor = null;
            }
            if (record.positionData === undefined) {
              record.positionData = null;
            }
          });
      });

    // Phase 4 migration: add metadata-only exportHistory table (no PDF blobs duplicated).
    this.version(3).stores({
      books: 'id, title, author, importedAt, lastOpenedAt, fileHash, format',
      readingProgress: 'id, &bookId, updatedAt, lastReadAt',
      highlights:
        'id, bookId, pageNumber, [bookId+pageNumber], chapter, createdAt, updatedAt, color',
      preferences: 'key, updatedAt',
      exportHistory: 'id, createdAt, exportType, bookId',
    });

    // Phase 6 migration: add epubCfi index on highlights and non-destructively tag existing PDF records.
    this.version(4)
      .stores({
        books: 'id, title, author, importedAt, lastOpenedAt, fileHash, format',
        readingProgress: 'id, &bookId, updatedAt, lastReadAt',
        highlights:
          'id, bookId, pageNumber, [bookId+pageNumber], epubCfi, chapter, createdAt, updatedAt, color',
        preferences: 'key, updatedAt',
        exportHistory: 'id, createdAt, exportType, bookId',
      })
      .upgrade(async (tx) => {
        await tx
          .table('highlights')
          .toCollection()
          .modify((record: Record<string, unknown>) => {
            if (!record.sourceFormat) {
              record.sourceFormat =
                typeof record.epubCfi === 'string' && record.epubCfi.length > 0
                  ? 'epub'
                  : 'pdf';
            }
            if (record.epubCfi === undefined) {
              record.epubCfi = null;
            }
          });
      });

    // Phase 7 migration: add syncTombstones and syncMeta tables without altering any existing user data.
    this.version(DATABASE_VERSION).stores({
      books: 'id, title, author, importedAt, lastOpenedAt, fileHash, format',
      readingProgress: 'id, &bookId, updatedAt, lastReadAt',
      highlights:
        'id, bookId, pageNumber, [bookId+pageNumber], epubCfi, chapter, createdAt, updatedAt, color',
      preferences: 'key, updatedAt',
      exportHistory: 'id, createdAt, exportType, bookId',
      syncTombstones: 'id, entityType, entityId, deletedAt',
      syncMeta: 'key, updatedAt',
    });
  }
}

export const db = new MarginDatabase();
