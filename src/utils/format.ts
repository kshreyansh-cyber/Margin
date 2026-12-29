import type { CoverTint } from '../types';

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb < 10 ? mb.toFixed(1) : mb.toFixed(1)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB`;
}

export function formatShortDate(isoDate: string): string {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return 'Unknown date';
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(date);
}

export function formatRelativeDate(isoDate: string): string {
  const date = new Date(isoDate);
  const time = date.getTime();
  if (Number.isNaN(time)) return 'Unknown';

  const diffSeconds = Math.round((Date.now() - time) / 1000);
  if (diffSeconds < 45) return 'Just now';
  if (diffSeconds < 3600) {
    const mins = Math.round(diffSeconds / 60);
    return `${mins} min ago`;
  }
  if (diffSeconds < 86400) {
    const hours = Math.round(diffSeconds / 3600);
    return `${hours} ${hours === 1 ? 'hour' : 'hours'} ago`;
  }
  const days = Math.round(diffSeconds / 86400);
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days} days ago`;

  return formatShortDate(isoDate);
}

export function deriveTitleFromFileName(fileName: string): string {
  const withoutExtension = fileName.replace(/\.(pdf|epub)$/i, '').trim();
  const normalized = withoutExtension
    .replace(/[_]+/g, ' ')
    .replace(/\s+-\s+/g, ' — ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!normalized) return 'Untitled Book';

  // If the entire filename is lowercase, lightly capitalize word starts.
  if (normalized === normalized.toLowerCase()) {
    return normalized.replace(/\b\w/g, (ch) => ch.toUpperCase());
  }

  return normalized;
}

const COVER_TINTS: CoverTint[] = [
  'forest',
  'slate',
  'umber',
  'indigo',
  'graphite',
  'olive',
];

export function pickCoverTint(seed: string): CoverTint {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  const index = Math.abs(hash) % COVER_TINTS.length;
  return COVER_TINTS[index];
}

export function extractMonogram(title: string): string {
  const cleaned = title.replace(/[^a-zA-Z0-9\s]/g, ' ').trim();
  if (!cleaned) return 'M';
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0]}${words[1][0]}`.toUpperCase();
}
