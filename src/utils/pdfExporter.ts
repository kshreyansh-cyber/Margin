import {
  PDFDocument,
  StandardFonts,
  rgb,
  type PDFFont,
  type PDFPage,
  type RGB,
} from 'pdf-lib';
import type {
  ExportOptions,
  ExportType,
  GeneratedPdfResult,
  HighlightColor,
  HighlightWithBook,
} from '../types';
import { formatEpubLocationLabel } from './epubEngine';
import { formatShortDate } from './format';

const PAGE_WIDTH = 612; // US Letter width (pt)
const PAGE_HEIGHT = 792; // US Letter height (pt)
const MARGIN_X = 56;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN_X * 2;
const MARGIN_TOP_CONTENT = 66;
const MARGIN_BOTTOM = 62;
const HEADER_Y = PAGE_HEIGHT - 32;
const FOOTER_Y = 32;

const QUOTE_RAIL_WIDTH = 2.5;
const QUOTE_TEXT_INDENT = 15;
const QUOTE_TEXT_WIDTH = CONTENT_WIDTH - QUOTE_TEXT_INDENT - 4;
const QUOTE_FONT_SIZE = 11.2;
const QUOTE_LINE_HEIGHT = 16.8;
const META_FONT_SIZE = 8.4;
const META_LINE_HEIGHT = 11.8;

const COLOR_INK = rgb(0.094, 0.094, 0.106); // #18181B
const COLOR_SECONDARY = rgb(0.29, 0.29, 0.275); // #4A4A46
const COLOR_MUTED = rgb(0.45, 0.45, 0.427); // #73736D
const COLOR_ACCENT = rgb(0.118, 0.302, 0.231); // #1E4D3B
const COLOR_RULE = rgb(0.84, 0.84, 0.815); // #D6D6D0
const COLOR_RULE_SOFT = rgb(0.905, 0.905, 0.885); // #E7E7E2
const COLOR_META_BG = rgb(0.968, 0.968, 0.958); // #F7F7F4

const HIGHLIGHT_SWATCH_RGB: Record<HighlightColor, RGB> = {
  yellow: rgb(0.835, 0.665, 0.095), // warm archival yellow
  green: rgb(0.22, 0.535, 0.335), // sage green
  blue: rgb(0.215, 0.46, 0.705), // slate blue
  pink: rgb(0.735, 0.34, 0.475), // dusty rose
};

const COMMON_SUBSTITUTIONS: Record<string, string> = {
  '\u200B': '',
  '\u200C': '',
  '\u200D': '',
  '\uFEFF': '',
  '\u00A0': ' ',
  '\uFB00': 'ff',
  '\uFB01': 'fi',
  '\uFB02': 'fl',
  '\uFB03': 'ffi',
  '\uFB04': 'ffl',
  '\u2192': '->',
  '\u2190': '<-',
  '\u2194': '<->',
  '\u21D2': '=>',
  '\u2265': '>=',
  '\u2264': '<=',
  '\u2260': '!=',
  '\u2248': '~=',
  '\u2212': '-',
  '\u2010': '-',
  '\u2011': '-',
  '\u2012': '-',
  '\u2015': '—',
  '\u2022': '·',
  '\u2023': '>',
  '\u25AA': '·',
  '\u2713': '[x]',
  '\u2714': '[x]',
  '\u2717': '[ ]',
};

export interface ParsedChapterHeading {
  kicker: string;
  title: string;
  numericOrder: number | null;
}

export interface QuoteChapterGroup {
  chapterTitle: string;
  isUnassigned: boolean;
  quotes: HighlightWithBook[];
  earliestPage: number;
  chapterOrder: number | null;
  displayKicker: string;
  displayTitle: string;
}

const ROMAN_VALUES: Record<string, number> = {
  I: 1,
  V: 5,
  X: 10,
  L: 50,
  C: 100,
  D: 500,
  M: 1000,
};

function parseRomanNumeral(raw: string): number | null {
  const upper = raw.trim().toUpperCase();
  if (!upper || !/^[IVXLCDM]+$/.test(upper)) return null;
  let total = 0;
  for (let i = 0; i < upper.length; i += 1) {
    const current = ROMAN_VALUES[upper[i]];
    const next = ROMAN_VALUES[upper[i + 1]] ?? 0;
    if (current < next) {
      total -= current;
    } else {
      total += current;
    }
  }
  return total > 0 ? total : null;
}

function parseChapterNumberToken(token: string): number | null {
  if (/^\d+$/.test(token)) {
    const n = Number.parseInt(token, 10);
    return Number.isFinite(n) ? n : null;
  }
  return parseRomanNumeral(token);
}

/**
 * Splits headings like "Chapter 2: Hope" into a clean kicker ("CHAPTER 2")
 * and display title ("Hope") without inventing or rewriting chapter names.
 */
export function parseChapterHeading(rawTitle: string): ParsedChapterHeading {
  const trimmed = rawTitle.trim();
  if (!trimmed) {
    return { kicker: 'CHAPTER', title: 'Untitled', numericOrder: null };
  }

  // Pattern 1: "Chapter 2: Title", "Ch. 10 - Title", "Part II: Title", "Section 3. Title"
  const labeledWithTitle = trimmed.match(
    /^(chapter|ch\.?|part|section)\s+(\d+|[IVXLCDM]+)\s*[:.\-–—]\s*(.+)$/i,
  );
  if (labeledWithTitle) {
    const labelWord = labeledWithTitle[1].replace(/\.$/, '').toUpperCase();
    const kickerWord = labelWord === 'CH' ? 'CHAPTER' : labelWord;
    const token = labeledWithTitle[2];
    const bodyTitle = labeledWithTitle[3].trim();
    return {
      kicker: `${kickerWord} ${token.toUpperCase()}`,
      title: bodyTitle || trimmed,
      numericOrder: parseChapterNumberToken(token),
    };
  }

  // Pattern 2: "Chapter 2" / "Part IV" (number only)
  const labeledOnly = trimmed.match(/^(chapter|ch\.?|part|section)\s+(\d+|[IVXLCDM]+)$/i);
  if (labeledOnly) {
    const labelWord = labeledOnly[1].replace(/\.$/, '').toUpperCase();
    const kickerWord = labelWord === 'CH' ? 'CHAPTER' : labelWord;
    const token = labeledOnly[2];
    return {
      kicker: kickerWord,
      title: trimmed,
      numericOrder: parseChapterNumberToken(token),
    };
  }

  // Pattern 3: "1. Title" / "10: Title" / "2 - Title"
  const numericPrefix = trimmed.match(/^(\d{1,3})\s*[:.\-–—]\s+(.+)$/);
  if (numericPrefix) {
    const num = Number.parseInt(numericPrefix[1], 10);
    return {
      kicker: `CHAPTER ${num}`,
      title: numericPrefix[2].trim(),
      numericOrder: Number.isFinite(num) ? num : null,
    };
  }

  return {
    kicker: 'CHAPTER',
    title: trimmed,
    numericOrder: null,
  };
}

