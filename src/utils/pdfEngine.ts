import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

let workerConfigured = false;

export const MIN_ZOOM = 0.5;
export const MAX_ZOOM = 3.0;
export const ZOOM_STEP = 0.25;
export const DEFAULT_ZOOM = 1.0;

export function ensurePdfWorkerConfigured(): void {
  if (workerConfigured) return;
  pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
  workerConfigured = true;
}

export function clampZoom(scale: number): number {
  if (!Number.isFinite(scale)) return DEFAULT_ZOOM;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(scale * 100) / 100));
}

export interface PdfLoadErrorInfo {
  kind: 'password-required' | 'password-incorrect' | 'corrupted' | 'unknown';
  message: string;
}

export function classifyPdfError(error: unknown): PdfLoadErrorInfo {
  if (error && typeof error === 'object') {
    const err = error as { name?: string; message?: string; code?: number };
    if (err.name === 'PasswordException') {
      if (err.code === pdfjsLib.PasswordResponses.INCORRECT_PASSWORD) {
        return {
          kind: 'password-incorrect',
          message: 'That password did not unlock this PDF. Please try again.',
        };
      }
      return {
        kind: 'password-required',
        message: 'This PDF is password-protected. Enter the document password to read it.',
      };
    }

    if (
      err.name === 'InvalidPDFException' ||
      err.name === 'FormatError' ||
      err.name === 'UnexpectedResponseException'
    ) {
      return {
        kind: 'corrupted',
        message:
          'This PDF appears to be corrupted or uses an unsupported structure and cannot be rendered.',
      };
    }

    if (err.name === 'MissingPDFException') {
      return {
        kind: 'corrupted',
        message: 'The PDF data stored for this book could not be read.',
      };
    }
  }

  return {
    kind: 'unknown',
    message:
      error instanceof Error && error.message
        ? error.message
        : 'Unable to open this PDF document.',
  };
}

export function isAbortOrCancelError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const name = (error as { name?: string }).name;
  return name === 'RenderingCancelledException' || name === 'AbortException';
}

export { pdfjsLib };
