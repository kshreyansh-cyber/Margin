export type PageTurnDirection = 'prev' | 'next';

export interface SwipeEvaluationInput {
  dx: number;
  dy: number;
  durationMs: number;
  hasSelection: boolean;
  hadSelectionAtStart: boolean;
  horizontalScrollDelta?: number;
}

export interface EdgeTapEvaluationInput {
  clientX: number;
  containerLeft: number;
  containerWidth: number;
  pointerDelta: number;
  clickDetail?: number;
  hasSelection: boolean;
  hadSelectionAtStart: boolean;
  edgeRatio?: number;
}

const MIN_SWIPE_DISTANCE_PX = 44;
const SWIPE_DIRECTION_RATIO = 1.35;
const MAX_SWIPE_DURATION_MS = 800;
const MAX_TAP_MOVEMENT_PX = 10;
const MAX_SCROLL_PAN_TOLERANCE_PX = 6;
const DEFAULT_EDGE_TAP_RATIO = 0.22;

export function classifyHorizontalSwipe({
  dx,
  dy,
  durationMs,
  hasSelection,
  hadSelectionAtStart,
  horizontalScrollDelta = 0,
}: SwipeEvaluationInput): PageTurnDirection | null {
  if (hasSelection || hadSelectionAtStart) return null;
  if (Math.abs(horizontalScrollDelta) > MAX_SCROLL_PAN_TOLERANCE_PX) return null;
  if (durationMs < 0 || durationMs > MAX_SWIPE_DURATION_MS) return null;

  const absX = Math.abs(dx);
  const absY = Math.abs(dy);
  if (absX < MIN_SWIPE_DISTANCE_PX) return null;
  if (absX <= absY * SWIPE_DIRECTION_RATIO) return null;

  return dx < 0 ? 'next' : 'prev';
}

export function classifyEdgeTap({
  clientX,
  containerLeft,
  containerWidth,
  pointerDelta,
  clickDetail = 1,
  hasSelection,
  hadSelectionAtStart,
  edgeRatio = DEFAULT_EDGE_TAP_RATIO,
}: EdgeTapEvaluationInput): PageTurnDirection | null {
  if (containerWidth <= 0) return null;
  if (pointerDelta > MAX_TAP_MOVEMENT_PX) return null;
  if (clickDetail > 1) return null;
  if (hasSelection || hadSelectionAtStart) return null;

  const relX = (clientX - containerLeft) / containerWidth;
  if (relX < 0 || relX > 1) return null;

  if (relX <= edgeRatio) return 'prev';
  if (relX >= 1 - edgeRatio) return 'next';
  return null;
}

export function isInteractiveTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as { closest?: (selector: string) => unknown };
  if (typeof el.closest !== 'function') return false;
  return Boolean(
    el.closest(
      'a, button, input, select, textarea, label, summary, [role="button"], [role="link"], [contenteditable="true"], .margin-hl',
    ),
  );
}

export function hasNonCollapsedSelection(win: Window | null | undefined): boolean {
  if (!win || typeof win.getSelection !== 'function') return false;
  const sel = win.getSelection();
  return Boolean(sel && !sel.isCollapsed && sel.toString().trim().length > 0);
}
