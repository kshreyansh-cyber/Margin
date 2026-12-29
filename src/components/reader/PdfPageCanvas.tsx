import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import type { HighlightRecord, NormalizedRect } from '../../types';
import {
  captureSelectionFromTextLayer,
  resolveRectsFromTextAnchor,
  type CapturedSelectionPayload,
} from '../../utils/highlightAnchors';
import { HIGHLIGHT_COLOR_MAP } from '../../utils/highlightColors';
import { isAbortOrCancelError, pdfjsLib } from '../../utils/pdfEngine';

interface PdfPageCanvasProps {
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  scale: number;
  highlights: HighlightRecord[];
  focusedHighlightId?: string | null;
  onSelectionCaptured?: (payload: CapturedSelectionPayload | null) => void;
  onUnpositionedHighlightsCount?: (count: number) => void;
  onRenderStateChange?: (isRendering: boolean) => void;
  onPageInfo?: (info: {
    baseWidth: number;
    baseHeight: number;
    hasSelectableText: boolean;
  }) => void;
  onRenderComplete?: () => void;
  onRenderError?: (message: string) => void;
}

interface ResolvedHighlightOverlay {
  id: string;
  color: HighlightRecord['color'];
  rects: NormalizedRect[];
  isFocused: boolean;
}

export function PdfPageCanvas({
  pdfDoc,
  pageNumber,
  scale,
  highlights,
  focusedHighlightId = null,
  onSelectionCaptured,
  onUnpositionedHighlightsCount,
  onRenderStateChange,
  onPageInfo,
  onRenderComplete,
  onRenderError,
}: PdfPageCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textLayerRef = useRef<HTMLDivElement>(null);
  const pageFrameRef = useRef<HTMLDivElement>(null);
  const renderRunRef = useRef(0);
  const baseSizeRef = useRef<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });

  const [dimensions, setDimensions] = useState<{
    width: number;
    height: number;
    scale: number;
  }>({ width: 0, height: 0, scale });
  const [textLayerReadyKey, setTextLayerReadyKey] = useState(0);

  // Store latest callbacks in refs to avoid re-triggering renders when parent re-renders.
  const callbacksRef = useRef({
    onSelectionCaptured,
    onUnpositionedHighlightsCount,
    onRenderStateChange,
    onPageInfo,
    onRenderComplete,
    onRenderError,
  });
  callbacksRef.current = {
    onSelectionCaptured,
    onUnpositionedHighlightsCount,
    onRenderStateChange,
    onPageInfo,
    onRenderComplete,
    onRenderError,
  };

  useEffect(() => {
    const runId = ++renderRunRef.current;
    let active = true;
    let activeRenderTask: RenderTask | null = null;
    let activeTextLayer: pdfjsLib.TextLayer | null = null;
    let preloadTimer: number | null = null;

    const cleanupCurrentDom = () => {
      if (activeRenderTask) {
        try {
          activeRenderTask.cancel();
        } catch {
          // Safe to ignore already-finished task.
        }
        activeRenderTask = null;
      }
      if (activeTextLayer) {
        try {
          activeTextLayer.cancel();
        } catch {
          // Safe to ignore already-finished text layer.
        }
        activeTextLayer = null;
      }
    };

    const renderPage = async () => {
      callbacksRef.current.onRenderStateChange?.(true);

      try {
        const page = await pdfDoc.getPage(pageNumber);
        if (!active || renderRunRef.current !== runId) return;

        const baseViewport = page.getViewport({ scale: 1 });
        baseSizeRef.current = {
          width: baseViewport.width,
          height: baseViewport.height,
        };

        const viewport = page.getViewport({ scale });
        const outputScale = Math.min(window.devicePixelRatio || 1, 2.5);

        const canvas = canvasRef.current;
        const textLayerDiv = textLayerRef.current;
        if (!canvas || !textLayerDiv) return;

        const cssWidth = Math.floor(viewport.width);
        const cssHeight = Math.floor(viewport.height);

        canvas.width = Math.max(1, Math.floor(viewport.width * outputScale));
        canvas.height = Math.max(1, Math.floor(viewport.height * outputScale));
        canvas.style.width = `${cssWidth}px`;
        canvas.style.height = `${cssHeight}px`;

        setDimensions({ width: cssWidth, height: cssHeight, scale: viewport.scale });

        const transform =
          outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : undefined;

        activeRenderTask = page.render({
          canvas,
          viewport,
          transform,
          intent: 'display',
        });

        await activeRenderTask.promise;
        if (!active || renderRunRef.current !== runId) return;
        activeRenderTask = null;

        textLayerDiv.replaceChildren();
        textLayerDiv.style.setProperty('--total-scale-factor', `${viewport.scale}`);

        const textContent = await page.getTextContent();
        if (!active || renderRunRef.current !== runId) return;

        let hasSelectableText = false;
        for (const item of textContent.items) {
          if ('str' in item && item.str.trim().length > 0) {
            hasSelectableText = true;
            break;
          }
        }

        if (hasSelectableText) {
          activeTextLayer = new pdfjsLib.TextLayer({
            textContentSource: textContent,
            container: textLayerDiv,
            viewport,
          });
          await activeTextLayer.render();
          if (!active || renderRunRef.current !== runId) return;

          const endDiv = document.createElement('div');
          endDiv.className = 'endOfContent';
          textLayerDiv.appendChild(endDiv);
          activeTextLayer = null;
        }

        setTextLayerReadyKey((key) => key + 1);

        callbacksRef.current.onPageInfo?.({
          baseWidth: baseViewport.width,
          baseHeight: baseViewport.height,
          hasSelectableText,
        });
        callbacksRef.current.onRenderComplete?.();

        preloadTimer = window.setTimeout(() => {
          if (!active || renderRunRef.current !== runId) return;
          if (pageNumber + 1 <= pdfDoc.numPages) {
            void pdfDoc.getPage(pageNumber + 1).catch(() => {});
          }
          if (pageNumber - 1 >= 1) {
            void pdfDoc.getPage(pageNumber - 1).catch(() => {});
          }
        }, 120);
      } catch (error) {
        if (!active || renderRunRef.current !== runId || isAbortOrCancelError(error)) {
          return;
        }
        callbacksRef.current.onRenderError?.(
          error instanceof Error
            ? `Could not render page ${pageNumber}: ${error.message}`
            : `Could not render page ${pageNumber}.`,
        );
      } finally {
        if (active && renderRunRef.current === runId) {
          callbacksRef.current.onRenderStateChange?.(false);
        }
      }
    };

    void renderPage();

    return () => {
      active = false;
      if (preloadTimer !== null) {
        window.clearTimeout(preloadTimer);
      }
      cleanupCurrentDom();
    };
  }, [pdfDoc, pageNumber, scale]);

  // Selection capture & endOfContent drag handling (cleaned up reliably on unmount)
  useEffect(() => {
    const textLayerEl = textLayerRef.current;
    const pageFrameEl = pageFrameRef.current;
    if (!textLayerEl || !pageFrameEl) return;

    let selectionTimer: number | null = null;

    const evaluateSelection = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
        callbacksRef.current.onSelectionCaptured?.(null);
        return;
      }

      const range = sel.getRangeAt(0);
      if (
        !textLayerEl.contains(range.startContainer) ||
        !textLayerEl.contains(range.endContainer)
      ) {
        return;
      }

      const captured = captureSelectionFromTextLayer(
        sel,
        textLayerEl,
        pageFrameEl,
        baseSizeRef.current.width,
        baseSizeRef.current.height,
      );
      callbacksRef.current.onSelectionCaptured?.(captured);
    };

    const scheduleEvaluation = () => {
      if (selectionTimer !== null) {
        window.clearTimeout(selectionTimer);
      }
      selectionTimer = window.setTimeout(evaluateSelection, 140);
    };

    const handlePointerDown = () => {
      textLayerEl.classList.add('selecting');
    };
    const handlePointerUp = () => {
      textLayerEl.classList.remove('selecting');
      scheduleEvaluation();
    };
    const handleKeyUp = (event: KeyboardEvent) => {
      if (event.shiftKey) {
        scheduleEvaluation();
      }
    };

    textLayerEl.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('pointerup', handlePointerUp);
    document.addEventListener('selectionchange', scheduleEvaluation);
    textLayerEl.addEventListener('keyup', handleKeyUp);

    return () => {
      if (selectionTimer !== null) {
        window.clearTimeout(selectionTimer);
      }
      textLayerEl.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('pointerup', handlePointerUp);
      document.removeEventListener('selectionchange', scheduleEvaluation);
      textLayerEl.removeEventListener('keyup', handleKeyUp);
    };
  }, [pageNumber]);

  // Resolve highlight overlays in normalized [0, 1] page coordinates
  const { overlays, unpositionedCount } = useMemo(() => {
    const resolved: ResolvedHighlightOverlay[] = [];
    let unpositioned = 0;

    const textLayerEl = textLayerRef.current;
    const pageFrameEl = pageFrameRef.current;

    for (const hl of highlights) {
      let rects: NormalizedRect[] | null = null;

      if (hl.positionData?.rects && hl.positionData.rects.length > 0) {
        rects = hl.positionData.rects;
      } else if (
        hl.textAnchor &&
        textLayerEl &&
        pageFrameEl &&
        textLayerReadyKey > 0
      ) {
        rects = resolveRectsFromTextAnchor(
          hl.textAnchor,
          textLayerEl,
          pageFrameEl,
        );
      }

      if (rects && rects.length > 0) {
        resolved.push({
          id: hl.id,
          color: hl.color,
          rects,
          isFocused: Boolean(focusedHighlightId && hl.id === focusedHighlightId),
        });
      } else {
        unpositioned += 1;
      }
    }

    return { overlays: resolved, unpositionedCount: unpositioned };
  }, [highlights, focusedHighlightId, textLayerReadyKey]);

  useEffect(() => {
    callbacksRef.current.onUnpositionedHighlightsCount?.(unpositionedCount);
  }, [unpositionedCount]);

  // Smoothly scroll focused highlight (navigated from My Quotes) into view
  useEffect(() => {
    if (!focusedHighlightId || !pageFrameRef.current) return;
    const targetEl = pageFrameRef.current.querySelector(
      `[data-highlight-id="${focusedHighlightId}"]`,
    );
    if (targetEl instanceof HTMLElement) {
      targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [focusedHighlightId, overlays.length, textLayerReadyKey]);

  const frameStyle = {
    width: dimensions.width > 0 ? `${dimensions.width}px` : undefined,
    height: dimensions.height > 0 ? `${dimensions.height}px` : undefined,
    '--total-scale-factor': `${dimensions.scale}`,
  } as CSSProperties;

  return (
    <div
      ref={pageFrameRef}
      style={frameStyle}
      className="margin-pdf-page mx-auto rounded-[2px] border border-black/10 dark:border-white/10 shadow-[0_2px_16px_rgba(0,0,0,0.08)] dark:shadow-[0_4px_24px_rgba(0,0,0,0.5)] select-text"
      aria-label={`PDF page ${pageNumber}`}
    >
      <canvas ref={canvasRef} className="relative z-0" />

      {/* Non-interactive highlight layer sitting between canvas (z-0) and text layer (z-2) */}
      <div
        className="margin-highlight-layer absolute inset-0 pointer-events-none z-[1]"
        aria-hidden="true"
      >
        {overlays.map((overlay) => {
          const palette = HIGHLIGHT_COLOR_MAP[overlay.color] ?? HIGHLIGHT_COLOR_MAP.yellow;
          return overlay.rects.map((rect, idx) => (
            <div
              key={`${overlay.id}-${idx}`}
              data-highlight-id={idx === 0 ? overlay.id : undefined}
              className="absolute rounded-[2px]"
              style={{
                left: `${rect.x * 100}%`,
                top: `${rect.y * 100}%`,
                width: `${rect.width * 100}%`,
                height: `${rect.height * 100}%`,
                backgroundColor: palette.canvasFill,
                outline: overlay.isFocused
                  ? `2px solid ${palette.focusOutline}`
                  : undefined,
                outlineOffset: overlay.isFocused ? '1px' : undefined,
              }}
            />
          ));
        })}
      </div>

      <div ref={textLayerRef} className="textLayer" />
    </div>
  );
}
