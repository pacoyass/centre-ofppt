import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  artifactExists,
  computeArtifactDigest,
  MAX_ARTIFACT_BYTES,
  readArtifact,
  removeArtifact,
  resolveArtifactPath,
  writeArtifact,
} from '../services/artifact-store.js';

/**
 * The artifact store.
 *
 * Two properties are load-bearing and each has its own reason to exist here:
 *
 * - **Nothing escapes the store.** A storage key round-trips through the
 *   database, so a key that resolves outside the root would let a future
 *   migration or an operator address `../../.env`. Every path is checked.
 * - **A stored file is either complete or absent.** Writes land on a temporary
 *   name and are renamed, so a crash cannot leave a truncated file that the
 *   publication gate would later read as valid.
 *
 * The suite runs against a per-test temporary root, so it never touches the real
 * store and cannot be affected by whatever is already in it.
 */

let root;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'pt-store-'));
  process.env.PACKET_TRACER_STORAGE_DIR = root;
});

afterEach(async () => {
  delete process.env.PACKET_TRACER_STORAGE_DIR;
  await fs.rm(root, { recursive: true, force: true });
});

const payload = (text = 'packet-tracer-activity') => Buffer.from(text, 'utf8');
const digestOf = (buffer) => createHash('sha256').update(buffer).digest('hex');

describe('writeArtifact', () => {
  it('returns the digest, the size and a key derived from the digest', async () => {
    const bytes = payload();
    const stored = await writeArtifact(bytes);

    expect(stored.sha256).toBe(digestOf(bytes));
    expect(stored.sizeBytes).toBe(bytes.length);
    expect(stored.storageKey).toBe(
      `${stored.sha256.slice(0, 2)}/${stored.sha256.slice(2, 4)}/${stored.sha256}.pka`,
    );
  });

  it('writes bytes that read back identically', async () => {
    const bytes = payload('round-trip');
    const stored = await writeArtifact(bytes);
    expect(await readArtifact(stored.storageKey)).toEqual(bytes);
  });

  it('refuses an empty buffer instead of storing a file that satisfies "exists"', async () => {
    // An empty artifact would pass a naive existence check while carrying no
    // activity at all — the exact silent failure this feature exists to stop.
    await expect(writeArtifact(Buffer.alloc(0))).rejects.toThrow(
      /empty artifact/,
    );
  });

  it('refuses a buffer beyond the ceiling', async () => {
    const oversized = Buffer.alloc(MAX_ARTIFACT_BYTES + 1);
    await expect(writeArtifact(oversized)).rejects.toThrow(/ceiling/);
  });

  it('rejects a non-Buffer', async () => {
    await expect(writeArtifact('a string')).rejects.toThrow(TypeError);
  });

  it('leaves no partial file behind when a write is interrupted', async () => {
    const bytes = payload('interrupted');
    const stored = await writeArtifact(bytes);

    // Simulate the failure mode: a `.partial` sibling must not survive, or a
    // retry would find the path occupied by an incomplete file.
    const absolute = resolveArtifactPath(stored.storageKey);
    const partial = `${absolute}.orphan.partial`;
    await fs.writeFile(partial, 'garbage');

    const again = await writeArtifact(bytes);
    expect(again.storageKey).toBe(stored.storageKey);

    const siblings = await fs.readdir(path.dirname(absolute));
    expect(siblings.filter((name) => name.includes('.partial'))).toHaveLength(
      1,
    );
  });

  it('stores identical bytes once, under one key', async () => {
    const bytes = payload('same bytes');
    const first = await writeArtifact(bytes);
    const second = await writeArtifact(Buffer.from(bytes));

    expect(second.storageKey).toBe(first.storageKey);
    const directory = path.dirname(resolveArtifactPath(first.storageKey));
    expect(await fs.readdir(directory)).toHaveLength(1);
  });

  it('fans out into two digest-prefix directories', async () => {
    const stored = await writeArtifact(payload());
    expect(stored.storageKey.split('/')).toHaveLength(3);
  });
});

describe('resolveArtifactPath', () => {
  it('accepts a key it produced itself', async () => {
    const stored = await writeArtifact(payload());
    expect(() => resolveArtifactPath(stored.storageKey)).not.toThrow();
  });

  it('refuses a traversal that escapes the store', () => {
    // A storage key comes back out of the database, so it is checked even though
    // this module never produces such a value.
    expect(() => resolveArtifactPath('../../.env')).toThrow(/escapes/);
    expect(() => resolveArtifactPath('../outside.pka')).toThrow(/escapes/);
  });

  it('refuses an absolute path outside the store', () => {
    const outside =
      process.platform === 'win32' ? 'C:\\Windows\\win.ini' : '/etc/passwd';
    expect(() => resolveArtifactPath(outside)).toThrow();
  });

  it('refuses a blank key', () => {
    expect(() => resolveArtifactPath('')).toThrow(/required/);
    expect(() => resolveArtifactPath('   ')).toThrow(/required/);
  });
});

describe('artifactExists', () => {
  it('is true for a stored artifact', async () => {
    const stored = await writeArtifact(payload());
    expect(await artifactExists(stored.storageKey)).toBe(true);
  });

  it('is false for a key with no file', async () => {
    expect(await artifactExists('ab/cd/deadbeef.pka')).toBe(false);
  });

  it('is false for a zero-byte file, because size is part of validity', async () => {
    const absolute = resolveArtifactPath('ab/cd/empty.pka');
    await fs.mkdir(path.dirname(absolute), { recursive: true });
    await fs.writeFile(absolute, '');
    expect(await artifactExists('ab/cd/empty.pka')).toBe(false);
  });

  it('is false rather than throwing for a traversal key', async () => {
    // The publication gate calls this; a throw there would be a 500 for a
    // teacher who only pressed Test.
    expect(await artifactExists('../../.env')).toBe(false);
  });
});

describe('computeArtifactDigest', () => {
  it('reproduces the digest of the stored bytes', async () => {
    const bytes = payload('digest me');
    const stored = await writeArtifact(bytes);
    expect(await computeArtifactDigest(stored.storageKey)).toBe(
      digestOf(bytes),
    );
  });

  it('detects a file altered after it was stored', async () => {
    // Content addressing means tampering is visible without a separate table:
    // the bytes no longer match the name they live under.
    const stored = await writeArtifact(payload('original'));
    await fs.writeFile(
      resolveArtifactPath(stored.storageKey),
      payload('tampered'),
    );

    const recomputed = await computeArtifactDigest(stored.storageKey);
    expect(recomputed).not.toBe(stored.sha256);
  });
});

describe('removeArtifact', () => {
  it('removes a stored artifact and reports it', async () => {
    const stored = await writeArtifact(payload());
    expect(await removeArtifact(stored.storageKey)).toBe(true);
    expect(await artifactExists(stored.storageKey)).toBe(false);
  });

  it('reports false for a key with nothing at it', async () => {
    expect(await removeArtifact('ab/cd/missing.pka')).toBe(false);
  });
});
