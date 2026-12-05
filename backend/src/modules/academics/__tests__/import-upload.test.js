import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { errorHandler } from '../../../core/middlewares/error.middleware.js';
import {
  uploadImportFile,
  validateImportFile,
} from '../middlewares/import-upload.middleware.js';

/**
 * Roadmap 3.6 — the dedicated import upload instance.
 *
 * Two layers, tested separately because they run at different times: multer's
 * `fileFilter` sees only the declared MIME type (it runs before the stream is
 * buffered), and the content check runs afterwards on `file.buffer`. A file that
 * lies about its type has to pass the first and fail the second, which is the
 * whole point of having both.
 *
 * The fixtures are the roadmap's own corpus, read from disk rather than inlined,
 * so these tests fail if a fixture is corrupted.
 */

const FIXTURES = path.resolve(
  import.meta.dirname,
  '../../../__tests__/fixtures/imports',
);

const fixture = (name) => fs.readFileSync(path.join(FIXTURES, name));

/** Built inline: the roadmap ships no ZIP or PNG fixture, and both are attack shapes. */
const ZIP_BYTES = Buffer.from([
  0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00, 0x08, 0x00,
]);
const PNG_BYTES = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(16),
]);

const app = express();
app.post('/import', uploadImportFile, (req, res) => {
  res.status(200).json({
    status: 'success',
    data: {
      mimetype: req.file.mimetype,
      size: req.file.buffer.length,
      // Proves the bytes reached the handler untouched (memory storage).
      head: req.file.buffer.subarray(0, 4).toString('latin1'),
    },
  });
});
app.use(errorHandler);

const post = (buffer, { mimetype, filename = 'file.csv' } = {}) => {
  const call = request(app).post('/import');
  return buffer === null
    ? call.field('classGroupId', 'c1')
    : call.attach('file', buffer, { filename, contentType: mimetype });
};

const expectRejected = async (buffer, options, message) => {
  const response = await post(buffer, options);

  expect(response.status).toBe(400);
  expect(response.body.status).toBe('error');
  if (message) expect(response.body.message).toBe(message);
  return response;
};

describe('import upload — the declared type must be on the allowlist', () => {
  it.each([
    'image/png',
    'image/jpeg',
    'video/mp4',
    'application/zip',
    'text/html',
  ])('rejects %s before reading the file', async (mimetype) => {
    await expectRejected(
      fixture('simple.csv'),
      { mimetype },
      'Only CSV and PDF files are allowed',
    );
  });

  it('accepts the three contract types', async () => {
    for (const [name, mimetype] of [
      ['list.pdf', 'application/pdf'],
      ['simple.csv', 'text/csv'],
      ['simple.csv', 'text/plain'],
    ]) {
      const response = await post(fixture(name), { mimetype });
      expect(response.status, mimetype).toBe(200);
      expect(response.body.data.mimetype, mimetype).toBe(mimetype);
    }
  });

  it('rejects a request with no file', async () => {
    await expectRejected(null, {}, 'No file was uploaded');
  });
});

