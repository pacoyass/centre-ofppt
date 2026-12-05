import { createRequire } from 'node:module';
import path from 'node:path';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

/**
 * `pdfjs-dist/legacy/build/pdf.mjs` is the Node entry point: the non-legacy `build/pdf.mjs` build
 * throws `ReferenceError: DOMMatrix is not defined` in Node (measured on Node 24.20.0; the legacy
 * build prints PDF.js's own advice to use it in Node.js). The package pins no `exports` map, so
 * `package.json` resolves to the installed package root.
 */
const require = createRequire(import.meta.url);
const PDFJS_ROOT = path.dirname(require.resolve('pdfjs-dist/package.json'));

/**
 * Roadmap item 3.3 — PDF text extraction (`pdf-extractor.js`).
 *
 * Scope: PDF bytes in, ordered per-page text and candidate import rows out. The module is pure and
 * deterministic: no database, no Redis, no HTTP, no filesystem access, no logging of document
 * content. Upload acceptance (item 3.6), field/email validation (item 3.4), staging and credentials
 * (items 3.5–3.9) are deliberately out of scope, so this module exposes internal fatal reasons only.
 * The public error code and HTTP status are the import service's decision: `business_rules.md`
 * BR-3.2/BR-3.6 and `api_contracts.md` § 1.2 name `PDF_NOT_RELIABLY_PARSEABLE`, and
 * `api_contracts.md` § 4 disagrees with § 1.2 on the status (400 vs 422). No HTTP mapping is
 * implemented here.
 *
 * Specification used:
 * - BR-3.11 (per-page text, split into lines; a candidate row contains an email or at least two
 *   whitespace-separated name tokens plus a tabular separator).
 * - BR-3.12 (best effort; ambiguous lines stay visible with their `raw` content).
 * - BR-3.13 (same `IMPORT_MAX_ROWS` and cell-length caps as CSV).
 * - BR-3.6 / `O-4` (no OCR: a PDF without a text layer is rejected, never converted).
 * - R-12 (`phase_0_1_review.md`): accepted only with a text layer and at least one plausible row;
 *   zero-text or implausible extraction is a fatal error, never a confident empty result. R-12's
 *   per-row confidence score is **withdrawn by owner decision (2026-11-06, Option 2)**: this module
 *   performs no confidence scoring and classifies nothing — no score, no `NEEDS_REVIEW`, no threshold.
 *
 * Language and encoding coverage (owner decision 2026-11-06, Option 1 — Arabic and French are
 * required now):
 * - Latin/French: simple fonts with `WinAnsiEncoding` keep their accents (`é`, `è`, `à`, `ç`, `É`).
 * - Arabic: `Type0`/`Identity-H` CID fonts are extracted through their `ToUnicode` map. Producers
 *   draw right-to-left runs in reverse logical order; PDF.js returns one item per drawn run and
 *   reverses each run back, so the extracted text is logical Arabic.
 * - Predefined-CMap CID fonts (`Adobe-GB1`/`Japan1`/`Korea1`/`CNS1`) need the packaged `.bcmap`
 *   files; `PDF_DOCUMENT_OPTIONS` points PDF.js at them (see the note on that constant).
 * - Text that cannot be decoded is never silently reported as success: a font PDF.js cannot decode
 *   contributes no items, which surfaces as `NO_TEXT_LAYER` (or as a missing line) rather than as
 *   mojibake asserted to be valid.
 *
 * Recorded gaps (not invented here — see `task.md`):
 * - R-12's `NEEDS_REVIEW` classification has no representation (no Prisma enum value, no `ImportRow`
 *   column, no documented preview field). It is not implemented, and nothing here claims otherwise.
 * - No page-count or extraction-time limit is specified anywhere in the documentation, so none is
 *   imposed; only `IMPORT_MAX_ROWS` and the cell-length cap are enforced. Proposed limits are
 *   awaiting owner approval and are deliberately not implemented.
 * - Encrypted PDFs have no specified behaviour; they fail closed like any unreadable PDF.
 */

/** PDF files must declare their magic bytes near the start of the file. */
export const PDF_MAGIC = '%PDF-';

/** How far into the file the magic bytes are searched (some writers prepend junk). */
export const PDF_MAGIC_SCAN_BYTES = 1024;

/** `IMPORT_MAX_ROWS` default (`system_architecture.md` § environment). */
export const DEFAULT_MAX_ROWS = 1000;

/** Cell-length cap shared with the CSV slice (`BR-3.5`, `BR-3.13`). */
export const DEFAULT_MAX_CELL_LENGTH = 200;

/** A whitespace item at least this wide (in points) marks a column boundary, not a word space. */
export const TAB_SEPARATOR_MIN_WIDTH = 6;

