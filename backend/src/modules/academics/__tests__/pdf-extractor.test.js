import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildDocumentParams,
  DEFAULT_MAX_CELL_LENGTH,
  DEFAULT_MAX_ROWS,
  extractPdfPages,
  extractPdfRows,
  PDF_DOCUMENT_OPTIONS,
  PDF_RESOURCE_PATHS,
} from '../services/pdf-extractor.js';

/**
 * Roadmap item 3.3 — PDF text extraction (`docs/architecture/business_rules.md` § 3.3, `BR-3.6`,
 * `BR-3.11`–`BR-3.13`, `R-12`, acceptance criterion AC-07), including the owner's 2026-11-06
 * decision that Arabic and French must extract now.
 *
 * Isolated from PostgreSQL and Redis: the module under test performs no I/O and no persistence, so
 * these tests pass with no database, no Redis and no environment variables. Upload acceptance,
 * field/email validation, staging, credential hand-off and every HTTP concern are out of scope.
 */

const fixture = (name) =>
  readFileSync(
    new URL(`../../../__tests__/fixtures/imports/${name}`, import.meta.url),
  );

/** Code points of a string, so Arabic/accented assertions cannot pass on mangled text. */
const codePoints = (value) => [...value].map((char) => char.codePointAt(0));

describe('pdf-extractor — PDF.js hardening (O-4 decision 5)', () => {
  it('disables document-supplied JavaScript evaluation', () => {
    expect(PDF_DOCUMENT_OPTIONS.isEvalSupported).toBe(false);
  });

  it('freezes the load options so no caller can re-enable evaluation', () => {
    expect(Object.isFrozen(PDF_DOCUMENT_OPTIONS)).toBe(true);
    expect(() => {
      PDF_DOCUMENT_OPTIONS.isEvalSupported = true;
    }).toThrow();
    expect(PDF_DOCUMENT_OPTIONS.isEvalSupported).toBe(false);
  });

  it('passes the hardening and resource options to every document load', () => {
    const params = buildDocumentParams(fixture('list.pdf'));
    expect(params.isEvalSupported).toBe(false);
    expect(params.data).toBeInstanceOf(Uint8Array);
    expect(params.cMapUrl).toBe(PDF_RESOURCE_PATHS.cMapUrl);
    expect(params.cMapPacked).toBe(true);
    expect(params.standardFontDataUrl).toBe(
      PDF_RESOURCE_PATHS.standardFontDataUrl,
    );
  });

  it('refuses input types that are not binary PDF data', () => {
    expect(buildDocumentParams('Nom;Email')).toBeNull();
    expect(buildDocumentParams({ data: 'x' })).toBeNull();
  });
});

describe('pdf-extractor — page and line extraction (BR-3.11)', () => {
  it('extracts every page in order, one line per text row', async () => {
    const result = await extractPdfPages(fixture('list.pdf'));

    expect(result.ok).toBe(true);
    expect(result.fatal).toBeNull();
    expect(result.pageCount).toBe(1);
    expect(result.pages.map((page) => page.pageNumber)).toEqual([1]);
    expect(result.pages[0].lines).toEqual([
      'Nom\tPrenom\tEmail',
      'El Amrani\tYassine\ty.elamrani@ofppt.ma',
      'Bennani\tSalma\ts.bennani@ofppt.ma',
    ]);
    expect(result.pages[0].text).toBe(result.pages[0].lines.join('\n'));
  });

  it('keeps page order and page boundaries on a multi-page document', async () => {
    const result = await extractPdfPages(fixture('list-multi.pdf'));

    expect(result.pageCount).toBe(3);
    expect(result.pages.map((page) => page.pageNumber)).toEqual([1, 2, 3]);
    expect(result.pages.map((page) => page.lines.length)).toEqual([3, 1, 1]);
    expect(result.pages[1].lines).toEqual(['Chafik\tNadia\tn.chafik@ofppt.ma']);
    expect(result.pages[2].lines).toEqual(['Drissi\tOmar\to.drissi@ofppt.ma']);
  });

  it('is deterministic across runs', async () => {
    const first = await extractPdfRows(fixture('list-multi.pdf'));
    const second = await extractPdfRows(fixture('list-multi.pdf'));

    expect(JSON.stringify(first.rows)).toBe(JSON.stringify(second.rows));
  });

  it('accepts an ArrayBuffer as well as a Buffer', async () => {
    const bytes = fixture('list.pdf');
    const buffer = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    );

    const result = await extractPdfPages(buffer);
    expect(result.ok).toBe(true);
    expect(result.pageCount).toBe(1);
  });
});

