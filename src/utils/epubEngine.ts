import ePub, { type Book, type Contents, type NavItem, type Rendition } from 'epubjs';
import type {
  EpubReadingTheme,
  EpubReadingWidth,
  HighlightColor,
  TocItem,
} from '../types';

export interface ExtractedEpubMetadata {
  title: string | null;
  author: string | null;
  publisher: string | null;
  coverBlob: Blob | null;
  toc: TocItem[];
  chapterCount: number | null;
}

export const EPUB_THEME_STYLES: Record<
  EpubReadingTheme,
  {
    label: string;
    containerBg: string;
    textColor: string;
    linkColor: string;
    mutedColor: string;
    ruleColor: string;
    selectionBg: string;
    highlightFill: Record<HighlightColor, string>;
    highlightOpacity: string;
  }
> = {
  light: {
    label: 'Light',
    containerBg: '#FFFFFF',
    textColor: '#1B1B1E',
    linkColor: '#1E4D3B',
    mutedColor: '#6B6B66',
    ruleColor: '#E2E1DC',
    selectionBg: 'rgba(30, 77, 59, 0.22)',
    highlightFill: {
      yellow: '#F5E066',
      green: '#A8DCBA',
      blue: '#A8CDF0',
      pink: '#F2B8C8',
    },
    highlightOpacity: '0.42',
  },
  sepia: {
    label: 'Sepia',
    containerBg: '#F4ECD8',
    textColor: '#3B3022',
    linkColor: '#6E4C27',
    mutedColor: '#7A6851',
    ruleColor: '#DFD3B8',
    selectionBg: 'rgba(110, 76, 39, 0.22)',
    highlightFill: {
      yellow: '#E8C84A',
      green: '#96C99E',
      blue: '#92B8DB',
      pink: '#DE9EB1',
    },
    highlightOpacity: '0.42',
  },
  dark: {
    label: 'Dark',
    containerBg: '#161716',
    textColor: '#E6E6E2',
    linkColor: '#79C7A6',
    mutedColor: '#989890',
    ruleColor: '#2E302C',
    selectionBg: 'rgba(121, 199, 166, 0.28)',
    highlightFill: {
      yellow: '#B89B22',
      green: '#3C8A5A',
      blue: '#3D72A6',
      pink: '#A94F6F',
    },
    highlightOpacity: '0.38',
  },
};

export const EPUB_WIDTH_CLASSES: Record<EpubReadingWidth, string> = {
  narrow: 'max-w-[680px]',
  comfortable: 'max-w-[820px]',
  wide: 'max-w-[1040px]',
};

/**
 * Checks whether a file starts with a valid ZIP local/central directory signature.
 * Standard EPUB files are Open Container Format (OCF) ZIP archives.
 */
export async function hasZipMagicBytes(file: File): Promise<boolean> {
  if (file.size < 4) return false;
  const buffer = await file.slice(0, 4).arrayBuffer();
  const bytes = new Uint8Array(buffer);
  // PK\x03\x04 (local header), PK\x05\x06 (empty archive), PK\x07\x08 (spanned)
  return (
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    ((bytes[2] === 0x03 && bytes[3] === 0x04) ||
      (bytes[2] === 0x05 && bytes[3] === 0x06) ||
      (bytes[2] === 0x07 && bytes[3] === 0x08))
  );
}

