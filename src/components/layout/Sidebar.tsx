import {
  BookOpen,
  Cloud,
  CloudOff,
  Download,
  Home,
  Library,
  Loader2,
  Moon,
  Quote,
  Settings,
  Sun,
  X,
} from 'lucide-react';
import type { ReactNode } from 'react';
import type { AppSection, SyncStatusState, ThemeMode } from '../../types';
import { PWAInstallButton } from '../ui/PWAInstallButton';

interface NavItem {
  id: AppSection;
  label: string;
  icon: ReactNode;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', label: 'Dashboard', icon: <Home size={17} strokeWidth={1.75} /> },
  { id: 'library', label: 'My Library', icon: <Library size={17} strokeWidth={1.75} /> },
  { id: 'reader', label: 'Reader', icon: <BookOpen size={17} strokeWidth={1.75} /> },
  { id: 'quotes', label: 'My Quotes', icon: <Quote size={17} strokeWidth={1.75} /> },
  { id: 'export', label: 'Export Center', icon: <Download size={17} strokeWidth={1.75} /> },
  { id: 'settings', label: 'Settings', icon: <Settings size={17} strokeWidth={1.75} /> },
];

interface SidebarProps {
  activeSection: AppSection;
  onSelectSection: (section: AppSection) => void;
  theme: ThemeMode;
  onToggleTheme: () => void;
  syncStatus?: SyncStatusState;
  hasDriveToken?: boolean;
  onCloseMobile?: () => void;
}

function getSidebarSyncLabel(
  syncStatus: SyncStatusState,
  hasDriveToken: boolean,
): string | null {
  if (syncStatus === 'disconnected') return null;
  if (syncStatus === 'syncing') return 'Syncing…';
  if (syncStatus === 'offline') return 'Offline';
  if (syncStatus === 'error') return 'Sync issue';
  if (!hasDriveToken) return 'Reconnect Drive';
  if (syncStatus === 'synced') return 'Drive synced';
  return 'Drive ready';
}

export function Sidebar({
  activeSection,
  onSelectSection,
  theme,
  onToggleTheme,
  syncStatus = 'disconnected',
  hasDriveToken = false,
  onCloseMobile,
}: SidebarProps) {
  const syncLabel = getSidebarSyncLabel(syncStatus, hasDriveToken);

  return (
    <div className="flex h-full flex-col bg-surface border-r border-line select-none">
      <div className="px-6 pt-7 pb-6 flex items-start justify-between gap-2">
        <div>
          <button
            type="button"
            onClick={() => {
              onSelectSection('dashboard');
              onCloseMobile?.();
            }}
            className="text-left group focus-visible:outline-2 focus-visible:outline-offset-4 rounded-sm cursor-pointer"
          >
            <span className="block font-serif text-xl font-medium tracking-[0.14em] text-ink">
              MARGIN
            </span>
            <span className="block mt-1 text-xs text-ink-muted tracking-[0.02em]">
              Read. Reflect. Remember.
            </span>
          </button>
        </div>

        {onCloseMobile ? (
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close navigation menu"
            className="lg:hidden p-2 -mr-2 -mt-1 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-md text-ink-secondary hover:bg-surface-subtle hover:text-ink transition-colors cursor-pointer"
          >
            <X size={18} />
          </button>
        ) : null}
      </div>

      <nav aria-label="Primary navigation" className="flex-1 px-3 py-2 space-y-0.5 overflow-y-auto">
        {NAV_ITEMS.map((item) => {
          const isActive = activeSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectSection(item.id);
                onCloseMobile?.();
              }}
              aria-current={isActive ? 'page' : undefined}
              className={`w-full flex items-center gap-3 px-3 py-2.5 min-h-[44px] lg:min-h-[40px] rounded-md text-sm transition-colors duration-150 whitespace-nowrap cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 ${
                isActive
                  ? 'bg-surface-subtle text-ink font-medium'
                  : 'text-ink-secondary hover:bg-surface-subtle/60 hover:text-ink font-normal'
              }`}
            >
              <span
                className={`shrink-0 ${isActive ? 'text-accent' : 'text-ink-muted'}`}
                aria-hidden="true"
              >
                {item.icon}
              </span>
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="px-4 py-4 border-t border-line space-y-1">
        <PWAInstallButton variant="sidebar" onActionComplete={onCloseMobile} />

        {syncLabel ? (
          <button
            type="button"
            onClick={() => {
              onSelectSection('settings');
              onCloseMobile?.();
            }}
            className="w-full flex items-center gap-2.5 px-3 py-2 min-h-[40px] lg:min-h-[34px] rounded-md text-xs text-ink-muted hover:bg-surface-subtle hover:text-ink transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2"
          >
            {syncStatus === 'syncing' ? (
              <Loader2 size={14} className="animate-spin shrink-0 text-accent" aria-hidden="true" />
            ) : syncStatus === 'offline' || syncStatus === 'error' ? (
              <CloudOff size={14} className="shrink-0 text-ink-muted" aria-hidden="true" />
            ) : (
              <Cloud size={14} className="shrink-0 text-ink-muted" aria-hidden="true" />
            )}
            <span className="truncate">{syncLabel}</span>
          </button>
        ) : null}

        <button
          type="button"
          onClick={onToggleTheme}
          aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
          className="w-full flex items-center justify-between px-3 py-2 min-h-[44px] lg:min-h-[38px] rounded-md text-sm text-ink-secondary hover:bg-surface-subtle hover:text-ink transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          <span className="flex items-center gap-2.5 whitespace-nowrap">
            {theme === 'dark' ? (
              <Sun size={16} className="text-ink-muted shrink-0" aria-hidden="true" />
            ) : (
              <Moon size={16} className="text-ink-muted shrink-0" aria-hidden="true" />
            )}
            <span>{theme === 'dark' ? 'Light theme' : 'Dark theme'}</span>
          </span>
        </button>
      </div>
    </div>
  );
}