describe('pdf-extractor — candidate rows (BR-3.11)', () => {
  it('returns candidate rows with their page, line, cells and measurements', async () => {
    const result = await extractPdfRows(fixture('list.pdf'));

    expect(result.ok).toBe(true);
    expect(result.validRows).toBe(3);
    expect(result.invalidRows).toBe(0);
    expect(result.totalRows).toBe(3);
    expect(result.rows.map((row) => row.rowNumber)).toEqual([1, 2, 3]);
    expect(result.rows[1]).toEqual({
      rowNumber: 2,
      pageNumber: 1,
      lineNumber: 2,
      cells: ['El Amrani', 'Yassine', 'y.elamrani@ofppt.ma'],
      raw: 'El Amrani\tYassine\ty.elamrani@ofppt.ma',
      hasEmail: true,
      nameTokenCount: 3,
      separatorConsistent: true,
    });
  });

  it('classifies nothing: no confidence score is part of a row', async () => {
    const result = await extractPdfRows(fixture('list.pdf'));

    for (const row of result.rows) {
      expect(row).not.toHaveProperty('extractionConfidence');
      expect(row).not.toHaveProperty('needsReview');
      expect(JSON.stringify(result)).not.toContain('extractionConfidence');
    }
  });

  it('keeps a PDF header line as a candidate row without an email', async () => {
    const result = await extractPdfRows(fixture('list.pdf'));

    expect(result.rows[0]).toMatchObject({
      raw: 'Nom\tPrenom\tEmail',
      hasEmail: false,
      nameTokenCount: 3,
      separatorConsistent: true,
    });
  });

  it('numbers rows across pages and records each row page', async () => {
    const result = await extractPdfRows(fixture('list-multi.pdf'));

    expect(result.rows.map((row) => row.pageNumber)).toEqual([1, 1, 1, 2, 3]);
    expect(result.rows.map((row) => row.rowNumber)).toEqual([1, 2, 3, 4, 5]);
    expect(result.rows.map((row) => row.hasEmail)).toEqual([
      false,
      true,
      true,
      true,
      true,
    ]);
  });

  it('rejects a malformed document without echoing its content', async () => {
    const result = await extractPdfRows(fixture('malformed.pdf'));

    expect(result.ok).toBe(false);
    expect(result.fatal.reason).toBe('UNREADABLE_PDF');
    expect(result.fatal.message).not.toContain('not a pdf body');
    expect(JSON.stringify(result.fatal)).not.toContain('not a pdf body');
  });
});

describe('pdf-extractor — caps (BR-3.13)', () => {
  it('exposes the documented defaults', () => {
    expect(DEFAULT_MAX_ROWS).toBe(1000);
    expect(DEFAULT_MAX_CELL_LENGTH).toBe(200);
  });

  it('aborts when the row cap is exceeded', async () => {
    const result = await extractPdfRows(fixture('list.pdf'), { maxRows: 2 });

    expect(result.ok).toBe(false);
    expect(result.fatal.reason).toBe('ROW_CAP_EXCEEDED');
    expect(result.fatal.details).toEqual({ maxRows: 2 });
    expect(result.rows).toEqual([]);
  });

  it('keeps a line with an over-long cell out of the valid rows', async () => {
    const result = await extractPdfRows(fixture('list.pdf'), {
      maxCellLength: 10,
    });

    expect(result.ok).toBe(true);
    expect(result.rows.map((row) => row.raw)).toEqual(['Nom\tPrenom\tEmail']);
    expect(result.ambiguousLines.map((line) => line.reason)).toEqual([
      'CELL_TOO_LONG',
      'CELL_TOO_LONG',
    ]);
    expect(result.invalidRows).toBe(2);
  });
});

