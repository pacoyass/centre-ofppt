import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  CSV_DELIMITER_CANDIDATES,
  DEFAULT_MAX_CELL_LENGTH,
  DEFAULT_MAX_ROWS,
  decodeCsvContent,
  detectDelimiter,
  mapHeaderCell,
  normalizeHeaderCell,
  parseCsvCandidate,
} from '../services/csv-parser.js';

/**
 * Roadmap item 3.2 — pure CSV candidate parser (`docs/architecture/business_rules.md` § 3.2).
 *
 * Isolated from PostgreSQL and Redis: the module under test is pure and performs no I/O, so these
 * tests pass with no database, no Redis, and no environment variables. Duplicate classification,
 * field validation and every persistence concern are deliberately out of scope of this module.
 */

const fixture = (name) =>
  readFileSync(
    new URL(`../../../__tests__/fixtures/imports/${name}`, import.meta.url),
  );

describe('csv-parser — delimiter detection (BR-3.7)', () => {
  it('uses a comma when the header is comma-separated', () => {
    expect(detectDelimiter('Nom,Prénom,Email')).toBe(',');
  });

  it('uses a semicolon when the header is semicolon-separated', () => {
    expect(detectDelimiter('nom;prénom;email;n°')).toBe(';');
  });

  it('ignores separators inside quoted header cells', () => {
    expect(detectDelimiter('"Nom;X";"Prénom";Email')).toBe(';');
    expect(detectDelimiter('"Nom,X",Prénom,Email')).toBe(',');
  });

  it('falls back to the first candidate on a tie, and to a comma when no separator is present', () => {
    expect(detectDelimiter('Nom,Prénom;Email')).toBe(
      CSV_DELIMITER_CANDIDATES[0],
    );
    expect(detectDelimiter('Nom')).toBe(',');
    expect(detectDelimiter('')).toBe(',');
  });
});

describe('csv-parser — header normalisation and aliases (BR-3.8)', () => {
  it('normalises case, accents, BOM and surrounding spaces', () => {
    expect(normalizeHeaderCell('  PRÉNOM  ')).toBe('prenom');
    expect(normalizeHeaderCell('\uFEFFNom')).toBe('nom');
  });

  it('maps the documented aliases to import fields', () => {
    expect(mapHeaderCell('Nom')).toBe('lastName');
    expect(mapHeaderCell('name')).toBe('lastName');
    expect(mapHeaderCell('prénom')).toBe('firstName');
    expect(mapHeaderCell('prenom')).toBe('firstName');
    expect(mapHeaderCell('E-Mail')).toBe('email');
    expect(mapHeaderCell('n°')).toBe('studentNumber');
    expect(mapHeaderCell('numero')).toBe('studentNumber');
    expect(mapHeaderCell('massar')).toBe('studentNumber');
    expect(mapHeaderCell('code')).toBe('studentNumber');
    expect(mapHeaderCell('cne')).toBe('studentNumber');
  });

  it('does not map unknown headers or inherited object keys', () => {
    expect(mapHeaderCell('Adresse')).toBeNull();
    expect(mapHeaderCell('constructor')).toBeNull();
    expect(mapHeaderCell('toString')).toBeNull();
    expect(mapHeaderCell(undefined)).toBeNull();
  });
});

describe('csv-parser — comma fixture (BR-3.7)', () => {
  const result = parseCsvCandidate(fixture('simple.csv'));

  it('maps the French header and reads every row', () => {
    expect(result.ok).toBe(true);
    expect(result.fatal).toBeNull();
    expect(result.encoding).toBe('utf-8');
    expect(result.delimiter).toBe(',');
    expect(result.header.cells).toEqual(['Nom', 'Prénom', 'Email']);
    expect(result.header.detectedColumns).toEqual({
      lastName: 'Nom',
      firstName: 'Prénom',
      email: 'Email',
    });
    expect(result.totalRows).toBe(3);
    expect(result.invalidRows).toBe(0);
  });

  it('numbers rows by their 1-based source line, header first', () => {
    expect(result.rows.map((row) => row.rowNumber)).toEqual([2, 3, 4]);
  });

  it('unescapes doubled quotes and keeps the cells as parsed', () => {
    expect(result.rows[1].raw).toEqual([
      'Ben "Ali"',
      'Sara',
      'sara.benali@example.ma',
    ]);
    expect(result.rows[1].values).toEqual({
      firstName: 'Sara',
      lastName: 'Ben "Ali"',
      email: 'sara.benali@example.ma',
      studentNumber: null,
    });
  });
});

