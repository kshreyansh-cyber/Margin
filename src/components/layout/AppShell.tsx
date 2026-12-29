import { Menu, Moon, Sun } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import type { AppSection, SyncStatusState, ThemeMode } from '../../types';
import { OfflineIndicator } from '../ui/OfflineIndicator';
import { Sidebar } from './Sidebar';

interface AppShellProps {
  activeSection: AppSection;
  onSelectSection: (section: AppSection) => void;
  theme: ThemeMode;
  onToggleTheme: () => void;
  syncStatus?: SyncStatusState;
  hasDriveToken?: boolean;
  children: ReactNode;
}

export function AppShell({
  activeSection,
  onSelectSection,
  theme,
  onToggleTheme,
  syncStatus,
  hasDriveToken,
  children,
}: AppShellProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [mobileMenuOpen]);

  return (
    <div className="min-h-screen bg-canvas text-ink flex flex-col lg:flex-row">
      {/* Desktop persistent sidebar */}
      <aside className="hidden lg:block lg:w-64 lg:shrink-0 lg:sticky lg:top-0 lg:h-screen">
        <Sidebar
          activeSection={activeSection}
          onSelectSection={onSelectSection}
          theme={theme}
          onToggleTheme={onToggleTheme}
          syncStatus={syncStatus}
          hasDriveToken={hasDriveToken}
        />
      </aside>

      {/* Mobile & tablet compact top bar */}
      <header className="lg:hidden sticky top-0 z-30 h-14 px-4 bg-surface border-b border-line flex items-center justify-between gap-4">
        <button
          type="button"
          onClick={() => setMobileMenuOpen(true)}
          aria-label="Open navigation menu"
          aria-expanded={mobileMenuOpen}
          className="min-w-[44px] min-h-[44px] -ml-2 flex items-center justify-center rounded-md text-ink-secondary hover:bg-surface-subtle hover:text-ink transition-colors cursor-pointer"
        >
          <Menu size={20} strokeWidth={1.75} />
        </button>

        <button
          type="button"
          onClick={() => onSelectSection('dashboard')}
          className="font-serif text-base font-medium tracking-[0.14em] text-ink whitespace-nowrap shrink-0 cursor-pointer"
        >
          MARGIN
        </button>

        <button
          type="button"
          onClick={onToggleTheme}
          aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
          className="min-w-[44px] min-h-[44px] -mr-2 flex items-center justify-center rounded-md text-ink-secondary hover:bg-surface-subtle hover:text-ink transition-colors cursor-pointer"
        >
          {theme === 'dark' ? (
            <Sun size={18} strokeWidth={1.75} />
          ) : (
            <Moon size={18} strokeWidth={1.75} />
          )}
        </button>
      </header>

      {/* Mobile & tablet drawer */}
      {mobileMenuOpen ? (
        <div
          className="lg:hidden fixed inset-0 z-40 flex"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation menu"
        >
          <div
            className="fixed inset-0 bg-black/40 dark:bg-black/60"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative z-50 w-72 max-w-[85vw] h-full">
            <Sidebar
              activeSection={activeSection}
              onSelectSection={onSelectSection}
              theme={theme}
              onToggleTheme={onToggleTheme}
              syncStatus={syncStatus}
              hasDriveToken={hasDriveToken}
              onCloseMobile={() => setMobileMenuOpen(false)}
            />
          </div>
        </div>
      ) : null}

      {/* Main content area */}
      <main className="flex-1 min-w-0">
        <div
          className={
            activeSection === 'reader'
              ? 'w-full max-w-[1280px] mx-auto px-3 py-3 sm:px-6 sm:py-5 lg:px-8 lg:py-6'
              : 'w-full max-w-[1080px] mx-auto px-5 py-7 sm:px-8 sm:py-9 lg:px-12 lg:py-12'
          }
        >
          {children}
        </div>
      </main>
      <OfflineIndicator />
    </div>
  );
}
