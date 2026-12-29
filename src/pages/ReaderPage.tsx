import { BookOpen, Library } from 'lucide-react';
import type { AppSection, BookSummary, ThemeMode } from '../types';
import { EpubReader } from '../components/reader/EpubReader';
import { PdfReader } from '../components/reader/PdfReader';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { PageHeader } from '../components/ui/PageHeader';

interface ReaderPageProps {
  selectedBook: BookSummary | null;
  selectedBookId: string | null;
  appTheme: ThemeMode;
  targetPage?: number | null;
  targetCfi?: string | null;
  focusedHighlightId?: string | null;
  navigationRequestId?: number;
  isLibraryLoading: boolean;
  onTargetConsumed?: () => void;
  onNavigate: (section: AppSection) => void;
}

export function ReaderPage({
  selectedBook,
  selectedBookId,
  appTheme,
  targetPage = null,
  targetCfi = null,
  focusedHighlightId = null,
  navigationRequestId = 0,
  isLibraryLoading,
  onTargetConsumed,
  onNavigate,
}: ReaderPageProps) {
  if (selectedBook) {
    if (selectedBook.format === 'epub') {
      return (
        <EpubReader
          key={selectedBook.id}
          book={selectedBook}
          appTheme={appTheme}
          targetCfi={targetCfi}
          focusedHighlightId={focusedHighlightId}
          navigationRequestId={navigationRequestId}
          onTargetConsumed={onTargetConsumed}
          onBackToLibrary={() => onNavigate('library')}
        />
      );
    }

    return (
      <PdfReader
        key={selectedBook.id}
        book={selectedBook}
        targetPage={targetPage}
        focusedHighlightId={focusedHighlightId}
        navigationRequestId={navigationRequestId}
        onTargetConsumed={onTargetConsumed}
        onBackToLibrary={() => onNavigate('library')}
      />
    );
  }

  if (selectedBookId && isLibraryLoading) {
    return (
      <div className="space-y-8">
        <PageHeader
          title="Reader"
          description="Loading your selected book from local storage."
        />
        <div className="border border-line bg-surface rounded-lg p-12 text-center text-sm text-ink-muted">
          Loading book details…
        </div>
      </div>
    );
  }

  if (selectedBookId && !isLibraryLoading) {
    return (
      <div className="space-y-8">
        <PageHeader
          title="Reader"
          description="A calm reading surface for your imported PDF and EPUB books."
        />
        <EmptyState
          icon={<BookOpen size={26} strokeWidth={1.5} />}
          title="This book is no longer available"
          description="The book you opened could not be found in your local library. It may have been removed or cleared."
          action={
            <Button
              variant="primary"
              leadingIcon={<Library size={15} />}
              onClick={() => onNavigate('library')}
            >
              Return to My Library
            </Button>
          }
        />
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <PageHeader
        title="Reader"
        description="A distraction-free reading surface for your imported PDF and EPUB books."
      />
      <EmptyState
        icon={<BookOpen size={26} strokeWidth={1.5} />}
        title="Select a book to start reading"
        description="Open any imported PDF or EPUB from My Library or Dashboard to read it here. Select text to save color-coded highlights directly into My Quotes."
        action={
          <Button
            variant="primary"
            leadingIcon={<Library size={15} />}
            onClick={() => onNavigate('library')}
          >
            Browse My Library
          </Button>
        }
      />
    </div>
  );
}
