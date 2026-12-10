import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import { MAX_ARTIFACT_BYTES } from '../domain/artifact-limits.js';

/**
 * Storage for generated Packet Tracer `.pka` artifacts.
 *
 * ## Why this is not `public/uploads`
 *
 * The existing upload middleware writes under `public/uploads`, which
 * `express.static` serves. A `.pka` is an executable-ish simulation artifact and
 * must never be retrievable by URL: publication is an authorisation decision, not
 * a filesystem fact. This store therefore lives outside `public/` entirely and
 * every read goes through a service that has already checked ownership.
 *
 * The upload allowlist is also left alone. It accepts images and video and
 * rejects `.pka` by design; widening it to carry practical exams would undo a
 * deliberate control. Artifacts arrive through the adapter report, not through a
 * teacher's multipart request.
 *
 * ## Content addressing
 *
 * Each artifact is named after its own SHA-256. Two consequences matter:
 * re-running a test whose result is byte-identical does not consume more disk,
 * and a file whose bytes were altered no longer matches the name it lives under —
 * so tampering is visible without a separate integrity table.
 *
 * ## Atomicity
 *
 * Writes go to a temporary name in the same directory and are then renamed.
 * `rename` within a filesystem is atomic, so a crash mid-write cannot leave a
 * truncated file that later reads as valid. A partial file would be worse than no
 * file: the row would say "artifact exists" and the bytes would be garbage.
 */

/** Default root. Overridable for tests and for a mounted volume in production. */
export const DEFAULT_STORAGE_ROOT = path.resolve(
  process.cwd(),
  'storage',
  'packet-tracer',
);

/**
 * Re-exported so callers that only care about "how big may an artifact be" do not
 * have to know that the size budget lives in `domain/`. `artifact-store.test.js`
 * and `writeArtifact` below both use it, and the schema and the body parser read
 * the derived limits from the same module.
 */
export {
  MAX_ARTIFACT_BASE64_CHARS,
  MAX_ARTIFACT_BYTES,
  REPORT_BODY_OVERHEAD_BYTES,
  REPORT_JSON_LIMIT_BYTES,
} from '../domain/artifact-limits.js';

const storageRoot = () =>
  process.env.PACKET_TRACER_STORAGE_DIR || DEFAULT_STORAGE_ROOT;

/**
 * True when `candidate` stays inside `root` once resolved.
 *
 * The keys this module produces are generated, never supplied by a caller, so
 * this is defence in depth rather than an active input check — but a storage key
 * does round-trip through the database, and a row written by a future migration
 * or an operator must not be able to address `../../.env`.
 *
 * @param {string} root
 * @param {string} candidate
 * @returns {boolean}
 */
const isInside = (root, candidate) => {
  const relative = path.relative(root, candidate);
  return (
    relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative)
  );
};

/**
 * Two-level fan-out over the digest, so one directory never accumulates tens of
 * thousands of entries on filesystems that degrade there.
 *
 * @param {string} sha256
 * @returns {string} relative storage key, POSIX separators
 */
const keyForDigest = (sha256) =>
  `${sha256.slice(0, 2)}/${sha256.slice(2, 4)}/${sha256}.pka`;

/**
 * Resolves a storage key to an absolute path, refusing anything that escapes the
 * store.
 *
 * @param {string} storageKey
 * @returns {string}
 */
export function resolveArtifactPath(storageKey) {
  if (typeof storageKey !== 'string' || storageKey.trim() === '') {
    throw new Error('storageKey is required');
  }
  const root = storageRoot();
  const absolute = path.resolve(root, storageKey);
  if (!isInside(root, absolute)) {
    throw new Error('storageKey escapes the artifact store');
  }
  return absolute;
}

/**
 * Writes an artifact and returns the facts the database must record.
 *
 * Nothing is written for an empty or oversized buffer: an empty `.pka` would
 * satisfy "a file exists" while carrying no activity, which is precisely the
 * class of silent failure this feature exists to prevent.
 *
 * @param {Buffer} bytes
 * @returns {Promise<{sha256:string, sizeBytes:number, storageKey:string}>}
 */
export async function writeArtifact(bytes) {
  if (!Buffer.isBuffer(bytes))
    throw new TypeError('artifact bytes must be a Buffer');
  if (bytes.length === 0)
    throw new Error('refusing to store an empty artifact');
  if (bytes.length > MAX_ARTIFACT_BYTES) {
    throw new Error(`artifact exceeds the ${MAX_ARTIFACT_BYTES} byte ceiling`);
  }

  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const storageKey = keyForDigest(sha256);
  const absolute = resolveArtifactPath(storageKey);

  // Already stored: the bytes are identical by definition (the name is the
  // digest), so re-writing would only risk truncating a good file.
  const existing = await fs.stat(absolute).catch(() => null);
  if (existing?.isFile() && existing.size === bytes.length) {
    return { sha256, sizeBytes: bytes.length, storageKey };
  }

  await fs.mkdir(path.dirname(absolute), { recursive: true });
  const temporary = `${absolute}.${randomUUID()}.partial`;
  try {
    await fs.writeFile(temporary, bytes, { mode: 0o640 });
    await fs.rename(temporary, absolute);
  } catch (error) {
    // Leave no partial file behind: a `.partial` with a digest name would be
    // picked up by nothing but would still occupy the path a retry wants.
    await fs.rm(temporary, { force: true }).catch(() => {});
    throw error;
  }

  return { sha256, sizeBytes: bytes.length, storageKey };
}

/**
 * Reads an artifact back.
 *
 * @param {string} storageKey
 * @returns {Promise<Buffer>}
 */
export async function readArtifact(storageKey) {
  return fs.readFile(resolveArtifactPath(storageKey));
}

/**
 * True when a non-empty file exists at the key.
 *
 * Used by the publication gate, which must not rely on the row alone: a row can
 * outlive its bytes (a volume was replaced, a cleanup ran), and publishing an
 * exam whose artifact is gone would break every attempt that follows.
 *
 * @param {string} storageKey
 * @returns {Promise<boolean>}
 */
export async function artifactExists(storageKey) {
  try {
    const stat = await fs.stat(resolveArtifactPath(storageKey));
    return stat.isFile() && stat.size > 0;
  } catch {
    return false;
  }
}

/**
 * Recomputes the digest of a stored artifact.
 *
 * The adapter reports a hash and the row records one; this is what makes the
 * third, authoritative reading possible — over the bytes the backend actually
 * holds. A mismatch is a hard failure, never a warning.
 *
 * @param {string} storageKey
 * @returns {Promise<string>} lowercase hex digest
 */
export async function computeArtifactDigest(storageKey) {
  const bytes = await readArtifact(storageKey);
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * Deletes an artifact by key.
 *
 * Only called for artifacts a superseding run has orphaned. Deletion is safe to
 * attempt twice, and a missing file is not an error — the goal is "gone", not
 * "removed exactly once".
 *
 * @param {string} storageKey
 * @returns {Promise<boolean>} true when a file was actually removed
 */
export async function removeArtifact(storageKey) {
  try {
    await fs.rm(resolveArtifactPath(storageKey), { force: false });
    return true;
  } catch {
    return false;
  }
}
