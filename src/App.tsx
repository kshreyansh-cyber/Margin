import { useCallback, useMemo, useRef, useState } from 'react';
import { AppShell } from './components/layout/AppShell';
import { markBookOpened } from './db/bookService';
import { useLibraryData } from './hooks/useLibraryData';
import { useSyncManager } from './hooks/useSyncManager';
import { useTheme } from './hooks/useTheme';
import { DashboardPage } from './pages/DashboardPage';
import { ExportCenterPage } from './pages/ExportCenterPage';
import { LibraryPage } from './pages/LibraryPage';
import { QuotesPage } from './pages/QuotesPage';
import { ReaderPage } from './pages/ReaderPage';
import { SettingsPage } from './pages/SettingsPage';
import type { AppSection } from './types';

interface ReaderTargetState {
  pageNumber: number;
  epubCfi: string | null;
  highlightId: string | null;
  requestId: number;
}

export default function App() {
  const [activeSection, setActiveSection] = useState<AppSection>('dashboard');
  const [selectedBookId, setSelectedBookId] = useState<string | null>(null);
  const [readerTarget, setReaderTarget] = useState<ReaderTargetState | null>(
    null,
  );
  const navCounterRef = useRef(0);

  const { theme, setTheme, setThemeLocal, toggleTheme } = useTheme();
  const sync = useSyncManager({
    onRemoteThemeChange: setThemeLocal,
  });
  const {
    books,
    totalBooks,
    totalQuotes,
    totalBytes,
    recentlyOpenedBooks,
    continueReadingBook,
    storageInfo,
    isLoading,
  } = useLibraryData();

  const selectedBook = useMemo(() => {
    if (!selectedBookId) return null;
    return books.find((book) => book.id === selectedBookId) ?? null;
  }, [books, selectedBookId]);

  const handleOpenBook = useCallback(async (bookId: string) => {
    setReaderTarget(null);
    setSelectedBookId(bookId);
    setActiveSection('reader');
    try {
      await markBookOpened(bookId);
    } catch {
      // Keep Reader view open even if timestamp update fails.
    }
  }, []);

  const handleOpenQuote = useCallback(
    async (
      bookId: string,
      pageNumber: number,
      highlightId: string,
      epubCfi?: string | null,
    ) => {
      navCounterRef.current += 1;
      setReaderTarget({
        pageNumber,
        epubCfi: epubCfi ?? null,
        highlightId,
        requestId: navCounterRef.current,
      });
      setSelectedBookId(bookId);
      setActiveSection('reader');
      try {
        await markBookOpened(bookId);
      } catch {
        // Keep Reader view open even if timestamp update fails.
      }
    },
    [],
  );

  const handleTargetConsumed = useCallback(() => {
    setReaderTarget((prev) =>
      prev ? { ...prev, pageNumber: 0, epubCfi: null } : null,
    );
  }, []);

  const handleLibraryCleared = useCallback(() => {
    setSelectedBookId(null);
    setReaderTarget(null);
  }, []);

  return (
    <AppShell
      activeSection={activeSection}
      onSelectSection={setActiveSection}
      theme={theme}
      onToggleTheme={toggleTheme}
      syncStatus={sync.status}
      hasDriveToken={sync.hasDriveToken}
    >
      {activeSection === 'dashboard' ? (
        <DashboardPage
          totalBooks={totalBooks}
          totalQuotes={totalQuotes}
          totalBytes={totalBytes}
          continueReadingBook={continueReadingBook}
          recentlyOpenedBooks={recentlyOpenedBooks}
          isLoading={isLoading}
          onNavigate={setActiveSection}
          onOpenBook={handleOpenBook}
        />
      ) : null}

      {activeSection === 'library' ? (
        <LibraryPage
          books={books}
          isLoading={isLoading}
          onOpenBook={handleOpenBook}
          sync={sync}
        />
      ) : null}

      {activeSection === 'reader' ? (
        <ReaderPage
          selectedBook={selectedBook}
          selectedBookId={selectedBookId}
          appTheme={theme}
          targetPage={readerTarget && readerTarget.pageNumber > 0 ? readerTarget.pageNumber : null}
          targetCfi={readerTarget?.epubCfi ?? null}
          focusedHighlightId={readerTarget?.highlightId ?? null}
          navigationRequestId={readerTarget?.requestId ?? 0}
          isLibraryLoading={isLoading}
          onTargetConsumed={handleTargetConsumed}
          onNavigate={setActiveSection}
        />
      ) : null}

      {activeSection === 'quotes' ? (
        <QuotesPage
          books={books}
          onNavigate={setActiveSection}
          onOpenQuote={handleOpenQuote}
          driveConnected={Boolean(sync.account)}
          hasDriveToken={sync.hasDriveToken}
          onEnsureDriveToken={sync.ensureDriveTokenForExport}
          onUploadExportPdf={sync.uploadExportPdf}
        />
      ) : null}

      {activeSection === 'export' ? (
        <ExportCenterPage
          books={books}
          onNavigate={setActiveSection}
          driveConnected={Boolean(sync.account)}
          hasDriveToken={sync.hasDriveToken}
          driveAccountEmail={sync.account?.email ?? null}
          onEnsureDriveToken={sync.ensureDriveTokenForExport}
          onUploadExportPdf={sync.uploadExportPdf}
        />
      ) : null}

      {activeSection === 'settings' ? (
        <SettingsPage
          theme={theme}
          onSelectTheme={setTheme}
          totalBooks={totalBooks}
          totalQuotes={totalQuotes}
          totalBytes={totalBytes}
          storageInfo={storageInfo}
          onLibraryCleared={handleLibraryCleared}
          sync={sync}
        />
      ) : null}
    </AppShell>
  );
}