export function sanitizeTextForPdf(
  input: string,
  font: PDFFont,
): { text: string; substituted: boolean } {
  let substituted = false;
  let normalized = '';

  for (const ch of input) {
    if (ch === '\r') continue;
    if (ch === '\n' || ch === '\t') {
      normalized += ch === '\t' ? ' ' : '\n';
      continue;
    }

    if (Object.prototype.hasOwnProperty.call(COMMON_SUBSTITUTIONS, ch)) {
      const replacement = COMMON_SUBSTITUTIONS[ch];
      normalized += replacement;
      if (replacement !== ch && ch !== '\u00A0' && ch !== '\u200B') {
        substituted = true;
      }
      continue;
    }

    try {
      font.encodeText(ch);
      normalized += ch;
    } catch {
      normalized += '?';
      substituted = true;
    }
  }

  return { text: normalized, substituted };
}

export function wrapTextToLines(
  text: string,
  font: PDFFont,
  fontSize: number,
  maxWidth: number,
): string[] {
  const paragraphs = text.split('\n');
  const lines: string[] = [];

  const splitLongWord = (word: string): string[] => {
    const chunks: string[] = [];
    let current = '';
    for (const ch of word) {
      const candidate = current + ch;
      if (current && font.widthOfTextAtSize(candidate, fontSize) > maxWidth) {
        chunks.push(current);
        current = ch;
      } else {
        current = candidate;
      }
    }
    if (current) chunks.push(current);
    return chunks;
  };

  for (const paragraph of paragraphs) {
    const trimmed = paragraph.trim();
    if (!trimmed) {
      if (lines.length > 0 && lines[lines.length - 1] !== '') {
        lines.push('');
      }
      continue;
    }

    const words = trimmed.split(/\s+/);
    let currentLine = '';

    for (const rawWord of words) {
      if (font.widthOfTextAtSize(rawWord, fontSize) > maxWidth) {
        if (currentLine) {
          lines.push(currentLine);
          currentLine = '';
        }
        const parts = splitLongWord(rawWord);
        for (let i = 0; i < parts.length; i += 1) {
          if (i < parts.length - 1) {
            lines.push(parts[i]);
          } else {
            currentLine = parts[i];
          }
        }
        continue;
      }

      const candidate = currentLine ? `${currentLine} ${rawWord}` : rawWord;
      if (currentLine && font.widthOfTextAtSize(candidate, fontSize) > maxWidth) {
        lines.push(currentLine);
        currentLine = rawWord;
      } else {
        currentLine = candidate;
      }
    }

    if (currentLine) {
      lines.push(currentLine);
    }
  }

  return lines.length > 0 ? lines : [''];
}

function truncateTextToWidth(
  text: string,
  font: PDFFont,
  fontSize: number,
  maxWidth: number,
): string {
  if (font.widthOfTextAtSize(text, fontSize) <= maxWidth) return text;
  const ellipsis = '…';
  let result = text;
  while (result.length > 1) {
    result = result.slice(0, -1).trimEnd();
    const candidate = `${result}${ellipsis}`;
    if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
      return candidate;
    }
  }
  return ellipsis;
}

function isEpubQuote(quote: HighlightWithBook): boolean {
  return quote.sourceFormat === 'epub' || Boolean(quote.epubCfi);
}

export function sortQuotesByReadingOrder(
  quotes: HighlightWithBook[],
): HighlightWithBook[] {
  return [...quotes].sort((a, b) => {
    const aEpub = isEpubQuote(a);
    const bEpub = isEpubQuote(b);

    if (a.bookId === b.bookId) {
      if (aEpub && bEpub) {
        const orderA =
          typeof a.chapterOrder === 'number' && Number.isFinite(a.chapterOrder)
            ? a.chapterOrder
            : Number.MAX_SAFE_INTEGER;
        const orderB =
          typeof b.chapterOrder === 'number' && Number.isFinite(b.chapterOrder)
            ? b.chapterOrder
            : Number.MAX_SAFE_INTEGER;
        if (orderA !== orderB) return orderA - orderB;

        const spineA =
          typeof a.spineIndex === 'number' && Number.isFinite(a.spineIndex)
            ? a.spineIndex
            : Number.MAX_SAFE_INTEGER;
        const spineB =
          typeof b.spineIndex === 'number' && Number.isFinite(b.spineIndex)
            ? b.spineIndex
            : Number.MAX_SAFE_INTEGER;
        if (spineA !== spineB) return spineA - spineB;

        return Date.parse(a.createdAt) - Date.parse(b.createdAt);
      }

      if (!aEpub && !bEpub && a.pageNumber !== b.pageNumber) {
        return a.pageNumber - b.pageNumber;
      }
    }

    if (!aEpub && !bEpub && a.pageNumber !== b.pageNumber) {
      return a.pageNumber - b.pageNumber;
    }

    if (aEpub && bEpub) {
      const spineA =
        typeof a.spineIndex === 'number' && Number.isFinite(a.spineIndex)
          ? a.spineIndex
          : Number.MAX_SAFE_INTEGER;
      const spineB =
        typeof b.spineIndex === 'number' && Number.isFinite(b.spineIndex)
          ? b.spineIndex
          : Number.MAX_SAFE_INTEGER;
      if (spineA !== spineB) return spineA - spineB;
    }

    return Date.parse(a.createdAt) - Date.parse(b.createdAt);
  });
}

