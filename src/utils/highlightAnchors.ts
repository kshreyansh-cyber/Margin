import type {
  HighlightPositionData,
  HighlightTextAnchor,
  NormalizedRect,
  OutlineChapterEntry,
} from '../types';
import type { PDFDocumentProxy } from 'pdfjs-dist';

const CONTEXT_LENGTH = 36;
const MIN_RECT_PX = 1.5;

export function normalizeSelectedText(raw: string): string {
  return raw
    .replace(/\r\n?/g, ' ')
    .replace(/[\t\u00A0]+/g, ' ')
    .replace(/\s*\n\s*/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function normalizeSearchText(raw: string): string {
  return normalizeSelectedText(raw).toLowerCase();
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

export function mergeLineRects(rects: NormalizedRect[]): NormalizedRect[] {
  if (rects.length <= 1) return rects;

  const sorted = [...rects].sort((a, b) => {
    const lineDiff = a.y - b.y;
    if (Math.abs(lineDiff) > Math.max(a.height, b.height) * 0.45) {
      return lineDiff;
    }
    return a.x - b.x;
  });

  const merged: NormalizedRect[] = [];
  for (const rect of sorted) {
    const prev = merged[merged.length - 1];
    if (!prev) {
      merged.push({ ...rect });
      continue;
    }

    const prevMidY = prev.y + prev.height / 2;
    const currMidY = rect.y + rect.height / 2;
    const sameLine =
      Math.abs(prevMidY - currMidY) <= Math.max(prev.height, rect.height) * 0.5;
    const horizontalGap = rect.x - (prev.x + prev.width);

    // Merge touching/overlapping or tightly adjacent same-line spans to prevent seam lines.
    if (sameLine && horizontalGap <= 0.012) {
      const minX = Math.min(prev.x, rect.x);
      const minY = Math.min(prev.y, rect.y);
      const maxX = Math.max(prev.x + prev.width, rect.x + rect.width);
      const maxY = Math.max(prev.y + prev.height, rect.y + rect.height);
      prev.x = minX;
      prev.y = minY;
      prev.width = maxX - minX;
      prev.height = maxY - minY;
    } else {
      merged.push({ ...rect });
    }
  }

  return merged;
}

export function computeRectOverlapRatio(
  rectsA: NormalizedRect[],
  rectsB: NormalizedRect[],
): number {
  if (rectsA.length === 0 || rectsB.length === 0) return 0;

  let areaA = 0;
  let intersection = 0;

  for (const a of rectsA) {
    areaA += Math.max(0, a.width * a.height);
    for (const b of rectsB) {
      const ix = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
      const iy = Math.max(
        0,
        Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y),
      );
      intersection += ix * iy;
    }
  }

  if (areaA <= 0) return 0;
  return Math.min(1, intersection / areaA);
}

export interface CapturedSelectionPayload {
  selectedText: string;
  textAnchor: HighlightTextAnchor;
  positionData: HighlightPositionData;
}

function getTextLayerFullText(textLayerEl: HTMLElement): string {
  const walker = document.createTreeWalker(textLayerEl, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (parent?.closest('.endOfContent')) {
        return NodeFilter.FILTER_REJECT;
      }
      return NodeFilter.FILTER_ACCEPT;
    },
  });

  let text = '';
  let current = walker.nextNode();
  while (current) {
    text += current.textContent ?? '';
    current = walker.nextNode();
  }
  return text;
}

function getOffsetInTextLayer(
  textLayerEl: HTMLElement,
  targetContainer: Node,
  targetOffset: number,
): number {
  try {
    const preRange = document.createRange();
    preRange.selectNodeContents(textLayerEl);
    preRange.setEnd(targetContainer, targetOffset);

    const endOfContent = textLayerEl.querySelector('.endOfContent');
    if (endOfContent && preRange.intersectsNode(endOfContent)) {
      preRange.setEndBefore(endOfContent);
    }

    return preRange.toString().length;
  } catch {
    return 0;
  }
}

