import { parse } from 'csv-parse/sync';

/**
 * Pure CSV candidate parser for the class-list import (roadmap item 3.2, Phase 3).
 *
 * Scope: this module turns raw uploaded bytes into deterministic, staged rows. It performs no I/O,
 * opens no database connection, knows nothing about HTTP, and never persists anything.
 *
 * Rules implemented here, from `docs/architecture/business_rules.md`:
 * - BR-3.7  **[C]** deterministic RFC 4180 subset: `,`/`;` detection from the header line (majority of
 *           separators outside quotes), `"` quoting with doubled `""` escapes, CRLF/LF record endings,
 *           UTF-8 BOM stripped.
 * - BR-3.2  **[P]** CSV text guard: NUL bytes reject the file, otherwise strict UTF-8 with a
 *           Windows-1252 fallback.
 * - BR-3.4  **[P]** row cap (`DEFAULT_MAX_ROWS`), exceeded => the whole parse aborts.
 * - BR-3.5  **[P]** cell-length cap (`DEFAULT_MAX_CELL_LENGTH`), over-long cells mark the row invalid.
 * - BR-3.8  **[P]** first non-empty line is the header; column targets are inferred from the known
 *           aliases and legacy number-lookup headers.
 * - BR-3.9  **[P]** missing required columns abort the batch with a mapping error.
 * - BR-3.10 **[P]** rows whose field count differs from the header are invalid rows, never padded.
 *
 * Deliberate boundaries — implemented elsewhere, never faked here:
 * - Upload-time acceptance (MIME allowlist, magic bytes, size cap, `public/uploads` rule) is the
 *   file-acceptance deliverable 3.6; this module only rejects content that cannot be CSV *text*.
 * - Field validation, email syntax, required-field semantics, duplicate classification and default
 *   resolutions (BR-3.14 ... BR-3.17) belong to `import-validator.js` (item 3.4).
 * - PDF/OCR extraction (item 3.3) and every persistence, credential, route and service concern
 *   (items 3.5 ... 3.9) are out of scope.
 * - Fatal reasons are internal strings, not public error codes: mapping a reason to an HTTP status and
 *   a contract error code belongs to the service/route slice.
 *
 * Interpretations recorded rather than invented silently (the contract does not fix these):
 * - `name` is treated as a family-name alias (`lastName`), alongside `nom`.
 * - `raw` is the row's cells exactly as parsed, in header order.
 * - `rowNumber` is the 1-based source line where the row starts (header line = 1), so a row containing
 *   a quoted newline keeps the number of its first line.
 * - `values` uses `null` for a target with no mapped column or with no cell in a short row; a present
 *   but empty cell stays an empty string, because validation and normalisation belong to item 3.4.
 * - A duplicated header cell maps once: the first occurrence wins.
 * - A leading `<` marks the content as HTML (AC-08 parse-side guard). Records with an unterminated
 *   quote abort the whole parse, because the library cannot recover a field boundary.
 * - UTF-16 input is not supported: it is not valid UTF-8, it decodes as Windows-1252, and it cannot
 *   produce a recognised header.
 */

export const DEFAULT_MAX_ROWS = 1000;
export const DEFAULT_MAX_CELL_LENGTH = 200;
export const CSV_DELIMITER_CANDIDATES = [',', ';'];
export const CSV_RECORD_DELIMITERS = ['\r\n', '\n'];
export const REQUIRED_COLUMN_TARGETS = ['firstName', 'lastName', 'email'];
export const IMPORT_FIELD_TARGETS = [
  'firstName',
  'lastName',
  'email',
  'studentNumber',
];

const ROW_FIELD = 'row';
const BOM = '\uFEFF';

/** Normalised header text to import field. A `Map` avoids prototype-key lookups on file-supplied text. */
const HEADER_ALIASES = new Map([
  ['nom', 'lastName'],
  ['name', 'lastName'],
  ['prenom', 'firstName'],
  ['email', 'email'],
  ['e-mail', 'email'],
  ['n°', 'studentNumber'],
  ['numero', 'studentNumber'],
  ['massar', 'studentNumber'],
  ['code', 'studentNumber'],
  ['cne', 'studentNumber'],
]);

const FATAL_MESSAGES = {
  UNSUPPORTED_INPUT: 'CSV content must be a Buffer, a Uint8Array or a string.',
  NOT_TEXT_BYTES: 'The file contains NUL bytes, so it is not a text CSV file.',
  UNDECODABLE_TEXT: 'The file is neither valid UTF-8 nor Windows-1252 text.',
  HTML_CONTENT:
    'The file starts with HTML markup, so it is not a CSV class list.',
  EMPTY_FILE: 'The file has no header line.',
  UNREADABLE_CSV: 'The file could not be parsed as CSV.',
};