/** Vertical tolerance (in points) for treating two text items as part of the same visual line. */
export const LINE_Y_TOLERANCE = 2;

/** A tabular separator: a tab, or two or more consecutive spaces. */
export const CELL_SEPARATOR_PATTERN = /\t|\s{2,}/u;

/** Conservative email probe used only to recognise a candidate row. */
export const EMAIL_PATTERN = /[^\s@]+@[^\s@]+\.[^\s@]{2,}/u;

/**
 * Resource directories shipped inside the installed `pdfjs-dist` package, resolved from this
 * module's own location so the paths never depend on the process working directory.
 *
 * `cmaps/` holds the predefined Adobe CMaps and `standard_fonts/` the base-14 font programs. Both
 * directories must be addressed with a trailing **forward** slash: PDF.js builds its URLs as
 * `baseUrl + name + '.bcmap'` and `baseUrl + filename`, and `getFactoryUrlProp` rejects any value
 * that does not end in `/` (it throws `Invalid factory url: … must include trailing slash`). On
 * Windows the resulting mixed separator is accepted by `fs`, so the value stays portable.
 */
export const PDF_RESOURCE_PATHS = Object.freeze({
  cMapUrl: `${path.join(PDFJS_ROOT, 'cmaps')}/`,
  standardFontDataUrl: `${path.join(PDFJS_ROOT, 'standard_fonts')}/`,
});

/**
 * PDF.js load options. `isEvalSupported: false` is the owner-ratified hardening (`O-4`, decision 5):
 * document-supplied JavaScript is never evaluated. `verbosity: 0` keeps PDF.js from writing document
 * details to stderr.
 *
 * `cMapUrl`/`cMapPacked`/`standardFontDataUrl` give PDF.js the packaged CMaps and base-14 font data.
 * In Node, PDF.js selects its own file-reading factories (`NodeCMapReaderFactory`,
 * `NodeStandardFontDataFactory`), so no factory needs to be passed. Measured effect: a PDF whose
 * Type0 font uses a predefined CMap (`UniGB-UCS2-H`, `GBK-EUC-H`, …) yields **no text items at all**
 * without these paths and its exact text with them, so an unconfigured extractor would silently drop
 * whole rows. Arabic and French text is unaffected by the CMaps (Identity-H and WinAnsi need no
 * external CMap) but does rely on the font data being reachable.
 */
export const PDF_DOCUMENT_OPTIONS = Object.freeze({
  isEvalSupported: false,
  verbosity: 0,
  stopAtErrors: false,
  useSystemFonts: false,
  cMapUrl: PDF_RESOURCE_PATHS.cMapUrl,
  cMapPacked: true,
  standardFontDataUrl: PDF_RESOURCE_PATHS.standardFontDataUrl,
});

/** Internal fatal reasons. Messages never contain document content. */
const FATAL_MESSAGES = Object.freeze({
  UNSUPPORTED_INPUT: 'Unsupported PDF input type.',
  NOT_PDF: 'The uploaded file is not a PDF document.',
  NO_TEXT_LAYER: 'PDF contains no extractable text — OCR is not supported.',
  NO_PLAUSIBLE_ROWS: 'The PDF text does not contain any importable row.',
  ENCRYPTED_PDF: 'Password-protected PDFs are not supported.',
  UNREADABLE_PDF: 'The PDF could not be read.',
  ROW_CAP_EXCEEDED: 'The PDF contains more rows than the import limit allows.',
});

/**
 * Build the parameters handed to PDF.js, with the hardening options applied.
 *
 * @param {Buffer|Uint8Array|ArrayBuffer} input raw PDF bytes.
 * @returns {{data: Uint8Array, isEvalSupported: boolean}|null} params, or `null` for an unusable type.
 */
export function buildDocumentParams(input) {
  const data = toUint8Array(input);
  if (data === null) return null;
  return { ...PDF_DOCUMENT_OPTIONS, data };
}

/**
 * Extract text from a PDF, page by page.
 *
 * @param {Buffer|Uint8Array|ArrayBuffer} input raw PDF bytes.
 * @returns {Promise<{ok: boolean, fatal: object|null, pageCount: number,
 *   pages: Array<{pageNumber: number, text: string, lines: string[]}>}>}
 *   Pages are ordered by page number; lines keep the reading order of the page.
 */
export async function extractPdfPages(input) {
  const bytes = toUint8Array(input);
  if (bytes === null) return failure('UNSUPPORTED_INPUT');
  if (!hasPdfMagic(bytes)) return failure('NOT_PDF');
  return withDocument(bytes, async (document) => {
    const pages = await readPages(document);
    const hasText = pages.some((page) => page.text.trim() !== '');
    if (!hasText) return failure('NO_TEXT_LAYER', { pageCount: pages.length });
    return { ok: true, fatal: null, pageCount: pages.length, pages };
  });
}