describe('csv-parser — semicolon fixture (BR-3.7, BR-3.8)', () => {
  const result = parseCsvCandidate(fixture('semicolon.csv'));

  it('detects the semicolon delimiter and the legacy number-lookup column', () => {
    expect(result.ok).toBe(true);
    expect(result.delimiter).toBe(';');
    expect(result.header.detectedColumns.studentNumber).toBe('n°');
    expect(result.rows[0].values).toEqual({
      firstName: 'John',
      lastName: 'Doe',
      email: 'john.doe@example.ma',
      studentNumber: '20260001',
    });
  });
});

describe('csv-parser — quoting, line endings and BOM (BR-3.7)', () => {
  it('keeps a quoted newline inside one cell and reports the row start line', () => {
    const result = parseCsvCandidate(fixture('quoted-newline.csv'));

    expect(result.ok).toBe(true);
    expect(result.totalRows).toBe(2);
    expect(result.rows[0].raw[0]).toBe('Multi\nLigne');
    expect(result.rows.map((row) => row.rowNumber)).toEqual([2, 4]);
    expect(result.invalidRows).toBe(0);
  });

  it('strips a UTF-8 BOM from a CRLF file', () => {
    const bytes = fixture('bom-crlf.csv');

    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);

    const result = parseCsvCandidate(bytes);
    expect(result.ok).toBe(true);
    expect(result.encoding).toBe('utf-8');
    expect(result.header.cells[0]).toBe('Nom');
    expect(result.header.detectedColumns.firstName).toBe('Prénom');
    expect(result.validRows).toBe(2);
    expect(result.rows.map((row) => row.rowNumber)).toEqual([2, 3]);
  });

  it('reads an LF-only file without a trailing newline', () => {
    const result = parseCsvCandidate(
      'Nom,Prénom,Email\nDoe,John,john.doe@example.ma',
    );

    expect(result.ok).toBe(true);
    expect(result.totalRows).toBe(1);
    expect(result.rows[0].rowNumber).toBe(2);
  });
});

describe('csv-parser — CSV text guard (BR-3.2, AC-08)', () => {
  it('falls back to Windows-1252 for legacy single-byte exports', () => {
    const bytes = Buffer.from(
      'Nom,Prénom,Email\nDoe,Jean,jean@example.ma\n',
      'latin1',
    );
    const result = parseCsvCandidate(bytes);

    expect(result.encoding).toBe('windows-1252');
    expect(result.ok).toBe(true);
    expect(result.header.detectedColumns.firstName).toBe('Prénom');
  });

  it('rejects NUL bytes as non-text content', () => {
    const result = parseCsvCandidate(
      Buffer.from('Nom,Prénom,Email\u0000\nDoe,John,john.doe@example.ma\n'),
    );

    expect(result.ok).toBe(false);
    expect(result.fatal.reason).toBe('NOT_TEXT_BYTES');
    expect(result.rows).toEqual([]);
  });

  it('rejects HTML content masquerading as a CSV file', () => {
    const result = parseCsvCandidate(
      Buffer.from('<html><body>Nom,Prénom,Email</body></html>'),
    );

    expect(result.ok).toBe(false);
    expect(result.fatal.reason).toBe('HTML_CONTENT');
  });

  it('rejects an unsupported input type', () => {
    const result = parseCsvCandidate(42);

    expect(result.ok).toBe(false);
    expect(result.fatal.reason).toBe('UNSUPPORTED_INPUT');
  });

  it('accepts a plain string and reports the detected encoding', () => {
    const decoded = decodeCsvContent('Nom,Prénom,Email\n');

    expect(decoded).toEqual({
      ok: true,
      encoding: 'utf-8',
      text: 'Nom,Prénom,Email\n',
    });
  });
});

describe('csv-parser — header mapping failures (BR-3.9)', () => {
  it('aborts the batch when a required column is missing', () => {
    const result = parseCsvCandidate(fixture('bad-header.csv'));

    expect(result.ok).toBe(false);
    expect(result.fatal.reason).toBe('MISSING_REQUIRED_COLUMNS');
    expect(result.fatal.details.missingColumns).toEqual(['email']);
    expect(result.rows).toEqual([]);
  });

  it('aborts when the header has no recognisable column at all', () => {
    const result = parseCsvCandidate('Adresse,Ville\nRue 1,Casablanca\n');

    expect(result.ok).toBe(false);
    expect(result.fatal.reason).toBe('MISSING_REQUIRED_COLUMNS');
    expect(result.fatal.details.missingColumns).toEqual([
      'firstName',
      'lastName',
      'email',
    ]);
  });

  it('maps a duplicated header cell once, keeping the first occurrence', () => {
    const result = parseCsvCandidate(
      'Nom,Prénom,Email,Email\nDoe,John,first@example.ma,second@example.ma\n',
    );

    expect(result.ok).toBe(true);
    expect(result.header.detectedColumns.email).toBe('Email');
    expect(result.rows[0].values.email).toBe('first@example.ma');
  });

  it('reports an empty file', () => {
    const result = parseCsvCandidate('   \n\n');

    expect(result.ok).toBe(false);
    expect(result.fatal.reason).toBe('EMPTY_FILE');
  });
});

