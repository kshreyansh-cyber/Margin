import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState } from 'react';
import { db } from '../db/database';
import { getStorageUsageInfo } from '../db/bookService';
import type {
  BookSummary,
  ReadingProgressRecord,
  StorageUsageInfo,
} from '../types';

export interface LibrarySnapshot {
  books: BookSummary[];
  totalBooks: number;
  totalQuotes: number;
  totalBytes: number;
  recentlyOpenedBooks: BookSummary[];
  continueReadingBook: BookSummary | null;
  storageInfo: StorageUsageInfo | null;
  isLoading: boolean;
}

export function useLibraryData(): LibrarySnapshot {
  const data = useLiveQuery(async () => {
    const [rawBooks, progressRows, highlightsRows] = await Promise.all([
      db.books.orderBy('importedAt').reverse().toArray(),
      db.readingProgress.toArray(),
      db.highlights.toArray(),
    ]);

    const progressByBookId = new Map<string, ReadingProgressRecord>();
    for (const row of progressRows) {
      progressByBookId.set(row.bookId, row);
    }

    const quoteCountsByBookId = new Map<string, number>();
    for (const hl of highlightsRows) {
      quoteCountsByBookId.set(
        hl.bookId,
        (quoteCountsByBookId.get(hl.bookId) ?? 0) + 1,
      );
    }

    let totalBytes = 0;
    const books: BookSummary[] = rawBooks.map((book) => {
      totalBytes += book.fileSize;
      const { fileBlob: _omitted, ...summary } = book;
      void _omitted;
      return {
        ...summary,
        progress: progressByBookId.get(book.id) ?? null,
        highlightCount: quoteCountsByBookId.get(book.id) ?? 0,
      };
    });

    const recentlyOpenedBooks = books
      .filter((book) => Boolean(book.lastOpenedAt))
      .sort((a, b) => {
        const aTime = a.lastOpenedAt ? Date.parse(a.lastOpenedAt) : 0;
        const bTime = b.lastOpenedAt ? Date.parse(b.lastOpenedAt) : 0;
        return bTime - aTime;
      });

    return {
      books,
      totalBooks: books.length,
      totalQuotes: highlightsRows.length,
      totalBytes,
      recentlyOpenedBooks,
      continueReadingBook: recentlyOpenedBooks[0] ?? null,
    };
  }, []);

  const totalBytes = data?.totalBytes ?? 0;
  const [storageInfo, setStorageInfo] = useState<StorageUsageInfo | null>(null);

  useEffect(() => {
    let active = true;
    getStorageUsageInfo(totalBytes).then((info) => {
      if (active) setStorageInfo(info);
    });
    return () => {
      active = false;
    };
  }, [totalBytes, data?.totalBooks]);

  return {
    books: data?.books ?? [],
    totalBooks: data?.totalBooks ?? 0,
    totalQuotes: data?.totalQuotes ?? 0,
    totalBytes,
    recentlyOpenedBooks: data?.recentlyOpenedBooks ?? [],
    continueReadingBook: data?.continueReadingBook ?? null,
    storageInfo,
    isLoading: data === undefined,
  };
}