/**
 * Extract candidate import rows from a PDF.
 *
 * @param {Buffer|Uint8Array|ArrayBuffer} input raw PDF bytes.
 * @param {{maxRows?: number, maxCellLength?: number}} [options] caps, defaulted per BR-3.13.
 * @returns {Promise<{ok: boolean, fatal: object|null, pageCount: number, pages: object[],
 *   rows: object[], ambiguousLines: object[], totalRows: number, validRows: number,
 *   invalidRows: number}>}
 */
export async function extractPdfRows(input, options = {}) {
  const maxRows = options.maxRows ?? DEFAULT_MAX_ROWS;
  const maxCellLength = options.maxCellLength ?? DEFAULT_MAX_CELL_LENGTH;
  const extraction = await extractPdfPages(input);
  if (!extraction.ok) return withNoRows(extraction);

  const { rows, ambiguousLines } = buildRows(extraction.pages, {
    maxCellLength,
  });
  if (rows.length > maxRows) {
    return withNoRows(failure('ROW_CAP_EXCEEDED', { maxRows }));
  }
  if (rows.length === 0) return withNoRows(failure('NO_PLAUSIBLE_ROWS'));

  return {
    ...extraction,
    rows,
    ambiguousLines,
    totalRows: rows.length + ambiguousLines.length,
    validRows: rows.length,
    invalidRows: ambiguousLines.length,
  };
}

/**
 * Load a document, run `work`, and always release the PDF.js loading task.
 *
 * @param {Uint8Array} bytes PDF bytes.
 * @param {(document: object) => Promise<object>} work work to run against the loaded document.
 * @returns {Promise<object>} the work result, or a fatal failure for any PDF.js error.
 */
async function withDocument(bytes, work) {
  let loadingTask = null;
  try {
    loadingTask = getDocument(buildDocumentParams(bytes));
    return await work(await loadingTask.promise);
  } catch (error) {
    return failure(mapErrorReason(error));
  } finally {
    await destroyQuietly(loadingTask);
  }
}

/**
 * Read every page in order and rebuild its lines.
 *
 * @param {object} document loaded PDF.js document.
 * @returns {Promise<Array<{pageNumber: number, text: string, lines: string[]}>>}
 */
async function readPages(document) {
  const pages = [];
  for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
    const page = await document.getPage(pageNumber);
    const content = await page.getTextContent();
    const lines = groupIntoLines(content.items);
    pages.push({ pageNumber, text: lines.join('\n'), lines });
  }
  return pages;
}

/**
 * Group text items into visual lines: sort top-to-bottom then left-to-right, and start a new line
 * whenever the vertical position moves by more than {@link LINE_Y_TOLERANCE}.
 *
 * @param {Array<object>} items PDF.js text items.
 * @returns {string[]} non-empty lines in reading order.
 */
function groupIntoLines(items) {
  const textItems = items.filter(
    (item) => typeof item.str === 'string' && Array.isArray(item.transform),
  );
  const ordered = [...textItems].sort(
    (left, right) =>
      right.transform[5] - left.transform[5] ||
      left.transform[4] - right.transform[4],
  );

  const groups = [];
  let current = null;
  for (const item of ordered) {
    const y = item.transform[5];
    if (current === null || Math.abs(current.y - y) > LINE_Y_TOLERANCE) {
      current = { y, items: [] };
      groups.push(current);
    }
    current.items.push(item);
  }
  return groups
    .map((group) => joinItems(group.items))
    .filter((line) => line !== '');
}

/**
 * Rebuild one line from its items. PDF.js represents a column gap as a whitespace-only item whose
 * width spans the gap, so width — not just the string — carries the tabular structure.
 *
 * @param {Array<object>} items items of a single line, left to right.
 * @returns {string} the reconstructed line, trimmed.
 */
function joinItems(items) {
  let line = '';
  let previousEnd = null;
  for (const item of items) {
    const start = item.transform[4];
    const width = Number.isFinite(item.width) ? item.width : 0;
    if (/^\s+$/u.test(item.str)) {
      line += width >= TAB_SEPARATOR_MIN_WIDTH ? '\t' : ' ';
      previousEnd = start + width;
      continue;
    }
    if (previousEnd !== null) {
      const gap = start - previousEnd;
      if (gap >= TAB_SEPARATOR_MIN_WIDTH) line += '\t';
      else if (gap >= 0.5) line += ' ';
    }
    line += item.str;
    previousEnd = start + width;
  }
  return line.trim();
}

/**
 * Classify every line of every page into candidate rows and ambiguous lines.
 *
 * @param {Array<object>} pages extracted pages.
 * @param {{maxCellLength: number}} options cell cap.
 * @returns {{rows: object[], ambiguousLines: object[]}}
 */
