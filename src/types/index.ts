export type AppSection =
  | 'dashboard'
  | 'library'
  | 'reader'
  | 'quotes'
  | 'export'
  | 'settings';

export type ThemeMode = 'light' | 'dark';

export type EpubReadingTheme = 'light' | 'dark' | 'sepia';

export type EpubReadingWidth = 'narrow' | 'comfortable' | 'wide';

export type BookFormat = 'pdf' | 'epub';

export type CoverTint =
  | 'forest'
  | 'slate'
  | 'umber'
  | 'indigo'
  | 'graphite'
  | 'olive';

export type HighlightColor = 'yellow' | 'green' | 'blue' | 'pink';

export interface NormalizedRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface HighlightTextAnchor {
  exact: string;
  prefix: string;
  suffix: string;
  startOffset: number;
  endOffset: number;
}

export interface HighlightPositionData {
  rects: NormalizedRect[];
  pageWidth: number;
  pageHeight: number;
}

export interface OutlineChapterEntry {
  title: string;
  page: number;
  order?: number;
}

export interface TocItem {
  id: string;
  label: string;
  href: string;
  level: number;
  order: number;
}

export interface BookRecord {
  id: string;
  title: string;
  author: string | null;
  publisher?: string | null;
  fileName: string;
  fileSize: number;
  mimeType: string;
  format: BookFormat;
  pageCount: number | null;
  chapterCount?: number | null;
  toc?: TocItem[] | null;
  coverBlob?: Blob | null;
  fileBlob: Blob;
  fileHash: string | null;
  coverTint: CoverTint;
  driveFileId?: string | null;
  driveCoverFileId?: string | null;
  importedAt: string;
  lastOpenedAt: string | null;
  updatedAt: string;
}

export interface BookSummary extends Omit<BookRecord, 'fileBlob'> {
  progress: ReadingProgressRecord | null;
  highlightCount: number;
}

export interface ReadingProgressRecord {
  id: string;
  bookId: string;
  currentPage: number;
  totalPages: number | null;
  percentComplete: number;
  scrollOffset: number | null;
  /** Last saved EPUB CFI reading position (EPUB books only) */
  epubCfi?: string | null;
  /** Actual chapter label from EPUB navigation, when available */
  currentChapter?: string | null;
  /** 0-based spine index for EPUB progress context */
  currentChapterIndex?: number | null;
  lastReadAt: string | null;
  updatedAt: string;
}

export interface HighlightRecord {
  id: string;
  bookId: string;
  /** Format discriminator so PDF page coordinates and EPUB CFIs are never mixed */
  sourceFormat?: BookFormat;
  selectedText: string;
  /** Kept optional for seamless compatibility with migrated v1 records */
  quoteText?: string;
  note: string | null;
  /** PDF 1-based page number; 0 for EPUB highlights (non-paginated) */
  pageNumber: number;
  chapter: string;
  /** Optional outline/TOC reading-order index */
  chapterOrder?: number | null;
  /** Stable EPUB CFI location reference (EPUB highlights only) */
  epubCfi?: string | null;
  /** 0-based EPUB spine item index for reliable reading-order sorting */
  spineIndex?: number | null;
  /** Honest non-page location label for EPUB highlights (e.g. "Ch. 3" or "Section 4") */
  locationLabel?: string | null;
  color: HighlightColor;
  textAnchor: HighlightTextAnchor | null;
  positionData: HighlightPositionData | null;
  createdAt: string;
  updatedAt: string;
}

export interface HighlightWithBook extends HighlightRecord {
  bookTitle: string;
  bookFormat?: BookFormat;
  bookExists: boolean;
}

export type PreferenceKey = 'theme';

export interface UserPreferenceRecord {
  key: PreferenceKey;
  value: ThemeMode;
  updatedAt: string;
}

export interface ImportErrorDetail {
  fileName: string;
  reason: string;
}

export interface ImportBatchResult {
  imported: BookRecord[];
  errors: ImportErrorDetail[];
}

export interface StorageUsageInfo {
  usageBytes: number | null;
  quotaBytes: number | null;
  booksTotalBytes: number;
  supported: boolean;
}

export type ExportType = 'selected' | 'book' | 'chapter' | 'single';

export interface ExportOptions {
  title: string;
  includeSourceBook: boolean;
  includePageNumbers: boolean;
  includeChapters: boolean;
  includeDates: boolean;
  /** Used when chapter-wise export is requested for quotes that have chapter metadata */
  groupByChapter?: boolean;
  /** Label shown in cover subtitle, e.g. 'Selected Quotes', 'Book Highlights', 'By Page Order' */
  subtitle?: string;
  /** Optional hint for filename prefix */
  fileNameBase?: string;
}

export interface ExportHistoryRecord {
  id: string;
  fileName: string;
  title: string;
  exportType: ExportType;
  bookId: string | null;
  quoteCount: number;
  pageCount: number;
  savedToDrive?: boolean;
  driveFileId?: string | null;
  driveWebViewLink?: string | null;
  createdAt: string;
}

export interface GeneratedPdfResult {
  bytes: Uint8Array;
  fileName: string;
  pageCount: number;
  quoteCount: number;
  hadSubstitutedChars: boolean;
}

// ── Phase 7: Google Drive Sync Types ─────────────────────────────────────────

export type SyncStatusState =
  | 'disconnected'
  | 'idle'
  | 'syncing'
  | 'synced'
  | 'offline'
  | 'error';

export type SyncEntityType = 'book' | 'highlight';

export interface SyncTombstoneRecord {
  id: string;
  entityType: SyncEntityType;
  entityId: string;
  deletedAt: string;
  deviceId: string;
}

export interface SyncMetaRecord {
  key: string;
  value: string;
  updatedAt: string;
}

export interface SyncableBookMetadata extends Omit<BookRecord, 'fileBlob' | 'coverBlob'> {
  coverMimeType?: string | null;
  coverSize?: number | null;
}

export interface SyncablePreferences {
  appTheme?: { value: ThemeMode; updatedAt: string };
  epubTheme?: { value: EpubReadingTheme; updatedAt: string };
  epubFontSize?: { value: number; updatedAt: string };
  epubWidth?: { value: EpubReadingWidth; updatedAt: string };
}

export interface SyncManifest {
  schemaVersion: number;
  updatedAt: string;
  deviceId: string;
  books: SyncableBookMetadata[];
  readingProgress: ReadingProgressRecord[];
  highlights: HighlightRecord[];
  tombstones: SyncTombstoneRecord[];
  preferences: SyncablePreferences;
}

export interface GoogleAccountInfo {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
}

export interface SyncSummaryResult {
  syncedAt: string;
  uploadedBooks: number;
  downloadedBooks: number;
  mergedHighlights: number;
  mergedProgress: number;
  appliedDeletions: number;
  conflictNotices: string[];
}