describe('csv-parser — row-level errors (BR-3.5, BR-3.10)', () => {
  const result = parseCsvCandidate(fixture('oversize-rows.csv'));

  it('keeps every data row and flags the malformed ones', () => {
    expect(result.ok).toBe(true);
    expect(result.totalRows).toBe(4);
    expect(result.validRows).toBe(1);
    expect(result.invalidRows).toBe(3);
    expect(result.rows.map((row) => row.rowNumber)).toEqual([2, 3, 4, 5]);
  });

  it('marks a short row invalid without padding it', () => {
    const [shortRow] = result.rows;

    expect(shortRow.raw).toEqual(['Doe', 'John']);
    expect(shortRow.validationErrors).toEqual([
      { field: 'row', message: 'Row has 2 field(s) but the header has 3.' },
    ]);
  });

  it('marks a long row invalid', () => {
    expect(result.rows[1].raw).toHaveLength(4);
    expect(result.rows[1].validationErrors).toEqual([
      { field: 'row', message: 'Row has 4 field(s) but the header has 3.' },
    ]);
  });

  it('marks a cell above the length cap invalid against its mapped field', () => {
    expect(result.rows[2].raw[2]).toHaveLength(211);
    expect(result.rows[2].validationErrors).toEqual([
      { field: 'email', message: 'Cell exceeds the 200-character limit.' },
    ]);
  });

  it('accepts the well-formed row', () => {
    expect(result.rows[3].validationErrors).toEqual([]);
    expect(result.rows[3].values).toEqual({
      firstName: 'Rita',
      lastName: 'Good',
      email: 'rita.good@example.ma',
      studentNumber: null,
    });
  });

  it('honours a lower cell-length cap', () => {
    const capped = parseCsvCandidate(fixture('simple.csv'), {
      maxCellLength: 3,
    });

    expect(capped.invalidRows).toBe(3);
    expect(capped.rows[0].validationErrors).toEqual([
      { field: 'firstName', message: 'Cell exceeds the 3-character limit.' },
      { field: 'email', message: 'Cell exceeds the 3-character limit.' },
    ]);
    expect(capped.rows[2].validationErrors).toHaveLength(3);
  });
});

describe('csv-parser — parse-level caps (BR-3.4)', () => {
  it('aborts the whole parse when the row cap is exceeded', () => {
    const result = parseCsvCandidate(fixture('oversize-rows.csv'), {
      maxRows: 3,
    });

    expect(result.ok).toBe(false);
    expect(result.fatal.reason).toBe('ROW_CAP_EXCEEDED');
    expect(result.fatal.details).toEqual({ maxRows: 3, rowCount: 4 });
    expect(result.rows).toEqual([]);
  });

  it('accepts a file with exactly the cap number of rows', () => {
    const result = parseCsvCandidate(fixture('oversize-rows.csv'), {
      maxRows: 4,
    });

    expect(result.ok).toBe(true);
    expect(result.totalRows).toBe(4);
  });

  it('publishes the documented defaults without reading configuration', () => {
    expect(DEFAULT_MAX_ROWS).toBe(1000);
    expect(DEFAULT_MAX_CELL_LENGTH).toBe(200);
  });
});

describe('csv-parser — boundaries left to later slices', () => {
  it('does not classify duplicates: both rows survive parsing unchanged', () => {
    const result = parseCsvCandidate(fixture('duplicates.csv'));

    expect(result.ok).toBe(true);
    expect(result.totalRows).toBe(2);
    expect(result.rows[0].values.email).toBe('john.doe@example.ma');
    expect(result.rows[1].values.email).toBe('john.doe@example.ma');
    expect(result.rows[0]).not.toHaveProperty('duplicateKind');
    expect(result.rows[0]).not.toHaveProperty('resolution');
  });

  it('does not validate required fields or email syntax: that is the validator slice', () => {
    const result = parseCsvCandidate('Nom,Prénom,Email\n,,not-an-email\n');

    expect(result.ok).toBe(true);
    expect(result.validRows).toBe(1);
    expect(result.rows[0].values).toEqual({
      firstName: '',
      lastName: '',
      email: 'not-an-email',
      studentNumber: null,
    });
  });

  it('skips blank lines without turning them into rows', () => {
    const result = parseCsvCandidate(
      '\n\nNom,Prénom,Email\n\nDoe,John,john.doe@example.ma\n',
    );

    expect(result.ok).toBe(true);
    expect(result.totalRows).toBe(1);
    expect(result.rows[0].rowNumber).toBe(5);
  });
});