describe('pdf-extractor — no OCR, fail-closed rejection (BR-3.6 / O-4 / R-12)', () => {
  it('rejects a PDF whose pages carry no text layer', async () => {
    const result = await extractPdfRows(fixture('scanned.pdf'));

    expect(result.ok).toBe(false);
    expect(result.fatal.reason).toBe('NO_TEXT_LAYER');
    expect(result.fatal.message).toContain('no extractable text');
    expect(result.fatal.message).toContain('OCR is not supported');
    expect(result.rows).toEqual([]);
  });

  it('never returns a confident empty result when no line is a plausible row', async () => {
    const result = await extractPdfRows(fixture('prose.pdf'));

    expect(result.ok).toBe(false);
    expect(result.fatal.reason).toBe('NO_PLAUSIBLE_ROWS');
    expect(result.rows).toEqual([]);
    expect(result.totalRows).toBe(0);
  });

  it('rejects a file whose bytes are not a PDF before consulting PDF.js', async () => {
    const result = await extractPdfRows(fixture('fake.pdf'));

    expect(result.ok).toBe(false);
    expect(result.fatal.reason).toBe('NOT_PDF');
  });

  it('rejects empty and unsupported input', async () => {
    await expect(extractPdfRows(Buffer.alloc(0))).resolves.toMatchObject({
      ok: false,
      fatal: { reason: 'NOT_PDF' },
    });
    await expect(extractPdfRows('Nom;Email')).resolves.toMatchObject({
      ok: false,
      fatal: { reason: 'UNSUPPORTED_INPUT' },
    });
    await expect(extractPdfRows(undefined)).resolves.toMatchObject({
      ok: false,
      fatal: { reason: 'UNSUPPORTED_INPUT' },
    });
  });
});

describe('pdf-extractor — packaged CMaps and standard font data', () => {
  it('points PDF.js at the resource directories inside the installed package', () => {
    for (const key of ['cMapUrl', 'standardFontDataUrl']) {
      expect(PDF_DOCUMENT_OPTIONS[key]).toBe(PDF_RESOURCE_PATHS[key]);
      // PDF.js rejects any factory URL that does not end in a forward slash.
      expect(PDF_RESOURCE_PATHS[key].endsWith('/')).toBe(true);
      // Absolute and inside node_modules: independent of the working directory.
      expect(path.isAbsolute(PDF_RESOURCE_PATHS[key])).toBe(true);
      expect(PDF_RESOURCE_PATHS[key]).toMatch(
        /node_modules[\\/]pdfjs-dist[\\/]/,
      );
    }
    expect(PDF_DOCUMENT_OPTIONS.cMapPacked).toBe(true);
  });

  it('resolves to data the installed package actually ships', () => {
    expect(existsSync(`${PDF_RESOURCE_PATHS.cMapUrl}UniGB-UCS2-H.bcmap`)).toBe(
      true,
    );
    expect(existsSync(`${PDF_RESOURCE_PATHS.cMapUrl}GBK-EUC-H.bcmap`)).toBe(
      true,
    );
    expect(
      existsSync(`${PDF_RESOURCE_PATHS.standardFontDataUrl}FoxitFixed.pfb`),
    ).toBe(true);
  });
});