describe('import upload — the content must match the declared type', () => {
  it('accepts each valid fixture', async () => {
    for (const name of [
      'simple.csv',
      'semicolon.csv',
      'quoted-newline.csv',
      'bom-crlf.csv',
      'duplicates.csv',
      'bad-header.csv',
      'oversize-rows.csv',
      'list.pdf',
      'scanned.pdf',
    ]) {
      // Only the file's *shape* is at stake here; a bad header or too many rows is
      // a parse-time concern owned by the parser and the validator.
      const mimetype = name.endsWith('.pdf') ? 'application/pdf' : 'text/csv';
      const response = await post(fixture(name), { filename: name, mimetype });
      expect(response.status, name).toBe(200);
      expect(response.body.data.size, name).toBe(fixture(name).length);
    }
  });

  it('carries the bytes through unmodified', async () => {
    const response = await post(fixture('simple.csv'), {
      mimetype: 'text/csv',
    });

    expect(response.body.data.head).toBe('Nom,');
  });

  it('rejects HTML sent as a PDF (the fake.pdf fixture)', async () => {
    // The roadmap's exit criterion: an HTML file named `.pdf` fails before parsing.
    await expectRejected(fixture('fake.pdf'), {
      filename: 'fake.pdf',
      mimetype: 'application/pdf',
    });
  });

  it('rejects HTML sent as a CSV', async () => {
    // Also an exit criterion, and the reason a text check alone is not enough:
    // HTML is perfectly valid text.
    await expectRejected(fixture('fake.pdf'), {
      filename: 'liste.csv',
      mimetype: 'text/csv',
    });
  });

  it('rejects HTML sent as text/plain', async () => {
    await expectRejected(fixture('fake.pdf'), {
      filename: 'liste.txt',
      mimetype: 'text/plain',
    });
  });

  it('rejects a ZIP sent as a PDF', async () => {
    // The roadmap's other exit criterion. A PDF is checked positively, so a ZIP
    // cannot pass however it is named.
    await expectRejected(ZIP_BYTES, {
      filename: 'liste.pdf',
      mimetype: 'application/pdf',
    });
  });

  it('rejects a ZIP sent as a CSV', async () => {
    // Caught by the control-byte test, not by a ZIP signature.
    await expectRejected(ZIP_BYTES, {
      filename: 'liste.csv',
      mimetype: 'text/csv',
    });
  });

  it('rejects a PNG sent as a CSV', async () => {
    await expectRejected(PNG_BYTES, {
      filename: 'liste.csv',
      mimetype: 'text/csv',
    });
  });

  it('rejects a PDF sent as a CSV', async () => {
    // The bytes are text, so only the explicit PDF check catches this one.
    await expectRejected(fixture('list.pdf'), {
      filename: 'liste.csv',
      mimetype: 'text/csv',
    });
  });

  it('rejects an empty file', async () => {
    await expectRejected(Buffer.alloc(0), { mimetype: 'text/csv' });
  });
});

describe('import upload — the size limit is the contract limit', () => {
  it('rejects a file over IMPORT_MAX_FILE_BYTES with 413', async () => {
    const oversize = Buffer.alloc(40 * 1024 * 1024, 0x61); // 40 MB of 'a'
    const response = await post(oversize, { mimetype: 'text/csv' });

    expect(response.status).toBe(413);
    expect(response.body.status).toBe('error');
    expect(response.body.code ?? response.body.errors?.[0]?.code).toBe(
      'PAYLOAD_TOO_LARGE',
    );
  });
});

describe('validateImportFile — the content rule on its own', () => {
  const file = (buffer, mimetype = 'text/csv') => ({ buffer, mimetype });

  it('accepts ordinary CSV text, including tabs and CRLF', () => {
    expect(() =>
      validateImportFile(
        file(Buffer.from('Nom\tPrénom\r\nEl Amrani\tYassine')),
      ),
    ).not.toThrow();
  });

  it('accepts a UTF-8 BOM before a CSV header', () => {
    // The `bom-crlf.csv` fixture starts with EF BB BF; a BOM is not binary and
    // must not be mistaken for markup either.
    expect(() =>
      validateImportFile(file(fixture('bom-crlf.csv'))),
    ).not.toThrow();
  });

  it('rejects markup behind a BOM or leading whitespace', () => {
    for (const head of [
      '\uFEFF<!doctype html><html></html>',
      '\n\n   <html lang="en">',
      '\t<?xml version="1.0"?>',
      '<script>alert(1)</script>',
    ]) {
      expect(() => validateImportFile(file(Buffer.from(head))), head).toThrow();
    }
  });

  it('does not treat a bare "<" in data as markup', () => {
    // Only the known opening tokens are refused, so a CSV cell may contain "<".
    expect(() =>
      validateImportFile(file(Buffer.from('Nom,Note\nEl Amrani,< 10'))),
    ).not.toThrow();
  });

  it('rejects a missing or empty buffer', () => {
    for (const value of [undefined, null, Buffer.alloc(0)]) {
      expect(() => validateImportFile(file(value))).toThrow();
    }
  });

  it('accepts a PDF only when it starts with %PDF', () => {
    expect(() =>
      validateImportFile(file(fixture('list.pdf'), 'application/pdf')),
    ).not.toThrow();
    expect(() =>
      validateImportFile(file(Buffer.from('not a pdf'), 'application/pdf')),
    ).toThrow();
  });
});