function buildRows(pages, { maxCellLength }) {
  const rows = [];
  const ambiguousLines = [];
  for (const page of pages) {
    page.lines.forEach((line, index) => {
      const cells = splitCells(line);
      const { isCandidateRow, ...signals } = measureLine(line);
      const entry = {
        pageNumber: page.pageNumber,
        lineNumber: index + 1,
        cells,
        raw: line,
        ...signals,
      };
      if (cells.some((cell) => cell.length > maxCellLength)) {
        ambiguousLines.push({ ...entry, reason: 'CELL_TOO_LONG' });
      } else if (isCandidateRow) {
        rows.push({ ...entry, rowNumber: rows.length + 1 });
      } else {
        ambiguousLines.push({ ...entry, reason: 'NOT_A_CANDIDATE_ROW' });
      }
    });
  }
  return { rows, ambiguousLines };
}

/**
 * Apply the BR-3.11 candidate-row predicate to one line and report the measurements it used.
 *
 * @param {string} line reconstructed line.
 * @returns {{hasEmail: boolean, nameTokenCount: number, separatorConsistent: boolean,
 *   isCandidateRow: boolean}} measurements and predicate result — no score or classification.
 */
function measureLine(line) {
  const hasEmail = EMAIL_PATTERN.test(line);
  const nameTokenCount = countNameTokens(line);
  const separatorConsistent = CELL_SEPARATOR_PATTERN.test(line);
  return {
    hasEmail,
    nameTokenCount,
    separatorConsistent,
    isCandidateRow: hasEmail || (nameTokenCount >= 2 && separatorConsistent),
  };
}

/**
 * Count whitespace-separated tokens that look like a person name (letters, and `'`, `’`, `.`, `-`).
 *
 * @param {string} line reconstructed line.
 * @returns {number} number of name-like tokens.
 */
function countNameTokens(line) {
  return line
    .split(/\s+/u)
    .filter((token) => /^[\p{L}][\p{L}'’.-]*$/u.test(token)).length;
}

/**
 * Split a line on its tabular separators and trim each cell.
 *
 * @param {string} line reconstructed line.
 * @returns {string[]} cells.
 */
function splitCells(line) {
  return line.split(CELL_SEPARATOR_PATTERN).map((cell) => cell.trim());
}

/**
 * Map a PDF.js error to an internal, content-free failure reason.
 *
 * @param {unknown} error thrown value.
 * @returns {string} fatal reason.
 */
function mapErrorReason(error) {
  const name = error instanceof Error ? error.name : '';
  if (name === 'PasswordException') return 'ENCRYPTED_PDF';
  return 'UNREADABLE_PDF';
}

/**
 * Destroy the PDF.js loading task without letting a cleanup failure mask the outcome.
 *
 * @param {object|null} loadingTask PDF.js loading task, if one was created.
 * @returns {Promise<void>}
 */
async function destroyQuietly(loadingTask) {
  if (loadingTask === null || typeof loadingTask.destroy !== 'function') return;
  try {
    await loadingTask.destroy();
  } catch {
    // Cleanup is best effort: the extraction result is already decided.
  }
}

/**
 * Build a fatal failure result.
 *
 * @param {string} reason one of the internal fatal reasons.
 * @param {object|null} [details] non-content metadata (counts only).
 * @returns {{ok: false, fatal: {reason: string, message: string, details: object|null}}}
 */
function failure(reason, details = null) {
  return {
    ok: false,
    fatal: { reason, message: FATAL_MESSAGES[reason], details },
  };
}

/**
 * Attach empty row collections to a failed extraction so callers always see one shape.
 *
 * @param {object} result failed extraction result.
 * @returns {object} the same result with empty row collections.
 */
function withNoRows(result) {
  return {
    ...result,
    rows: [],
    ambiguousLines: [],
    totalRows: 0,
    validRows: 0,
    invalidRows: 0,
  };
}

/**
 * Convert accepted input to a `Uint8Array` without sharing the caller's buffer.
 *
 * @param {unknown} input caller-provided content.
 * @returns {Uint8Array|null} bytes, or `null` when the type is not supported.
 */
function toUint8Array(input) {
  if (Buffer.isBuffer(input)) return new Uint8Array(input);
  if (input instanceof Uint8Array) return new Uint8Array(input);
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  return null;
}

/**
 * Check for the PDF magic bytes near the start of the file.
 *
 * @param {Uint8Array} bytes PDF bytes.
 * @returns {boolean} whether the magic bytes are present.
 */
function hasPdfMagic(bytes) {
  const head = Buffer.from(bytes.subarray(0, PDF_MAGIC_SCAN_BYTES)).toString(
    'latin1',
  );
  return head.includes(PDF_MAGIC);
}