describe('pdf-extractor — Arabic (Type0 / Identity-H)', () => {
  it('extracts Arabic names in logical order with their emails', async () => {
    const result = await extractPdfRows(fixture('arabic.pdf'));

    expect(result.ok).toBe(true);
    expect(result.pageCount).toBe(1);
    expect(result.pages[0].lines).toEqual([
      'محمد\tأمين\tm.amin@ofppt.ma',
      'سلمى\tبناني\ts.bennani@ofppt.ma',
    ]);
    expect(result.rows.map((row) => row.cells)).toEqual([
      ['محمد', 'أمين', 'm.amin@ofppt.ma'],
      ['سلمى', 'بناني', 's.bennani@ofppt.ma'],
    ]);
    expect(result.rows.map((row) => row.hasEmail)).toEqual([true, true]);
  });

  it('keeps the Arabic code points intact', async () => {
    const result = await extractPdfRows(fixture('arabic.pdf'));

    expect(codePoints(result.rows[0].cells[0])).toEqual([
      0x0645, 0x062d, 0x0645, 0x062f,
    ]);
    expect(codePoints(result.rows[0].cells[1])).toEqual([
      0x0623, 0x0645, 0x064a, 0x0646,
    ]);
    expect(codePoints(result.rows[1].cells[0])).toEqual([
      0x0633, 0x0644, 0x0645, 0x0649,
    ]);
    expect(codePoints(result.rows[1].cells[1])).toEqual([
      0x0628, 0x0646, 0x0627, 0x0646, 0x064a,
    ]);
  });

  it('emits no replacement or control characters', async () => {
    const result = await extractPdfRows(fixture('arabic.pdf'));

    for (const row of result.rows) {
      for (const cell of row.cells) {
        for (const char of cell) {
          const point = char.codePointAt(0);
          expect(point).toBeGreaterThan(0x1f);
          expect(point).not.toBe(0xfffd);
        }
      }
    }
  });
});

describe('pdf-extractor — French accents (WinAnsiEncoding)', () => {
  it('extracts accented French text and the tabular rows built from it', async () => {
    const result = await extractPdfRows(fixture('french.pdf'));

    expect(result.ok).toBe(true);
    expect(result.pages[0].lines).toEqual([
      'Nom\tPrénom\tEmail',
      'Bénnani\tSalma\ts.bennani@ofppt.ma',
      'Élève\tRéseaux\tn.chafik@ofppt.ma',
    ]);
    expect(result.rows.map((row) => row.cells)).toEqual([
      ['Nom', 'Prénom', 'Email'],
      ['Bénnani', 'Salma', 's.bennani@ofppt.ma'],
      ['Élève', 'Réseaux', 'n.chafik@ofppt.ma'],
    ]);
  });

  it('preserves accented code points instead of folding them', async () => {
    const result = await extractPdfRows(fixture('french.pdf'));

    expect(result.rows[0].cells[1]).toBe('Prénom');
    expect(codePoints(result.rows[0].cells[1])).toEqual([
      0x0050, 0x0072, 0x00e9, 0x006e, 0x006f, 0x006d,
    ]);
    expect(codePoints(result.rows[1].cells[0])).toEqual([
      0x0042, 0x00e9, 0x006e, 0x006e, 0x0061, 0x006e, 0x0069,
    ]);
    expect(codePoints(result.rows[2].cells[0])).toEqual([
      0x00c9, 0x006c, 0x00e8, 0x0076, 0x0065,
    ]);
  });
});

describe('pdf-extractor — CID font on a predefined CMap', () => {
  it('extracts a Type0 font that only decodes with the packaged CMaps', async () => {
    const result = await extractPdfPages(fixture('cid-gb.pdf'));

    expect(result.ok).toBe(true);
    expect(result.pages[0].lines).toEqual(['学生名单']);
    expect(codePoints(result.pages[0].text)).toEqual([
      0x5b66, 0x751f, 0x540d, 0x5355,
    ]);
  });

  it('still fails closed when decoded CID text is not a plausible row', async () => {
    const result = await extractPdfRows(fixture('cid-gb.pdf'));

    expect(result.ok).toBe(false);
    expect(result.fatal.reason).toBe('NO_PLAUSIBLE_ROWS');
    expect(result.rows).toEqual([]);
  });
});