export function normalizeEpubHref(rawHref: string): string {
  if (!rawHref) return '';
  const withoutFragment = rawHref.split('#')[0] ?? '';
  try {
    return decodeURIComponent(withoutFragment).replace(/^\.?\//, '').trim().toLowerCase();
  } catch {
    return withoutFragment.replace(/^\.?\//, '').trim().toLowerCase();
  }
}

export function flattenEpubToc(items: NavItem[] | undefined | null): TocItem[] {
  if (!Array.isArray(items) || items.length === 0) return [];
  const flat: TocItem[] = [];
  let order = 1;

  const visit = (nodes: NavItem[], level: number) => {
    for (const node of nodes) {
      if (!node || typeof node !== 'object') continue;
      const label = typeof node.label === 'string' ? node.label.replace(/\s+/g, ' ').trim() : '';
      const href = typeof node.href === 'string' ? node.href.trim() : '';
      if (label && href) {
        flat.push({
          id: typeof node.id === 'string' && node.id.trim() ? node.id.trim() : `toc-${order}`,
          label,
          href,
          level,
          order,
        });
        order += 1;
      }
      if (Array.isArray(node.subitems) && node.subitems.length > 0 && level < 4) {
        visit(node.subitems, level + 1);
      }
    }
  };

  visit(items, 0);
  return flat;
}

/**
 * Matches an active EPUB href (from rendition location/spine) to a real TOC chapter entry.
 * Returns "Unassigned" with null order if no real chapter matches — never invents titles.
 */
export function resolveChapterForEpubHref(
  href: string | undefined | null,
  toc: TocItem[] | undefined | null,
): { chapter: string; chapterOrder: number | null } {
  if (!href || !Array.isArray(toc) || toc.length === 0) {
    return { chapter: 'Unassigned', chapterOrder: null };
  }

  const normalizedFull = href.trim().toLowerCase();
  const normalizedBase = normalizeEpubHref(href);

  // 1. Exact match including fragment if present
  const exactMatch = toc.find(
    (item) => item.href.trim().toLowerCase() === normalizedFull,
  );
  if (exactMatch) {
    return { chapter: exactMatch.label, chapterOrder: exactMatch.order };
  }

  // 2. Base path match (stripping #fragment)
  const baseMatch = toc.find((item) => {
    const itemBase = normalizeEpubHref(item.href);
    return (
      itemBase === normalizedBase ||
      (itemBase && normalizedBase && (normalizedBase.endsWith(itemBase) || itemBase.endsWith(normalizedBase)))
    );
  });
  if (baseMatch) {
    return { chapter: baseMatch.label, chapterOrder: baseMatch.order };
  }

  return { chapter: 'Unassigned', chapterOrder: null };
}

/**
 * Resolves the most accurate chapter label for a spine href by checking
 * exact/base matches first, and otherwise looking up the closest preceding TOC item
 * whose spine index is <= currentSpineIndex. Never invents chapter names.
 */
export function resolveChapterForSpinePosition(
  href: string | undefined | null,
  spineIndex: number | null,
  toc: TocItem[] | undefined | null,
  hrefToSpineIndex: Map<string, number>,
): { chapter: string; chapterOrder: number | null } {
  const direct = resolveChapterForEpubHref(href, toc);
  if (direct.chapter !== 'Unassigned') {
    return direct;
  }

  if (
    spineIndex === null ||
    !Array.isArray(toc) ||
    toc.length === 0 ||
    hrefToSpineIndex.size === 0
  ) {
    return { chapter: 'Unassigned', chapterOrder: null };
  }

  let best: { chapter: string; chapterOrder: number; spineIdx: number } | null = null;
  for (const item of toc) {
    const base = normalizeEpubHref(item.href);
    const idx = findSpineIndexByHref(base, hrefToSpineIndex);
    if (idx !== null && idx <= spineIndex) {
      if (!best || idx >= best.spineIdx) {
        best = { chapter: item.label, chapterOrder: item.order, spineIdx: idx };
      }
    }
  }

  return best
    ? { chapter: best.chapter, chapterOrder: best.chapterOrder }
    : { chapter: 'Unassigned', chapterOrder: null };
}

function findSpineIndexByHref(
  normalizedHref: string,
  hrefToSpineIndex: Map<string, number>,
): number | null {
  if (!normalizedHref) return null;
  const direct = hrefToSpineIndex.get(normalizedHref);
  if (typeof direct === 'number') return direct;
  for (const [key, idx] of hrefToSpineIndex.entries()) {
    if (key.endsWith(normalizedHref) || normalizedHref.endsWith(key)) {
      return idx;
    }
  }
  return null;
}

export function formatEpubLocationLabel(
  chapter: string | undefined | null,
  spineIndex: number | null | undefined,
): string {
  const trimmed = chapter?.trim() ?? '';
  if (trimmed && trimmed.toLowerCase() !== 'unassigned') {
    return trimmed;
  }
  if (typeof spineIndex === 'number' && spineIndex >= 0) {
    return `Section ${spineIndex + 1}`;
  }
  return 'EPUB location';
}

export function isValidEpubCfiFormat(cfi: string | undefined | null): cfi is string {
  if (typeof cfi !== 'string') return false;
  const trimmed = cfi.trim();
  return trimmed.startsWith('epubcfi(') && trimmed.endsWith(')');
}

/**
 * Safely parses an EPUB ArrayBuffer using epub.js, verifies it has readable
 * package structure and spine items, and extracts real metadata, cover blob, and TOC.
 * Always destroys the temporary epub.js Book instance to release archive memory.
 */
export async function validateAndExtractEpubMetadata(
  arrayBuffer: ArrayBuffer,
): Promise<ExtractedEpubMetadata> {
  let book: Book | null = null;
  try {
    book = ePub(arrayBuffer.slice(0));
    await book.ready;

    const spineAny = book.spine as unknown as {
      items?: Array<{ href?: string; index?: number }>;
      length?: number;
    };
    const spineItems = Array.isArray(spineAny?.items) ? spineAny.items : [];
    if (spineItems.length === 0) {
      throw new Error(
        'This EPUB file does not contain any readable chapters or spine sections.',
      );
    }

    const metadata = await book.loaded.metadata.catch(() => null);
    const navigation = await book.loaded.navigation.catch(() => null);

    const rawTitle = metadata?.title?.trim() || null;
    const rawAuthor = metadata?.creator?.trim() || null;
    const rawPublisher = metadata?.publisher?.trim() || null;

    let toc: TocItem[] = [];
    try {
      toc = flattenEpubToc(navigation?.toc);
    } catch {
      toc = [];
    }

    // Attempt to read cover image bytes safely into a persistent Blob.
    let coverBlob: Blob | null = null;
    try {
      const coverUrl = await book.coverUrl();
      if (coverUrl) {
        try {
          const response = await fetch(coverUrl);
          if (response.ok) {
            const blob = await response.blob();
            if (blob.size > 0 && blob.type.startsWith('image/')) {
              coverBlob = blob;
            }
          }
        } finally {
          if (coverUrl.startsWith('blob:')) {
            URL.revokeObjectURL(coverUrl);
          }
        }
      }
    } catch {
      // Missing or unreadable cover images should never prevent importing a valid EPUB.
      coverBlob = null;
    }

    const chapterCount = toc.length > 0 ? toc.length : spineItems.length;

    return {
      title: rawTitle,
      author: rawAuthor,
      publisher: rawPublisher,
      coverBlob,
      toc,
      chapterCount,
    };
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.includes('does not contain any readable chapters')
    ) {
      throw error;
    }
    throw new Error(
      'This EPUB file could not be parsed. It may be corrupted, DRM-protected, or use an unsupported structure.',
    );
  } finally {
    if (book) {
      try {
        book.destroy();
      } catch {
        // Ignore teardown issues on malformed archives.
      }
    }
  }
}

const MARGIN_EPUB_THEME_STYLE_ID = 'margin-epub-theme-override';

export function buildEpubContentCssString(
  theme: EpubReadingTheme,
  fontSizePercent: number,
): string {
  const palette = EPUB_THEME_STYLES[theme];
  const colorScheme = theme === 'dark' ? 'dark' : 'light';
  return `
html, body {
  background-color: ${palette.containerBg} !important;
  background: ${palette.containerBg} !important;
  color: ${palette.textColor} !important;
  color-scheme: ${colorScheme};
}
body {
  font-size: ${fontSizePercent}% !important;
  line-height: 1.68 !important;
  font-family: Georgia, "Times New Roman", serif !important;
  padding-top: 28px !important;
  padding-bottom: 40px !important;
}
p, li, blockquote, dd, dt, figcaption, pre, code {
  color: ${palette.textColor} !important;
  line-height: 1.68 !important;
}
h1, h2, h3, h4, h5, h6 {
  color: ${palette.textColor} !important;
  line-height: 1.28 !important;
}
a, a:link, a:visited {
  color: ${palette.linkColor} !important;
}
hr {
  border-color: ${palette.ruleColor} !important;
}
img {
  max-width: 100% !important;
  height: auto !important;
}
::selection {
  background: ${palette.selectionBg} !important;
}
`.trim();
}

/**
 * Atomically replaces the theme <style> element inside an EPUB iframe document
 * and sets root/body inline !important properties so theme switches repaint
 * immediately (Light <-> Sepia <-> Dark) without appending duplicate CSS rules
 * or forcing a reader resize/reload.
 */
export function applyEpubThemeToDocument(
  doc: Document | null | undefined,
  theme: EpubReadingTheme,
  fontSizePercent: number,
): void {
  if (!doc || !doc.head) return;
  const palette = EPUB_THEME_STYLES[theme];
  const colorScheme = theme === 'dark' ? 'dark' : 'light';

  // Remove any stale epub.js stylesheet created by prior registerRules/insertRule calls.
  const staleSheet = doc.getElementById('epubjs-inserted-css-margin-reader');
  if (staleSheet && staleSheet.parentNode) {
    staleSheet.parentNode.removeChild(staleSheet);
  }

  let styleEl = doc.getElementById(MARGIN_EPUB_THEME_STYLE_ID) as HTMLStyleElement | null;
  if (!styleEl) {
    styleEl = doc.createElement('style');
    styleEl.id = MARGIN_EPUB_THEME_STYLE_ID;
    doc.head.appendChild(styleEl);
  } else if (styleEl.parentNode === doc.head && doc.head.lastElementChild !== styleEl) {
    // Keep override last in <head> so it always wins over publisher styles.
    doc.head.appendChild(styleEl);
  }

  const nextCss = buildEpubContentCssString(theme, fontSizePercent);
  if (styleEl.textContent !== nextCss) {
    styleEl.textContent = nextCss;
  }

  const root = doc.documentElement;
  if (root) {
    root.style.setProperty('background-color', palette.containerBg, 'important');
    root.style.setProperty('background', palette.containerBg, 'important');
    root.style.setProperty('color', palette.textColor, 'important');
    root.style.setProperty('color-scheme', colorScheme);
    root.setAttribute('data-margin-theme', theme);
  }

  const body = doc.body;
  if (body) {
    body.style.setProperty('background-color', palette.containerBg, 'important');
    body.style.setProperty('background', palette.containerBg, 'important');
    body.style.setProperty('color', palette.textColor, 'important');
    body.style.setProperty('font-size', `${fontSizePercent}%`, 'important');
  }
}

export function applyEpubThemeToRendition(
  rendition: Rendition | null | undefined,
  theme: EpubReadingTheme,
  fontSizePercent: number,
): void {
  if (!rendition) return;
  let contentsList: Contents[] = [];
  try {
    const raw = rendition.getContents() as unknown;
    if (Array.isArray(raw)) {
      contentsList = raw as Contents[];
    } else if (raw) {
      contentsList = [raw as Contents];
    }
  } catch {
    return;
  }

  for (const content of contentsList) {
    try {
      applyEpubThemeToDocument(content?.document, theme, fontSizePercent);
    } catch {
      // Skip detached iframe contents safely.
    }
  }
}

export function buildEpubContentCss(
  theme: EpubReadingTheme,
  fontSizePercent: number,
): Record<string, Record<string, string>> {
  const palette = EPUB_THEME_STYLES[theme];
  return {
    html: {
      'background-color': `${palette.containerBg} !important`,
    },
    body: {
      'background-color': `${palette.containerBg} !important`,
      color: `${palette.textColor} !important`,
      'font-size': `${fontSizePercent}% !important`,
      'line-height': '1.68 !important',
      'font-family': 'Georgia, "Times New Roman", serif !important',
      'padding-top': '28px !important',
      'padding-bottom': '40px !important',
    },
    'p, li, blockquote, dd, dt': {
      color: `${palette.textColor} !important`,
      'line-height': '1.68 !important',
    },
    'h1, h2, h3, h4, h5, h6': {
      color: `${palette.textColor} !important`,
      'line-height': '1.28 !important',
    },
    a: {
      color: `${palette.linkColor} !important`,
    },
    img: {
      'max-width': '100% !important',
      height: 'auto !important',
    },
    '::selection': {
      background: `${palette.selectionBg} !important`,
    },
  };
}

export function getEpubHighlightStyles(
  color: HighlightColor,
  theme: EpubReadingTheme,
  isFocused = false,
): Record<string, string> {
  const palette = EPUB_THEME_STYLES[theme];
  const fill = palette.highlightFill[color] ?? palette.highlightFill.yellow;
  return {
    fill,
    'fill-opacity': isFocused ? '0.68' : palette.highlightOpacity,
    'mix-blend-mode': theme === 'dark' ? 'normal' : 'multiply',
    ...(isFocused
      ? {
          stroke: theme === 'dark' ? '#EDEDEB' : '#18181B',
          'stroke-width': '1',
          'stroke-opacity': '0.55',
        }
      : {}),
  };
}

export function classifyEpubError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error ?? '');
  const lower = raw.toLowerCase();

  if (lower.includes('drm') || lower.includes('encrypt') || lower.includes('cipher')) {
    return 'This EPUB appears to be DRM-protected or encrypted and cannot be opened in MARGIN.';
  }
  if (lower.includes('zip') || lower.includes('corrupt') || lower.includes('central directory')) {
    return 'This EPUB archive appears to be corrupted or incomplete.';
  }
  if (lower.includes('container.xml') || lower.includes('opf') || lower.includes('package')) {
    return 'This file is missing required EPUB structure metadata (container.xml or OPF package).';
  }
  if (raw.trim()) {
    return raw;
  }
  return 'Unable to open this EPUB file. It may be corrupted or use an unsupported format.';
}
