import type { HighlightColor } from '../types';

export interface HighlightColorOption {
  id: HighlightColor;
  label: string;
  /** Translucent overlay fill placed over white PDF canvas via multiply blend */
  canvasFill: string;
  /** Solid swatch color tuned for light/dark UI readability */
  swatchClass: string;
  /** Focused border accent when jumped to from My Quotes */
  focusOutline: string;
}

export const HIGHLIGHT_COLORS: HighlightColorOption[] = [
  {
    id: 'yellow',
    label: 'Yellow',
    canvasFill: 'rgba(246, 212, 68, 0.45)',
    swatchClass: 'bg-[#D9B11C] dark:bg-[#ECC94B]',
    focusOutline: 'rgba(196, 152, 0, 0.9)',
  },
  {
    id: 'green',
    label: 'Green',
    canvasFill: 'rgba(110, 198, 134, 0.42)',
    swatchClass: 'bg-[#3C8D58] dark:bg-[#66B580]',
    focusOutline: 'rgba(30, 110, 62, 0.9)',
  },
  {
    id: 'blue',
    label: 'Blue',
    canvasFill: 'rgba(108, 169, 232, 0.42)',
    swatchClass: 'bg-[#3A79B8] dark:bg-[#6CA3DC]',
    focusOutline: 'rgba(30, 90, 160, 0.9)',
  },
  {
    id: 'pink',
    label: 'Pink',
    canvasFill: 'rgba(232, 130, 166, 0.40)',
    swatchClass: 'bg-[#BE5A7D] dark:bg-[#DF83A3]',
    focusOutline: 'rgba(168, 52, 92, 0.9)',
  },
];

export const HIGHLIGHT_COLOR_MAP: Record<HighlightColor, HighlightColorOption> = {
  yellow: HIGHLIGHT_COLORS[0],
  green: HIGHLIGHT_COLORS[1],
  blue: HIGHLIGHT_COLORS[2],
  pink: HIGHLIGHT_COLORS[3],
};

export const DEFAULT_HIGHLIGHT_COLOR: HighlightColor = 'yellow';