function clientRectsToNormalized(
  clientRects: DOMRectList | DOMRect[],
  pageRect: DOMRect,
): NormalizedRect[] {
  if (pageRect.width <= 0 || pageRect.height <= 0) return [];

  const rects: NormalizedRect[] = [];
  const list = Array.from(clientRects);

  for (const rect of list) {
    if (rect.width < MIN_RECT_PX || rect.height < MIN_RECT_PX) continue;

    // Ignore rects entirely outside the active PDF page frame.
    if (
      rect.right <= pageRect.left ||
      rect.left >= pageRect.right ||
      rect.bottom <= pageRect.top ||
      rect.top >= pageRect.bottom
    ) {
      continue;
    }

    const left = clamp01((rect.left - pageRect.left) / pageRect.width);
    const top = clamp01((rect.top - pageRect.top) / pageRect.height);
    const right = clamp01((rect.right - pageRect.left) / pageRect.width);
    const bottom = clamp01((rect.bottom - pageRect.top) / pageRect.height);

    const width = right - left;
    const height = bottom - top;
    if (width <= 0.0005 || height <= 0.0005) continue;

    rects.push({ x: left, y: top, width, height });
  }

  return mergeLineRects(rects);
}

export function captureSelectionFromTextLayer(
  selection: Selection | null,
  textLayerEl: HTMLElement,
  pageFrameEl: HTMLElement,
  basePageWidth: number,
  basePageHeight: number,
): CapturedSelectionPayload | null {
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
    return null;
  }

  const range = selection.getRangeAt(0);
  if (
    !textLayerEl.contains(range.startContainer) ||
    !textLayerEl.contains(range.endContainer)
  ) {
    return null;
  }

  const selectedText = normalizeSelectedText(selection.toString());
  if (!selectedText) return null;

  const pageRect = pageFrameEl.getBoundingClientRect();
  const normalizedRects = clientRectsToNormalized(range.getClientRects(), pageRect);
  if (normalizedRects.length === 0) {
    return null;
  }

  const fullText = getTextLayerFullText(textLayerEl);
  const startOffset = getOffsetInTextLayer(
    textLayerEl,
    range.startContainer,
    range.startOffset,
  );
  const rawEndOffset = getOffsetInTextLayer(
    textLayerEl,
    range.endContainer,
    range.endOffset,
  );
  const endOffset = Math.max(startOffset, rawEndOffset);

  const prefix = fullText.slice(Math.max(0, startOffset - CONTEXT_LENGTH), startOffset);
  const suffix = fullText.slice(endOffset, endOffset + CONTEXT_LENGTH);

  return {
    selectedText,
    textAnchor: {
      exact: selectedText,
      prefix,
      suffix,
      startOffset,
      endOffset,
    },
    positionData: {
      rects: normalizedRects,
      pageWidth: basePageWidth,
      pageHeight: basePageHeight,
    },
  };
}

/**
 * Fallback locator for highlights that lack stored normalized rectangles:
 * searches text nodes using stored offsets first, then exact text with prefix/suffix context.
 */
