import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  extractPdfRows,
  PDF_RESOURCE_PATHS,
} from '../services/pdf-extractor.js';

/**
 * Roadmap item 3.3 — PDF.js resource lifecycle and error mapping.
 *
 * PDF.js is mocked here (and only here) so the loading-task teardown can be observed on every exit
 * path, including the ones a real document cannot produce on demand: password protection, a
 * document with zero pages, and a page whose text content fails. `pdf-extractor.test.js` covers the
 * real library against real fixtures.
 */

vi.mock('pdfjs-dist/legacy/build/pdf.mjs', () => ({ getDocument: vi.fn() }));

const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');

const PDF_BYTES = Buffer.from('%PDF-1.7\n%%EOF\n', 'latin1');

/** A loading task whose document yields one email-bearing line. */
function loadingTask({ document, reject = null } = {}) {
  const destroy = vi.fn().mockResolvedValue(undefined);
  const fallback = {
    numPages: 1,
    getPage: async () => ({
      getTextContent: async () => ({
        items: [
          {
            str: 'Bennani',
            width: 40,
            transform: [11, 0, 0, 11, 50, 700],
          },
          {
            str: 'Salma',
            width: 30,
            transform: [11, 0, 0, 11, 200, 700],
          },
          {
            str: 's.bennani@ofppt.ma',
            width: 100,
            transform: [11, 0, 0, 11, 350, 700],
          },
        ],
      }),
    }),
  };
  return {
    promise:
      reject === null
        ? Promise.resolve(document ?? fallback)
        : Promise.reject(reject),
    destroy,
  };
}

describe('pdf-extractor — PDF.js lifecycle', () => {
  beforeEach(() => {
    getDocument.mockReset();
  });

  it('loads with evaluation disabled and releases the task on success', async () => {
    const task = loadingTask();
    getDocument.mockReturnValue(task);

    const result = await extractPdfRows(PDF_BYTES);

    expect(getDocument).toHaveBeenCalledWith(
      expect.objectContaining({
        isEvalSupported: false,
        cMapUrl: PDF_RESOURCE_PATHS.cMapUrl,
        standardFontDataUrl: PDF_RESOURCE_PATHS.standardFontDataUrl,
      }),
    );
    expect(result.ok).toBe(true);
    expect(result.rows).toHaveLength(1);
    expect(task.destroy).toHaveBeenCalledTimes(1);
  });

  it('releases the task when the document fails to load', async () => {
    const task = loadingTask({
      reject: Object.assign(new Error('bad'), { name: 'InvalidPDFException' }),
    });
    getDocument.mockReturnValue(task);

    const result = await extractPdfRows(PDF_BYTES);

    expect(result.fatal.reason).toBe('UNREADABLE_PDF');
    expect(task.destroy).toHaveBeenCalledTimes(1);
  });

  it('maps a password-protected document to a fail-closed reason', async () => {
    const task = loadingTask({
      reject: Object.assign(new Error('password'), {
        name: 'PasswordException',
      }),
    });
    getDocument.mockReturnValue(task);

    const result = await extractPdfRows(PDF_BYTES);

    expect(result.ok).toBe(false);
    expect(result.fatal.reason).toBe('ENCRYPTED_PDF');
    expect(task.destroy).toHaveBeenCalledTimes(1);
  });

  it('reports a document with no pages as having no text layer', async () => {
    const task = loadingTask({ document: { numPages: 0, getPage: vi.fn() } });
    getDocument.mockReturnValue(task);

    const result = await extractPdfRows(PDF_BYTES);

    expect(result.fatal.reason).toBe('NO_TEXT_LAYER');
    expect(result.fatal.details).toEqual({ pageCount: 0 });
    expect(task.destroy).toHaveBeenCalledTimes(1);
  });

  it('releases the task when reading a page fails', async () => {
    const task = loadingTask({
      document: {
        numPages: 1,
        getPage: async () => ({
          getTextContent: async () => {
            throw Object.assign(new Error('broken page'), {
              name: 'InvalidPDFException',
            });
          },
        }),
      },
    });
    getDocument.mockReturnValue(task);

    const result = await extractPdfRows(PDF_BYTES);

    expect(result.fatal.reason).toBe('UNREADABLE_PDF');
    expect(task.destroy).toHaveBeenCalledTimes(1);
  });

  it('keeps the extraction result when cleanup itself fails', async () => {
    const task = loadingTask();
    task.destroy.mockRejectedValue(new Error('destroy failed'));
    getDocument.mockReturnValue(task);

    const result = await extractPdfRows(PDF_BYTES);

    expect(result.ok).toBe(true);
    expect(task.destroy).toHaveBeenCalledTimes(1);
  });

  it('tolerates a loading task without a destroy method', async () => {
    getDocument.mockReturnValue({
      promise: Promise.resolve({ numPages: 0, getPage: vi.fn() }),
    });

    const result = await extractPdfRows(PDF_BYTES);

    expect(result.fatal.reason).toBe('NO_TEXT_LAYER');
  });
});
