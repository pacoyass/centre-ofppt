import fs from 'node:fs';
import multer from 'multer';
import { BadRequestError } from '../errors/errors.js';

// Ensure upload directory exists
const uploadDir = 'public/uploads';
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

// Stored extension is derived from the validated MIME type, never from the
// client-controlled originalname, so nothing uploadable can land on disk as
// .html/.svg or any other active-content type and be served that way by
// express.static. Keys must stay in sync with the fileFilter allowlist.
const EXT_BY_MIME = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/ogg': '.ogg',
};

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, uploadDir);
  },
  filename: (_req, file, cb) => {
    // fileFilter has already gated file.mimetype to the allowlist above.
    const ext = EXT_BY_MIME[file.mimetype] ?? '';
    const uniqueSuffix = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
    // Strip original filename entirely — use safe generated name
    cb(null, `${file.fieldname}-${uniqueSuffix}${ext}`);
  },
});

// Magic bytes per MIME type to validate file content independently of HTTP
// headers. Each entry is a list of [offset, bytes] checks that must ALL match;
// offsets allow signatures that start after the first bytes (WEBP at 8, MP4
// 'ftyp' at 4).
const MAGIC_BYTES = {
  'image/jpeg': [[0, [0xff, 0xd8, 0xff]]],
  'image/png': [[0, [0x89, 0x50, 0x4e, 0x47]]],
  'image/webp': [
    [0, [0x52, 0x49, 0x46, 0x46]], // 'RIFF'
    [8, [0x57, 0x45, 0x42, 0x50]], // 'WEBP'
  ],
  'image/gif': [[0, [0x47, 0x49, 0x46, 0x38]]],
  'video/mp4': [[4, [0x66, 0x74, 0x79, 0x70]]], // 'ftyp'
  'video/webm': [[0, [0x1a, 0x45, 0xdf, 0xa3]]],
  'video/ogg': [[0, [0x4f, 0x67, 0x67, 0x53]]], // 'OggS'
};

function validateMagicBytes(filepath, mimeType) {
  const checks = MAGIC_BYTES[mimeType];
  if (!checks) return false;

  const fd = fs.openSync(filepath, 'r');
  const buffer = Buffer.alloc(16);
  fs.readSync(fd, buffer, 0, 16, 0);
  fs.closeSync(fd);

  return checks.every(([offset, sig]) => {
    for (let i = 0; i < sig.length; i++) {
      if (buffer[offset + i] !== sig[i]) return false;
    }
    return true;
  });
}

const fileFilter = (_req, file, cb) => {
  const allowedTypes = [
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/gif',
    'video/mp4',
    'video/webm',
    'video/ogg',
  ];

  if (!allowedTypes.includes(file.mimetype)) {
    return cb(
      new BadRequestError(
        'Only images (JPEG, PNG, WEBP, GIF) and videos (MP4, WEBM, OGG) are allowed',
      ),
      false,
    );
  }

  cb(null, true);
};

const SIZE_LIMITS = {
  image: 5 * 1024 * 1024,
  video: 15 * 1024 * 1024,
};

export const upload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: 15 * 1024 * 1024,
  },
});

export function validateUploadedFile(filepath, mimeType) {
  const category = mimeType.startsWith('video/') ? 'video' : 'image';
  const stats = fs.statSync(filepath);
  const limit = SIZE_LIMITS[category];

  if (stats.size > limit) {
    fs.unlinkSync(filepath);
    throw new BadRequestError(
      `${category === 'video' ? 'Video' : 'Image'} exceeds maximum size of ${limit / 1024 / 1024}MB`,
    );
  }

  if (!validateMagicBytes(filepath, mimeType)) {
    fs.unlinkSync(filepath);
    throw new BadRequestError(
      'File content does not match its declared MIME type',
    );
  }
}