export function hasReliableChapterInfo(quotes: HighlightWithBook[]): boolean {
  return quotes.some(
    (q) =>
      typeof q.chapter === 'string' &&
      q.chapter.trim().length > 0 &&
      q.chapter.trim().toLowerCase() !== 'unassigned',
  );
}

/**
 * Groups quotes by real chapter metadata and sorts chapters in natural reading order:
 * 1) Explicit PDF outline order (`chapterOrder`) when available on both groups
 * 2) Parsed numeric chapter order (so Chapter 2 precedes Chapter 10 even if pages tie)
 * 3) Earliest highlighted page number
 * 4) Numeric-aware localeCompare fallback
 * Unassigned quotes are always placed last under "Unassigned Quotes".
 */
export function groupQuotesByChapter(
  quotes: HighlightWithBook[],
): QuoteChapterGroup[] {
  const assignedMap = new Map<string, HighlightWithBook[]>();
  const unassigned: HighlightWithBook[] = [];

  for (const quote of quotes) {
    const rawChapter = quote.chapter?.trim() ?? '';
    if (!rawChapter || rawChapter.toLowerCase() === 'unassigned') {
      unassigned.push(quote);
    } else {
      const existing = assignedMap.get(rawChapter) ?? [];
      existing.push(quote);
      assignedMap.set(rawChapter, existing);
    }
  }

  const parsedMap = new Map<string, ParsedChapterHeading>();

  const groups: QuoteChapterGroup[] = Array.from(assignedMap.entries()).map(
    ([chapterTitle, items]) => {
      const ordered = sortQuotesByReadingOrder(items);
      const parsed = parseChapterHeading(chapterTitle);
      parsedMap.set(chapterTitle, parsed);

      const explicitOrders = items
        .map((q) => q.chapterOrder)
        .filter((val): val is number => typeof val === 'number' && Number.isFinite(val));
      const minExplicitOrder =
        explicitOrders.length > 0 ? Math.min(...explicitOrders) : null;

      return {
        chapterTitle,
        isUnassigned: false,
        quotes: ordered,
        earliestPage: ordered[0]?.pageNumber ?? 0,
        chapterOrder: minExplicitOrder,
        displayKicker: parsed.kicker,
        displayTitle: parsed.title,
      };
    },
  );

  groups.sort((a, b) => {
    if (a.chapterOrder !== null && b.chapterOrder !== null && a.chapterOrder !== b.chapterOrder) {
      return a.chapterOrder - b.chapterOrder;
    }
    const aHasPages = a.quotes.some((q) => !isEpubQuote(q) && q.pageNumber > 0);
    const bHasPages = b.quotes.some((q) => !isEpubQuote(q) && q.pageNumber > 0);
    if (aHasPages && bHasPages && a.earliestPage !== b.earliestPage) {
      return a.earliestPage - b.earliestPage;
    }
    const spineValuesA = a.quotes
      .map((q) => q.spineIndex)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    const spineValuesB = b.quotes
      .map((q) => q.spineIndex)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    if (spineValuesA.length > 0 && spineValuesB.length > 0) {
      const minSpineA = Math.min(...spineValuesA);
      const minSpineB = Math.min(...spineValuesB);
      if (minSpineA !== minSpineB) return minSpineA - minSpineB;
    }
    const numA = parsedMap.get(a.chapterTitle)?.numericOrder ?? null;
    const numB = parsedMap.get(b.chapterTitle)?.numericOrder ?? null;
    if (numA !== null && numB !== null && numA !== numB) {
      return numA - numB;
    }
    return a.chapterTitle.localeCompare(b.chapterTitle, undefined, {
      numeric: true,
      sensitivity: 'base',
    });
  });

  if (unassigned.length > 0) {
    const orderedUnassigned = sortQuotesByReadingOrder(unassigned);
    groups.push({
      chapterTitle: 'Unassigned Quotes',
      isUnassigned: true,
      quotes: orderedUnassigned,
      earliestPage: orderedUnassigned[0]?.pageNumber ?? 0,
      chapterOrder: null,
      displayKicker: 'WITHOUT CHAPTER METADATA',
      displayTitle: 'Unassigned Quotes',
    });
  }

  return groups;
}

