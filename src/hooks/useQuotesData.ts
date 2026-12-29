import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/database';
import { getRemoteBookTitles } from '../db/syncMetaService';
import type { BookFormat, HighlightRecord, HighlightWithBook } from '../types';

export function usePageHighlights(
  bookId: string,
  pageNumber: number,
): HighlightRecord[] {
  const highlights = useLiveQuery(async () => {
    if (!bookId || pageNumber <= 0) return [];
    return db.highlights
      .where('[bookId+pageNumber]')
      .equals([bookId, pageNumber])
      .toArray();
  }, [bookId, pageNumber]);

  return highlights ?? [];
}

export function useBookHighlights(bookId: string): HighlightRecord[] {
  const highlights = useLiveQuery(async () => {
    if (!bookId) return [];
    return db.highlights.where('bookId').equals(bookId).toArray();
  }, [bookId]);

  return highlights ?? [];
}

export function useAllQuotes(): {
  quotes: HighlightWithBook[];
  isLoading: boolean;
} {
  const data = useLiveQuery(async () => {
    const [allHighlights, allBooks, remoteBookTitles] = await Promise.all([
      db.highlights.orderBy('createdAt').reverse().toArray(),
      db.books.toArray(),
      getRemoteBookTitles(),
    ]);

    const bookMetaById = new Map<string, { title: string; format: BookFormat }>();
    for (const book of allBooks) {
      bookMetaById.set(book.id, { title: book.title, format: book.format });
    }

    const quotes: HighlightWithBook[] = allHighlights.map((hl) => {
      const bookMeta = bookMetaById.get(hl.bookId);
      const inferredFormat: BookFormat =
        hl.sourceFormat ??
        bookMeta?.format ??
        (hl.epubCfi ? 'epub' : 'pdf');
      return {
        ...hl,
        sourceFormat: inferredFormat,
        selectedText: hl.selectedText || hl.quoteText || '',
        chapter: hl.chapter || 'Unassigned',
        bookTitle: bookMeta?.title ?? remoteBookTitles[hl.bookId] ?? 'Removed book',
        bookFormat: bookMeta?.format ?? inferredFormat,
        bookExists: Boolean(bookMeta),
      };
    });

    return quotes;
  }, []);

  return {
    quotes: data ?? [],
    isLoading: data === undefined,
  };
}
