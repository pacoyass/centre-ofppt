import multer from 'multer';
import { config } from '../../../core/config/index.js';
import { BadRequestError } from '../../../core/errors/errors.js';

/**
 * Upload handling for the class-import endpoints (`api_contracts.md` § 4).
 *
 * Deliberately separate from `core/middlewares/upload.middleware.js`: that one is
 * disk-backed, image/video-only, and serves the avatar route. Imports need the
 * opposite — the bytes are parsed in memory and written to a uuid-named staging
 * file by `import.service.js`, so nothing client-named ever reaches the
 * filesystem. The two share no configuration and must not share a filter.
 *
 * Memory storage also decides where content can be checked. Multer runs
 * `fileFilter` **before** it buffers the stream, so `file.buffer` does not exist
 * there and the magic-byte test cannot live in it. It runs as the middleware
 * after `single()`, on the finished buffer.
 */

/** The contract's allowlist. `file.mimetype` comes from the request, so it is a hint — never proof. */
const ALLOWED_MIME_TYPES = ['text/csv', 'text/plain', 'application/pdf'];

/** `%PDF`. A PDF must start with it, and a CSV must not. */
const PDF_MAGIC = Buffer.from([0x25, 0x50, 0x44, 0x46]);

/**
 * Tab, LF and CR are the only control bytes a text file may contain. Anything
 * else below 0x20 (NUL, 0x01–0x08, VT, FF, 0x0E–0x1F) means binary: it is what
 * rejects a ZIP (`PK\x03\x04`) or a PNG renamed to `.csv`, without needing a
 * signature for every format that could be uploaded.
 */
const TEXT_CONTROL_BYTES = new Set([0x09, 0x0a, 0x0d]);

/**
 * Markup that is *valid text*, so the binary test cannot catch it — an HTML file
 * named `.csv` is the case the roadmap's exit criteria names explicitly. Matched
 * only at the start of the file, after a BOM and leading whitespace.
 */
const MARKUP_HEAD =
  /^<(?:\?xml|!doctype\s+html|html|head|body|script|meta|link|style|title)\b/i;

/** How much of the file the markup test reads. A doctype never sits further in. */
const MARKUP_SCAN_BYTES = 256;

const MISMATCH_MESSAGE = 'File content does not match its declared MIME type';

const startsWithPdf = (buffer) =>
  buffer.length >= PDF_MAGIC.length &&
  buffer.subarray(0, PDF_MAGIC.length).equals(PDF_MAGIC);

const hasBinaryBytes = (buffer) => {
  for (const byte of buffer) {
    if (byte < 0x20 && !TEXT_CONTROL_BYTES.has(byte)) return true;
  }
  return false;
};

const looksLikeMarkup = (buffer) => {
  // Decoded as UTF-8, not latin1, so a leading BOM arrives as U+FEFF and can be
  // stripped as one character. Under latin1 it would be three (`ï»¿`) and a
  // BOM-prefixed `<!doctype html>` would slip through.
  const head = buffer
    .subarray(0, MARKUP_SCAN_BYTES)
    .toString('utf8')
    .replace(/^\uFEFF/, '')
    .trimStart();

  return MARKUP_HEAD.test(head);
};

/**
 * Validates an in-memory upload's content against its declared type.
 *
 * `application/pdf` is checked positively: the bytes must be a PDF, which is also
 * what rejects an HTML file named `.pdf` (the `fake.pdf` fixture).
 *
 * `text/csv` and `text/plain` have no signature to check positively, so a CSV is
 * defined by what it is not: it cannot be a PDF, it cannot contain control bytes
 * (which is how a ZIP or an image is caught), and it cannot open as markup.
 *
 * @param {{ mimetype: string, buffer?: Buffer }} file
 * @throws {BadRequestError} empty, or content that contradicts the declared type
 */
export function validateImportFile(file) {
  const buffer = file?.buffer;

  if (!buffer || buffer.length === 0) {
    throw new BadRequestError('The uploaded file is empty');
  }

  if (file.mimetype === 'application/pdf') {
    if (!startsWithPdf(buffer)) throw new BadRequestError(MISMATCH_MESSAGE);
    return;
  }

  if (
    startsWithPdf(buffer) ||
    hasBinaryBytes(buffer) ||
    looksLikeMarkup(buffer)
  ) {
    throw new BadRequestError(MISMATCH_MESSAGE);
  }
}

/**
 * The multer instance itself. Its `fileSize` limit raises `MulterError` with
 * `LIMIT_FILE_SIZE`, which the central handler already maps to `413
 * PAYLOAD_TOO_LARGE` (`core/middlewares/error.middleware.js`), so the contract's
 * `413` needs nothing added here.
 */
export const importUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: config.import.maxFileBytes,
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_MIME_TYPES.includes(file.mimetype)) {
      return cb(
        new BadRequestError('Only CSV and PDF files are allowed'),
        false,
      );
    }

    cb(null, true);
  },
});

/**
 * Ready-to-mount chain: the multipart parse, then the content check.
 *
 * @type {import('express').RequestHandler[]}
 */
export const uploadImportFile = [
  importUpload.single('file'),
  (req, _res, next) => {
    if (!req.file) {
      return next(new BadRequestError('No file was uploaded'));
    }

    try {
      validateImportFile(req.file);
      return next();
    } catch (error) {
      return next(error);
    }
  },
];