/** Normalise a header cell to a comparison key: no BOM, no diacritics, collapsed spaces, lowercase. */
export function normalizeHeaderCell(value) {
  return String(value ?? '')
    .replace(/\uFEFF/g, '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** Map a raw header cell to an import field, or `null` when the header is not a known alias. */
export function mapHeaderCell(value) {
  return HEADER_ALIASES.get(normalizeHeaderCell(value)) ?? null;
}

/** Pick `,` or `;` by the majority of separators outside quoted sections of the header line. */
export function detectDelimiter(headerLine = '') {
  let delimiter = CSV_DELIMITER_CANDIDATES[0];
  let highest = 0;
  for (const candidate of CSV_DELIMITER_CANDIDATES) {
    const count = countOutsideQuotes(headerLine, candidate);
    if (count > highest) {
      delimiter = candidate;
      highest = count;
    }
  }
  return delimiter;
}

/** Decode uploaded CSV content to text, rejecting content that cannot be a CSV text file. */
export function decodeCsvContent(input) {
  if (typeof input === 'string') {
    if (input.includes('\u0000'))
      return { ok: false, fatal: fatalError('NOT_TEXT_BYTES') };
    return { ok: true, encoding: 'utf-8', text: stripBom(input) };
  }
  if (!Buffer.isBuffer(input) && !(input instanceof Uint8Array)) {
    return { ok: false, fatal: fatalError('UNSUPPORTED_INPUT') };
  }
  const bytes = Buffer.isBuffer(input) ? input : Buffer.from(input);
  if (bytes.includes(0))
    return { ok: false, fatal: fatalError('NOT_TEXT_BYTES') };
  try {
    return {
      ok: true,
      encoding: 'utf-8',
      text: stripBom(decodeStrict(bytes, 'utf-8')),
    };
  } catch {
    // Not valid UTF-8: fall back to the legacy single-byte encoding allowed by BR-3.2.
  }
  try {
    return {
      ok: true,
      encoding: 'windows-1252',
      text: stripBom(decodeStrict(bytes, 'windows-1252')),
    };
  } catch {
    return { ok: false, fatal: fatalError('UNDECODABLE_TEXT') };
  }
}

/**
 * Parse a CSV candidate.
 *
 * @param {Buffer|Uint8Array|string} input raw upload content.
 * @param {{maxRows?: number, maxCellLength?: number}} [options] documented-default overrides.
 * @returns {{
 *   ok: boolean,
 *   fatal: {reason: string, message: string, details: object|null}|null,
 *   encoding: string|null,
 *   delimiter: string|null,
 *   header: {cells: string[], detectedColumns: object}|null,
 *   rows: Array<{rowNumber: number, raw: string[], values: object, validationErrors: Array<{field: string, message: string}>}>,
 *   totalRows: number,
 *   validRows: number,
 *   invalidRows: number,
 * }} every key is always present; rows are empty when `fatal` is set.
 */
export function parseCsvCandidate(input, options = {}) {
  const maxRows = options.maxRows ?? DEFAULT_MAX_ROWS;
  const maxCellLength = options.maxCellLength ?? DEFAULT_MAX_CELL_LENGTH;

  const decoded = decodeCsvContent(input);
  if (!decoded.ok) return createResult({ fatal: decoded.fatal });
  const { text, encoding } = decoded;

  if (/^\s*</.test(text))
    return createResult({ encoding, fatal: fatalError('HTML_CONTENT') });

  const headerLine = firstNonEmptyLine(text);
  if (!headerLine)
    return createResult({ encoding, fatal: fatalError('EMPTY_FILE') });
  const delimiter = detectDelimiter(headerLine);

  const records = collectRecords(text, delimiter);
  if (!records.ok) {
    return createResult({
      encoding,
      delimiter,
      fatal: fatalError('UNREADABLE_CSV', { code: records.code }),
    });
  }
  if (records.list.length === 0)
    return createResult({
      encoding,
      delimiter,
      fatal: fatalError('EMPTY_FILE'),
    });

  const [headerRecord, ...dataRecords] = records.list;
  const { detectedColumns, columnIndexes } = mapColumns(headerRecord.record);
  const missingColumns = REQUIRED_COLUMN_TARGETS.filter(
    (target) => !columnIndexes.has(target),
  );
  if (missingColumns.length > 0) {
    return createResult({
      encoding,
      delimiter,
      fatal: fatalError('MISSING_REQUIRED_COLUMNS', { missingColumns }),
    });
  }
  if (dataRecords.length > maxRows) {
    return createResult({
      encoding,
      delimiter,
      fatal: fatalError('ROW_CAP_EXCEEDED', {
        maxRows,
        rowCount: dataRecords.length,
      }),
    });
  }

  const rows = [];
  let previousEndLine = headerRecord.endLine;
  let previousEmptyLines = headerRecord.emptyLines;
  for (const { record, endLine, emptyLines } of dataRecords) {
    const rowNumber = previousEndLine + (emptyLines - previousEmptyLines) + 1;
    previousEndLine = endLine;
    previousEmptyLines = emptyLines;
    rows.push(
      buildRow({
        cells: record,
        rowNumber,
        headerCells: headerRecord.record,
        columnIndexes,
        maxCellLength,
      }),
    );
  }

  return createResult({
    encoding,
    delimiter,
    header: { cells: headerRecord.record, detectedColumns },
    rows,
  });
}

function createResult({
  encoding = null,
  delimiter = null,
  header = null,
  rows = [],
  fatal = null,
}) {
  const validRows = rows.filter(
    (row) => row.validationErrors.length === 0,
  ).length;
  return {
    ok: fatal === null,
    fatal,
    encoding,
    delimiter,
    header,
    rows,
    totalRows: rows.length,
    validRows,
    invalidRows: rows.length - validRows,
  };
}

function fatalError(reason, details = null) {
  return { reason, message: FATAL_MESSAGES[reason], details };
}

function stripBom(text) {
  return text.startsWith(BOM) ? text.slice(1) : text;
}

function decodeStrict(bytes, encoding) {
  return new TextDecoder(encoding, { fatal: true }).decode(bytes);
}

function firstNonEmptyLine(text) {
  for (const line of text.split(/\r\n|\n|\r/)) {
    if (line.trim() !== '') return line;
  }
  return '';
}

function countOutsideQuotes(line, character) {
  let count = 0;
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const current = line[index];
    if (current === '"') {
      if (quoted && line[index + 1] === '"') {
        index += 1;
        continue;
      }
      quoted = !quoted;
      continue;
    }
    if (!quoted && current === character) count += 1;
  }
  return count;
}

function collectRecords(text, delimiter) {
  const list = [];
  try {
    parse(text, {
      bom: true,
      delimiter,
      escape: '"',
      quote: '"',
      record_delimiter: CSV_RECORD_DELIMITERS,
      relax_column_count: true,
      skip_empty_lines: true,
      on_record: (record, context) => {
        list.push({
          record,
          endLine: context.lines,
          emptyLines: context.empty_lines,
        });
        return null;
      },
    });
  } catch (error) {
    return { ok: false, code: error.code ?? null, list };
  }
  return { ok: true, code: null, list };
}

function mapColumns(headerCells) {
  const detectedColumns = {};
  const columnIndexes = new Map();
  headerCells.forEach((cell, index) => {
    const target = mapHeaderCell(cell);
    if (target === null || columnIndexes.has(target)) return;
    detectedColumns[target] = cell;
    columnIndexes.set(target, index);
  });
  return { detectedColumns, columnIndexes };
}

function buildRow({
  cells,
  rowNumber,
  headerCells,
  columnIndexes,
  maxCellLength,
}) {
  const values = {};
  for (const target of IMPORT_FIELD_TARGETS) {
    const index = columnIndexes.get(target);
    values[target] = index === undefined ? null : (cells[index] ?? null);
  }

  const validationErrors = [];
  if (cells.length !== headerCells.length) {
    validationErrors.push({
      field: ROW_FIELD,
      message: `Row has ${cells.length} field(s) but the header has ${headerCells.length}.`,
    });
  }
  cells.forEach((cell, index) => {
    if (typeof cell !== 'string' || cell.length <= maxCellLength) return;
    validationErrors.push({
      field: resolveFieldLabel(index, headerCells, columnIndexes),
      message: `Cell exceeds the ${maxCellLength}-character limit.`,
    });
  });

  return { rowNumber, raw: cells, values, validationErrors };
}

function resolveFieldLabel(index, headerCells, columnIndexes) {
  for (const [target, targetIndex] of columnIndexes) {
    if (targetIndex === index) return target;
  }
  return headerCells[index] ?? `column ${index + 1}`;
}