export function buildExportFilename(
  baseTitle: string,
  exportType: ExportType,
  date = new Date(),
): string {
  const safeBase = baseTitle
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\/\\:*?"<>|\x00-\x1F]+/g, ' ')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60);

  const datePart = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(
    2,
    '0',
  )}-${String(date.getDate()).padStart(2, '0')}`;

  const suffix =
    exportType === 'chapter' ? '-by-chapter' : exportType === 'single' ? '-quote' : '';
  const nameCore = safeBase || 'reading-notes';

  return `MARGIN-${nameCore}${suffix}-${datePart}.pdf`;
}

function formatQuoteMetaLine(
  quote: HighlightWithBook,
  options: ExportOptions,
  includeChapterInline: boolean,
): string {
  const parts: string[] = [];
  const epub = isEpubQuote(quote);

  if (options.includePageNumbers) {
    if (epub) {
      const locLabel =
        quote.locationLabel ||
        formatEpubLocationLabel(quote.chapter, quote.spineIndex);
      if (
        includeChapterInline ||
        locLabel.toLowerCase() !== (quote.chapter || '').trim().toLowerCase()
      ) {
        parts.push(`EPUB · ${locLabel}`);
      } else {
        parts.push('EPUB');
      }
    } else if (quote.pageNumber > 0) {
      parts.push(`Page ${quote.pageNumber}`);
    }
  }
  if (options.includeSourceBook && quote.bookTitle) {
    parts.push(quote.bookTitle);
  }
  if (
    !epub &&
    includeChapterInline &&
    options.includeChapters &&
    quote.chapter &&
    quote.chapter.trim().toLowerCase() !== 'unassigned'
  ) {
    parts.push(quote.chapter.trim());
  }
  if (options.includeDates) {
    parts.push(formatShortDate(quote.createdAt));
  }
  return parts.join('  ·  ');
}

interface PageMetaInfo {
  isCoverLike: boolean;
  runningRight: string;
  chapterLabels?: string[];
}

export async function generateQuotesPdf(
  quotes: HighlightWithBook[],
  options: ExportOptions,
  exportType: ExportType,
): Promise<GeneratedPdfResult> {
  if (!quotes || quotes.length === 0) {
    throw new Error('Select at least one saved quote to generate a PDF.');
  }

  const now = new Date();
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(options.title.trim() || 'MARGIN Reading Notes');
  pdfDoc.setCreator('MARGIN');
  pdfDoc.setProducer('MARGIN PDF Export Engine');
  pdfDoc.setCreationDate(now);
  pdfDoc.setModificationDate(now);

  const fontSerif = await pdfDoc.embedFont(StandardFonts.TimesRoman);
  const fontSerifItalic = await pdfDoc.embedFont(StandardFonts.TimesRomanItalic);
  const fontSans = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontSansBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  let hadSubstitutedChars = false;
  const clean = (raw: string, font: PDFFont): string => {
    const res = sanitizeTextForPdf(raw, font);
    if (res.substituted) hadSubstitutedChars = true;
    return res.text;
  };

  const exportTitle = options.title.trim() || 'Reading Notes';
  const distinctBooks = new Set(quotes.map((q) => q.bookId)).size;
  const isSingleCompactMode = exportType === 'single' && quotes.length === 1;

  const shouldGroupByChapter =
    !isSingleCompactMode && Boolean(options.groupByChapter);
  const chapterGroups = shouldGroupByChapter ? groupQuotesByChapter(quotes) : [];
  const showTocOnCover =
    shouldGroupByChapter &&
    options.includeChapters &&
    chapterGroups.length > 0;

  // Per-page header/footer metadata tracked alongside PDFPage insertion order
  const pageMeta = new WeakMap<PDFPage, PageMetaInfo>();
  const registerPage = (p: PDFPage, info: PageMetaInfo) => {
    pageMeta.set(p, info);
  };
  const recordChapterOnPage = (p: PDFPage, chapterLabel: string) => {
    if (!chapterLabel) return;
    const existing = pageMeta.get(p);
    if (!existing) {
      pageMeta.set(p, {
        isCoverLike: false,
        runningRight: chapterLabel,
        chapterLabels: [chapterLabel],
      });
      return;
    }
    const labels = existing.chapterLabels
      ? [...existing.chapterLabels]
      : existing.runningRight
        ? [existing.runningRight]
        : [];
    if (!labels.includes(chapterLabel)) {
      labels.push(chapterLabel);
    }
    existing.chapterLabels = labels;
    existing.runningRight =
      labels.length === 1
        ? labels[0]
        : `${labels[0]} — ${labels[labels.length - 1]}`;
  };

  const prepareQuoteLayout = (
    quote: HighlightWithBook,
    includeChapterInline: boolean,
  ) => {
    const rawBody = quote.selectedText || quote.quoteText || '';
    const wrappedQuote = wrapTextToLines(
      `“${clean(rawBody, fontSerif)}”`,
      fontSerif,
      QUOTE_FONT_SIZE,
      QUOTE_TEXT_WIDTH,
    );

    const metaText = formatQuoteMetaLine(quote, options, includeChapterInline);
    const metaLines = metaText
      ? wrapTextToLines(
          clean(metaText, fontSans),
          fontSans,
          META_FONT_SIZE,
          QUOTE_TEXT_WIDTH,
        )
      : [];

    const hasMeta = metaLines.length > 0;
    const firstChunkLines = Math.min(2, wrappedQuote.length);
    const minStartHeight =
      firstChunkLines * QUOTE_LINE_HEIGHT +
      (hasMeta && wrappedQuote.length <= 2 ? 8 + metaLines.length * META_LINE_HEIGHT : 0) +
      10;

    return { wrappedQuote, metaLines, hasMeta, minStartHeight };
  };

  const drawQuoteBlockOnPage = (
    state: { page: PDFPage; y: number; runningRight: string },
    quote: HighlightWithBook,
    includeChapterInline: boolean,
    isLastInSection: boolean,
  ) => {
    const railColor =
      HIGHLIGHT_SWATCH_RGB[quote.color] ?? HIGHLIGHT_SWATCH_RGB.yellow;
    const { wrappedQuote, metaLines, hasMeta, minStartHeight } =
      prepareQuoteLayout(quote, includeChapterInline);

    if (state.y - minStartHeight < MARGIN_BOTTOM) {
      state.page = pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
      registerPage(state.page, {
        isCoverLike: false,
        runningRight: state.runningRight,
      });
      state.y = PAGE_HEIGHT - MARGIN_TOP_CONTENT;
    }

    // Stream quote prose while continuously painting the thin left highlight stripe
    let segmentTopY = state.y + QUOTE_FONT_SIZE - 2;
    let segmentBottomY = state.y;

    const flushRailSegment = () => {
      const height = segmentTopY - segmentBottomY;
      if (height > 2) {
        state.page.drawRectangle({
          x: MARGIN_X,
          y: segmentBottomY,
          width: QUOTE_RAIL_WIDTH,
          height,
          color: railColor,
        });
      }
    };

    for (let i = 0; i < wrappedQuote.length; i += 1) {
      const line = wrappedQuote[i];
      if (state.y - QUOTE_LINE_HEIGHT < MARGIN_BOTTOM) {
        flushRailSegment();
        state.page = pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
        registerPage(state.page, {
          isCoverLike: false,
          runningRight: state.runningRight,
        });
        state.y = PAGE_HEIGHT - MARGIN_TOP_CONTENT;
        segmentTopY = state.y + QUOTE_FONT_SIZE - 2;
        segmentBottomY = state.y;
      }

      if (line) {
        state.page.drawText(line, {
          x: MARGIN_X + QUOTE_TEXT_INDENT,
          y: state.y,
          size: QUOTE_FONT_SIZE,
          font: fontSerif,
          color: COLOR_INK,
        });
      }
      segmentBottomY = state.y - 3;
      state.y -= QUOTE_LINE_HEIGHT;
    }

    // Metadata sits right beneath the quote prose inside the same color rail
    if (hasMeta) {
      const metaNeeded = 6 + metaLines.length * META_LINE_HEIGHT;
      if (state.y - metaNeeded < MARGIN_BOTTOM) {
        flushRailSegment();
        state.page = pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
        registerPage(state.page, {
          isCoverLike: false,
          runningRight: state.runningRight,
        });
        state.y = PAGE_HEIGHT - MARGIN_TOP_CONTENT;
        segmentTopY = state.y + META_FONT_SIZE;
        segmentBottomY = state.y;
      } else {
        state.y -= 5;
      }

      for (const mLine of metaLines) {
        state.page.drawText(mLine, {
          x: MARGIN_X + QUOTE_TEXT_INDENT,
          y: state.y,
          size: META_FONT_SIZE,
          font: fontSans,
          color: COLOR_MUTED,
        });
        segmentBottomY = state.y - 2;
        state.y -= META_LINE_HEIGHT;
      }
    }

    flushRailSegment();

    // Calm vertical breathing room & subtle hairline separator between quotes
    if (!isLastInSection) {
      state.y -= 13;
      if (state.y - 18 >= MARGIN_BOTTOM) {
        state.page.drawLine({
          start: { x: MARGIN_X, y: state.y },
          end: { x: PAGE_WIDTH - MARGIN_X, y: state.y },
          thickness: 0.45,
          color: COLOR_RULE_SOFT,
        });
        state.y -= 20;
      } else {
        state.y -= 8;
      }
    } else {
      state.y -= 16;
    }
  };

  if (isSingleCompactMode) {
    // ── Compact Single-Quote Export (no wasted cover page) ───────────────────
    const quote = quotes[0];
    const page = pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
    registerPage(page, { isCoverLike: false, runningRight: '' });

    // Top Forest Ink accent bar
    page.drawRectangle({
      x: 0,
      y: PAGE_HEIGHT - 4,
      width: PAGE_WIDTH,
      height: 4,
      color: COLOR_ACCENT,
    });

    let y = PAGE_HEIGHT - 54;
    page.drawText('M A R G I N', {
      x: MARGIN_X,
      y,
      size: 11,
      font: fontSansBold,
      color: COLOR_ACCENT,
    });

    const rightTag = 'Read. Reflect. Remember.';
    const rightTagW = fontSerifItalic.widthOfTextAtSize(rightTag, 10);
    page.drawText(rightTag, {
      x: PAGE_WIDTH - MARGIN_X - rightTagW,
      y,
      size: 10,
      font: fontSerifItalic,
      color: COLOR_MUTED,
    });

    y -= 14;
    page.drawLine({
      start: { x: MARGIN_X, y },
      end: { x: PAGE_WIDTH - MARGIN_X, y },
      thickness: 0.65,
      color: COLOR_RULE,
    });

    y -= 28;
    page.drawText('SAVED HIGHLIGHT', {
      x: MARGIN_X,
      y,
      size: 7.5,
      font: fontSansBold,
      color: COLOR_MUTED,
    });

    const dateLabel = clean(formatShortDate(now.toISOString()), fontSans);
    const dateLabelW = fontSans.widthOfTextAtSize(dateLabel, 8.2);
    page.drawText(dateLabel, {
      x: PAGE_WIDTH - MARGIN_X - dateLabelW,
      y,
      size: 8.2,
      font: fontSans,
      color: COLOR_MUTED,
    });

    y -= 24;
    const titleLines = wrapTextToLines(
      clean(exportTitle, fontSerif),
      fontSerif,
      19,
      CONTENT_WIDTH,
    );
    for (const line of titleLines.slice(0, 3)) {
      page.drawText(line, {
        x: MARGIN_X,
        y,
        size: 19,
        font: fontSerif,
        color: COLOR_INK,
      });
      y -= 24;
    }

    if (
      options.includeChapters &&
      quote.chapter &&
      quote.chapter.trim().toLowerCase() !== 'unassigned'
    ) {
      y -= 2;
      const parsed = parseChapterHeading(quote.chapter);
      const chapterLine =
        parsed.kicker === 'CHAPTER'
          ? parsed.title
          : `${parsed.kicker}  ·  ${parsed.title}`;
      page.drawText(
        truncateTextToWidth(
          clean(chapterLine, fontSans),
          fontSans,
          9.2,
          CONTENT_WIDTH,
        ),
        {
          x: MARGIN_X,
          y,
          size: 9.2,
          font: fontSans,
          color: COLOR_ACCENT,
        },
      );
      y -= 16;
    }

    y -= 10;
    page.drawLine({
      start: { x: MARGIN_X, y },
      end: { x: PAGE_WIDTH - MARGIN_X, y },
      thickness: 0.5,
      color: COLOR_RULE_SOFT,
    });
    y -= 26;

    const state = { page, y, runningRight: '' };
    drawQuoteBlockOnPage(state, quote, false, true);
  } else {
    // ── Editorial Cover + Real Contents Table ────────────────────────────────
    const coverPage = pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
    registerPage(coverPage, { isCoverLike: true, runningRight: '' });

    // Top Forest Ink accent bar
    coverPage.drawRectangle({
      x: 0,
      y: PAGE_HEIGHT - 4,
      width: PAGE_WIDTH,
      height: 4,
      color: COLOR_ACCENT,
    });

    let cy = PAGE_HEIGHT - 56;
    coverPage.drawText('M A R G I N', {
      x: MARGIN_X,
      y: cy,
      size: 11.5,
      font: fontSansBold,
      color: COLOR_ACCENT,
    });
    const motto = 'Read. Reflect. Remember.';
    const mottoW = fontSerifItalic.widthOfTextAtSize(motto, 10.5);
    coverPage.drawText(motto, {
      x: PAGE_WIDTH - MARGIN_X - mottoW,
      y: cy,
      size: 10.5,
      font: fontSerifItalic,
      color: COLOR_MUTED,
    });

    cy -= 15;
    coverPage.drawLine({
      start: { x: MARGIN_X, y: cy },
      end: { x: PAGE_WIDTH - MARGIN_X, y: cy },
      thickness: 0.65,
      color: COLOR_RULE,
    });

    cy -= 38;
    const coverKicker = options.subtitle
      ? clean(options.subtitle.toUpperCase(), fontSansBold)
      : 'READING NOTES';
    coverPage.drawText(
      truncateTextToWidth(coverKicker, fontSansBold, 8, CONTENT_WIDTH),
      {
        x: MARGIN_X,
        y: cy,
        size: 8,
        font: fontSansBold,
        color: COLOR_ACCENT,
      },
    );

    cy -= 34;
    const titleText = clean(exportTitle, fontSerif);
    const titleSize = titleText.length > 48 ? 24 : 28;
    const titleLeading = titleSize + 7;
    const titleLines = wrapTextToLines(
      titleText,
      fontSerif,
      titleSize,
      CONTENT_WIDTH,
    );
    for (const line of titleLines.slice(0, 4)) {
      coverPage.drawText(line, {
        x: MARGIN_X,
        y: cy,
        size: titleSize,
        font: fontSerif,
        color: COLOR_INK,
      });
      cy -= titleLeading;
    }

    // Compact horizontal metadata strip directly under the title
    cy -= 12;
    const stripHeight = 52;
    const stripY = cy - stripHeight;
    coverPage.drawRectangle({
      x: MARGIN_X,
      y: stripY,
      width: CONTENT_WIDTH,
      height: stripHeight,
      color: COLOR_META_BG,
    });
    coverPage.drawLine({
      start: { x: MARGIN_X, y: cy },
      end: { x: PAGE_WIDTH - MARGIN_X, y: cy },
      thickness: 0.55,
      color: COLOR_RULE,
    });
    coverPage.drawLine({
      start: { x: MARGIN_X, y: stripY },
      end: { x: PAGE_WIDTH - MARGIN_X, y: stripY },
      thickness: 0.55,
      color: COLOR_RULE,
    });

    const assignedChaptersCount = chapterGroups.filter((g) => !g.isUnassigned).length;
    const stats: Array<{ label: string; value: string }> = [
      { label: 'EXPORT DATE', value: formatShortDate(now.toISOString()) },
      {
        label: 'TOTAL QUOTES',
        value: `${quotes.length} ${quotes.length === 1 ? 'quote' : 'quotes'}`,
      },
      {
        label: 'SOURCE BOOKS',
        value: `${distinctBooks} ${distinctBooks === 1 ? 'book' : 'books'}`,
      },
    ];
    if (showTocOnCover && assignedChaptersCount > 0) {
      stats.push({
        label: 'CHAPTERS',
        value: `${assignedChaptersCount} ${
          assignedChaptersCount === 1 ? 'chapter' : 'chapters'
        }`,
      });
    }

    const colW = CONTENT_WIDTH / stats.length;
    stats.forEach((stat, idx) => {
      const sx = MARGIN_X + idx * colW + 14;
      if (idx > 0) {
        coverPage.drawLine({
          start: { x: MARGIN_X + idx * colW, y: stripY + 10 },
          end: { x: MARGIN_X + idx * colW, y: cy - 10 },
          thickness: 0.45,
          color: COLOR_RULE,
        });
      }
      coverPage.drawText(stat.label, {
        x: sx,
        y: cy - 19,
        size: 6.8,
        font: fontSansBold,
        color: COLOR_MUTED,
      });
      coverPage.drawText(
        truncateTextToWidth(clean(stat.value, fontSansBold), fontSansBold, 10.2, colW - 22),
        {
          x: sx,
          y: cy - 36,
          size: 10.2,
          font: fontSansBold,
          color: COLOR_INK,
        },
      );
    });

    cy = stripY - 34;

    // Reserve exact Table of Contents slots across cover (+ continuation TOC pages if huge)
    interface TocSlot {
      page: PDFPage;
      y: number;
      groupIndex: number;
    }
    const tocSlots: TocSlot[] = [];

    if (showTocOnCover) {
      const tocRowHeight = 24;
      const tocBottomLimit = FOOTER_Y + 38;

      let tocPage: PDFPage = coverPage;
      let ty = cy;

      const drawTocHeading = (target: PDFPage, yPos: number, isContinued: boolean) => {
        target.drawText(isContinued ? 'CONTENTS (CONTINUED)' : 'CONTENTS', {
          x: MARGIN_X,
          y: yPos,
          size: 8,
          font: fontSansBold,
          color: COLOR_MUTED,
        });
        target.drawLine({
          start: { x: MARGIN_X, y: yPos - 8 },
          end: { x: PAGE_WIDTH - MARGIN_X, y: yPos - 8 },
          thickness: 0.65,
          color: COLOR_RULE,
        });
        return yPos - 26;
      };

      ty = drawTocHeading(tocPage, ty, false);

      chapterGroups.forEach((_, idx) => {
        if (ty < tocBottomLimit) {
          tocPage = pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
          registerPage(tocPage, { isCoverLike: true, runningRight: '' });
          tocPage.drawRectangle({
            x: 0,
            y: PAGE_HEIGHT - 4,
            width: PAGE_WIDTH,
            height: 4,
            color: COLOR_ACCENT,
          });
          ty = drawTocHeading(tocPage, PAGE_HEIGHT - 64, true);
        }
        tocSlots.push({ page: tocPage, y: ty, groupIndex: idx });
        ty -= tocRowHeight;
      });
    } else {
      // Compact non-chapter overview list of included books when no chapter outline exists
      const bookCounts = new Map<string, { title: string; count: number }>();
      for (const q of quotes) {
        const prev = bookCounts.get(q.bookId);
        if (prev) prev.count += 1;
        else bookCounts.set(q.bookId, { title: q.bookTitle, count: 1 });
      }
      const booksSummary = Array.from(bookCounts.values()).slice(0, 12);

      if (booksSummary.length > 0) {
        coverPage.drawText('INCLUDED SOURCES', {
          x: MARGIN_X,
          y: cy,
          size: 8,
          font: fontSansBold,
          color: COLOR_MUTED,
        });
        coverPage.drawLine({
          start: { x: MARGIN_X, y: cy - 8 },
          end: { x: PAGE_WIDTH - MARGIN_X, y: cy - 8 },
          thickness: 0.65,
          color: COLOR_RULE,
        });
        cy -= 26;
        for (const entry of booksSummary) {
          if (cy < FOOTER_Y + 46) break;
          const label = truncateTextToWidth(
            clean(entry.title, fontSerif),
            fontSerif,
            11,
            CONTENT_WIDTH - 90,
          );
          coverPage.drawText(label, {
            x: MARGIN_X,
            y: cy,
            size: 11,
            font: fontSerif,
            color: COLOR_INK,
          });
          const countText = `${entry.count} ${
            entry.count === 1 ? 'quote' : 'quotes'
          }`;
          const countW = fontSans.widthOfTextAtSize(countText, 8.8);
          coverPage.drawText(countText, {
            x: PAGE_WIDTH - MARGIN_X - countW,
            y: cy + 1,
            size: 8.8,
            font: fontSans,
            color: COLOR_MUTED,
          });
          coverPage.drawLine({
            start: { x: MARGIN_X, y: cy - 8 },
            end: { x: PAGE_WIDTH - MARGIN_X, y: cy - 8 },
            thickness: 0.35,
            color: COLOR_RULE_SOFT,
          });
          cy -= 24;
        }

        if (!shouldGroupByChapter) {
          cy -= 8;
          coverPage.drawText(
            'Organized in original reading order by page number.',
            {
              x: MARGIN_X,
              y: Math.max(cy, FOOTER_Y + 34),
              size: 9,
              font: fontSerifItalic,
              color: COLOR_MUTED,
            },
          );
        }
      }
    }

    // ── Content Pages ───────────────────────────────────────────────────────
    const chapterStartPageNumbers: number[] = [];

    if (shouldGroupByChapter) {
      // Flow chapters continuously on shared pages to keep exported PDFs compact and save storage.
      const CHAPTER_HEADING_SIZE = 16.5;
      const CHAPTER_HEADING_LEADING = 21;
      const CHAPTER_KICKER_GAP = 20;
      const CHAPTER_RULE_BOTTOM_GAP = 18;
      const CHAPTER_CONTINUATION_GAP = 12;
      const pageTopY = PAGE_HEIGHT - MARGIN_TOP_CONTENT;

      const firstContentPage = pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
      const initialRunningLabel = options.includeChapters
        ? chapterGroups[0]?.displayTitle ?? options.subtitle ?? ''
        : options.subtitle || '';
      registerPage(firstContentPage, {
        isCoverLike: false,
        runningRight: initialRunningLabel,
        chapterLabels:
          options.includeChapters && chapterGroups[0]?.displayTitle
            ? [chapterGroups[0].displayTitle]
            : undefined,
      });

      const state = {
        page: firstContentPage,
        y: pageTopY,
        runningRight: initialRunningLabel,
      };

      chapterGroups.forEach((group, groupIndex) => {
        const runningLabel = options.includeChapters
          ? group.displayTitle
          : options.subtitle || '';
        state.runningRight = runningLabel;

        const isAtTopOfPage = state.y >= pageTopY - 1;
        const continuationGap =
          groupIndex > 0 && !isAtTopOfPage ? CHAPTER_CONTINUATION_GAP : 0;

        const headingLines = options.includeChapters
          ? wrapTextToLines(
              clean(group.displayTitle, fontSerif),
              fontSerif,
              CHAPTER_HEADING_SIZE,
              CONTENT_WIDTH,
            )
          : [];

        const firstQuote = group.quotes[0];
        const firstQuoteMinHeight = firstQuote
          ? prepareQuoteLayout(firstQuote, !options.includeChapters).minStartHeight
          : 0;

        const headingBlockHeight = options.includeChapters
          ? CHAPTER_KICKER_GAP +
            headingLines.length * CHAPTER_HEADING_LEADING +
            2 +
            CHAPTER_RULE_BOTTOM_GAP
          : 0;

        // Keep each chapter heading paired with the start of its first quote (no orphan headings).
        const requiredSpace =
          continuationGap + headingBlockHeight + firstQuoteMinHeight;

        if (!isAtTopOfPage && state.y - requiredSpace < MARGIN_BOTTOM) {
          state.page = pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
          registerPage(state.page, {
            isCoverLike: false,
            runningRight: runningLabel,
            chapterLabels:
              options.includeChapters && runningLabel ? [runningLabel] : undefined,
          });
          state.y = pageTopY;
        } else if (continuationGap > 0) {
          state.y -= continuationGap;
        }

        const startPageNumber = pdfDoc.getPageCount();
        chapterStartPageNumbers[groupIndex] = startPageNumber;

        if (options.includeChapters && runningLabel) {
          recordChapterOnPage(state.page, runningLabel);
        }

        if (options.includeChapters) {
          // Chapter header block (kicker + compact serif heading + count + accent underline)
          state.page.drawText(clean(group.displayKicker, fontSansBold), {
            x: MARGIN_X,
            y: state.y,
            size: 7.8,
            font: fontSansBold,
            color: group.isUnassigned ? COLOR_MUTED : COLOR_ACCENT,
          });

          const countStr = `${group.quotes.length} ${
            group.quotes.length === 1 ? 'quote' : 'quotes'
          }`;
          const countW = fontSans.widthOfTextAtSize(countStr, 8.2);
          state.page.drawText(countStr, {
            x: PAGE_WIDTH - MARGIN_X - countW,
            y: state.y,
            size: 8.2,
            font: fontSans,
            color: COLOR_MUTED,
          });

          state.y -= CHAPTER_KICKER_GAP;

          for (const line of headingLines) {
            if (state.y - CHAPTER_HEADING_LEADING < MARGIN_BOTTOM) {
              state.page = pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
              registerPage(state.page, {
                isCoverLike: false,
                runningRight: runningLabel,
                chapterLabels: runningLabel ? [runningLabel] : undefined,
              });
              state.y = pageTopY;
            }
            state.page.drawText(line, {
              x: MARGIN_X,
              y: state.y,
              size: CHAPTER_HEADING_SIZE,
              font: fontSerif,
              color: group.isUnassigned ? COLOR_SECONDARY : COLOR_INK,
            });
            state.y -= CHAPTER_HEADING_LEADING;
          }

          state.y -= 2;
          state.page.drawLine({
            start: { x: MARGIN_X, y: state.y },
            end: { x: PAGE_WIDTH - MARGIN_X, y: state.y },
            thickness: 0.65,
            color: COLOR_RULE,
          });
          if (!group.isUnassigned) {
            state.page.drawRectangle({
              x: MARGIN_X,
              y: state.y - 0.75,
              width: 44,
              height: 1.8,
              color: COLOR_ACCENT,
            });
          }
          state.y -= CHAPTER_RULE_BOTTOM_GAP;
        }

        group.quotes.forEach((quote, idx) => {
          drawQuoteBlockOnPage(
            state,
            quote,
            !options.includeChapters,
            idx === group.quotes.length - 1,
          );
        });
      });

      // Populate exact starting PDF page numbers into the cover Contents table
      for (const slot of tocSlots) {
        const group = chapterGroups[slot.groupIndex];
        const startPageNum = chapterStartPageNumbers[slot.groupIndex];
        if (!group || !startPageNum) continue;

        const isUnassigned = group.isUnassigned;
        const pageNumText = String(startPageNum);
        const pageNumW = fontSansBold.widthOfTextAtSize(pageNumText, 9.5);
        const countLabel = `(${group.quotes.length})`;
        const countW = fontSans.widthOfTextAtSize(countLabel, 8.2);

        const labelMaxWidth = CONTENT_WIDTH - pageNumW - countW - 36;
        const fullLabel =
          !isUnassigned && group.displayKicker !== 'CHAPTER'
            ? `${group.displayKicker}: ${group.displayTitle}`
            : group.displayTitle;

        const displayStr = truncateTextToWidth(
          clean(fullLabel, isUnassigned ? fontSerifItalic : fontSerif),
          isUnassigned ? fontSerifItalic : fontSerif,
          10.6,
          labelMaxWidth,
        );

        slot.page.drawText(displayStr, {
          x: MARGIN_X,
          y: slot.y,
          size: 10.6,
          font: isUnassigned ? fontSerifItalic : fontSerif,
          color: isUnassigned ? COLOR_MUTED : COLOR_INK,
        });

        const labelW = (isUnassigned ? fontSerifItalic : fontSerif).widthOfTextAtSize(
          displayStr,
          10.6,
        );

        slot.page.drawText(countLabel, {
          x: MARGIN_X + labelW + 7,
          y: slot.y + 0.5,
          size: 8.2,
          font: fontSans,
          color: COLOR_MUTED,
        });

        const rightEdge = PAGE_WIDTH - MARGIN_X;
        slot.page.drawText(pageNumText, {
          x: rightEdge - pageNumW,
          y: slot.y + 0.3,
          size: 9.5,
          font: fontSansBold,
          color: isUnassigned ? COLOR_MUTED : COLOR_ACCENT,
        });

        slot.page.drawLine({
          start: { x: MARGIN_X, y: slot.y - 7.5 },
          end: { x: rightEdge, y: slot.y - 7.5 },
          thickness: 0.35,
          color: COLOR_RULE_SOFT,
        });
      }
    } else {
      // Non-grouped flat reading-order export
      const firstContentPage = pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
      const runningLabel = options.subtitle || '';
      registerPage(firstContentPage, {
        isCoverLike: false,
        runningRight: runningLabel,
      });

      const state = {
        page: firstContentPage,
        y: PAGE_HEIGHT - MARGIN_TOP_CONTENT,
        runningRight: runningLabel,
      };

      quotes.forEach((quote, idx) => {
        drawQuoteBlockOnPage(state, quote, true, idx === quotes.length - 1);
      });
    }
  }

  // ── Running Header & Footer Pass (exact "Page X of N") ────────────────────
  const allPages = pdfDoc.getPages();
  const totalPages = allPages.length;
  const headerLeft = truncateTextToWidth(
    clean(exportTitle, fontSans),
    fontSans,
    7.8,
    CONTENT_WIDTH * 0.48,
  );

  for (let i = 0; i < totalPages; i += 1) {
    const p = allPages[i];
    const meta = pageMeta.get(p) ?? { isCoverLike: false, runningRight: '' };

    if (!meta.isCoverLike && !isSingleCompactMode) {
      // Quiet running header on content pages
      p.drawText(headerLeft, {
        x: MARGIN_X,
        y: HEADER_Y,
        size: 7.8,
        font: fontSans,
        color: COLOR_MUTED,
      });
      if (meta.runningRight) {
        const rightText = truncateTextToWidth(
          clean(meta.runningRight, fontSans),
          fontSans,
          7.8,
          CONTENT_WIDTH * 0.48,
        );
        const rightW = fontSans.widthOfTextAtSize(rightText, 7.8);
        p.drawText(rightText, {
          x: PAGE_WIDTH - MARGIN_X - rightW,
          y: HEADER_Y,
          size: 7.8,
          font: fontSans,
          color: COLOR_MUTED,
        });
      }
      p.drawLine({
        start: { x: MARGIN_X, y: HEADER_Y - 7 },
        end: { x: PAGE_WIDTH - MARGIN_X, y: HEADER_Y - 7 },
        thickness: 0.4,
        color: COLOR_RULE_SOFT,
      });
    }

    // Footer rule & exact page numbering on every page
    p.drawLine({
      start: { x: MARGIN_X, y: FOOTER_Y + 13 },
      end: { x: PAGE_WIDTH - MARGIN_X, y: FOOTER_Y + 13 },
      thickness: 0.45,
      color: COLOR_RULE,
    });

    const footerLeft = meta.isCoverLike
      ? 'Compiled locally in MARGIN. Original library books are unchanged.'
      : 'MARGIN  ·  Read. Reflect. Remember.';
    p.drawText(footerLeft, {
      x: MARGIN_X,
      y: FOOTER_Y,
      size: 7.8,
      font: fontSans,
      color: COLOR_MUTED,
    });

    const pageLabel = `Page ${i + 1} of ${totalPages}`;
    const labelWidth = fontSans.widthOfTextAtSize(pageLabel, 7.8);
    p.drawText(pageLabel, {
      x: PAGE_WIDTH - MARGIN_X - labelWidth,
      y: FOOTER_Y,
      size: 7.8,
      font: fontSans,
      color: COLOR_MUTED,
    });
  }

  const bytes = await pdfDoc.save();
  const fileName = buildExportFilename(
    options.fileNameBase || exportTitle,
    exportType,
    now,
  );

  return {
    bytes,
    fileName,
    pageCount: totalPages,
    quoteCount: quotes.length,
    hadSubstitutedChars,
  };
}

export function downloadPdfBytes(bytes: Uint8Array, fileName: string): void {
  const safeCopy = new Uint8Array(bytes.byteLength);
  safeCopy.set(bytes);
  const blob = new Blob([safeCopy], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);

  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  // Release object URL after download initiation.
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1500);
}