export function resolveRectsFromTextAnchor(
  anchor: HighlightTextAnchor,
  textLayerEl: HTMLElement,
  pageFrameEl: HTMLElement,
): NormalizedRect[] | null {
  if (!anchor.exact.trim()) return null;

  const nodes: Array<{ node: Text; start: number; end: number }> = [];
  const walker = document.createTreeWalker(textLayerEl, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (parent?.closest('.endOfContent')) {
        return NodeFilter.FILTER_REJECT;
      }
      return NodeFilter.FILTER_ACCEPT;
    },
  });

  let fullText = '';
  let current = walker.nextNode();
  while (current) {
    const textNode = current as Text;
    const len = textNode.textContent?.length ?? 0;
    nodes.push({ node: textNode, start: fullText.length, end: fullText.length + len });
    fullText += textNode.textContent ?? '';
    current = walker.nextNode();
  }

  if (!fullText) return null;

  let matchStart = -1;
  let matchEnd = -1;

  // Attempt direct offset slice if it still matches normalized text.
  if (anchor.endOffset > anchor.startOffset && anchor.endOffset <= fullText.length) {
    const candidate = fullText.slice(anchor.startOffset, anchor.endOffset);
    if (normalizeSelectedText(candidate) === normalizeSelectedText(anchor.exact)) {
      matchStart = anchor.startOffset;
      matchEnd = anchor.endOffset;
    }
  }

  // Otherwise locate exact substring (preferring matching prefix/suffix).
  if (matchStart === -1) {
    const needle = anchor.exact;
    let searchFrom = 0;
    let bestScore = -1;
    while (searchFrom < fullText.length) {
      const idx = fullText.indexOf(needle, searchFrom);
      if (idx === -1) break;
      let score = 0;
      if (anchor.prefix) {
        const before = fullText.slice(Math.max(0, idx - anchor.prefix.length), idx);
        if (before === anchor.prefix) score += 2;
        else if (before.endsWith(anchor.prefix.slice(-10))) score += 1;
      }
      if (anchor.suffix) {
        const after = fullText.slice(
          idx + needle.length,
          idx + needle.length + anchor.suffix.length,
        );
        if (after === anchor.suffix) score += 2;
        else if (after.startsWith(anchor.suffix.slice(0, 10))) score += 1;
      }
      if (score > bestScore) {
        bestScore = score;
        matchStart = idx;
        matchEnd = idx + needle.length;
      }
      searchFrom = idx + 1;
    }
  }

  if (matchStart === -1 || matchEnd <= matchStart) return null;

  const startEntry = nodes.find((entry) => matchStart >= entry.start && matchStart <= entry.end);
  const endEntry = nodes.find((entry) => matchEnd >= entry.start && matchEnd <= entry.end);
  if (!startEntry || !endEntry) return null;

  try {
    const range = document.createRange();
    range.setStart(startEntry.node, matchStart - startEntry.start);
    range.setEnd(endEntry.node, matchEnd - endEntry.start);
    const rects = clientRectsToNormalized(
      range.getClientRects(),
      pageFrameEl.getBoundingClientRect(),
    );
    return rects.length > 0 ? rects : null;
  } catch {
    return null;
  }
}

/**
 * Safely extract document outline chapters mapped to 1-based page numbers.
 * Never throws and never invents chapter names.
 */
export async function extractPdfOutlineChapters(
  pdfDoc: PDFDocumentProxy,
): Promise<OutlineChapterEntry[]> {
  try {
    const outline = await pdfDoc.getOutline();
    if (!outline || outline.length === 0) return [];

    const entries: OutlineChapterEntry[] = [];

    const visit = async (items: typeof outline) => {
      for (const item of items) {
        const title = item.title?.trim();
        if (title && item.dest) {
          try {
            let resolvedDest: unknown = item.dest;
            if (typeof resolvedDest === 'string') {
              resolvedDest = await pdfDoc.getDestination(resolvedDest);
            }
            if (Array.isArray(resolvedDest) && resolvedDest[0]) {
              const pageIndex = await pdfDoc.getPageIndex(resolvedDest[0]);
              if (Number.isFinite(pageIndex) && pageIndex >= 0) {
                entries.push({ title, page: pageIndex + 1 });
              }
            }
          } catch {
            // Skip outline entries whose destinations cannot be resolved.
          }
        }
        if (item.items && item.items.length > 0) {
          await visit(item.items);
        }
      }
    };

    await visit(outline);
    entries.sort((a, b) => a.page - b.page);
    return entries.map((entry, idx) => ({ ...entry, order: idx + 1 }));
  } catch {
    return [];
  }
}

export function resolveChapterForPage(
  pageNumber: number,
  chapters: OutlineChapterEntry[],
): string {
  return resolveChapterMetaForPage(pageNumber, chapters).chapter;
}

export function resolveChapterMetaForPage(
  pageNumber: number,
  chapters: OutlineChapterEntry[],
): { chapter: string; chapterOrder: number | null } {
  if (!chapters || chapters.length === 0) {
    return { chapter: 'Unassigned', chapterOrder: null };
  }
  let current: { chapter: string; chapterOrder: number | null } = {
    chapter: 'Unassigned',
    chapterOrder: null,
  };
  for (const ch of chapters) {
    if (ch.page <= pageNumber) {
      current = {
        chapter: ch.title,
        chapterOrder: typeof ch.order === 'number' ? ch.order : null,
      };
    } else {
      break;
    }
  }
  return current;
}
