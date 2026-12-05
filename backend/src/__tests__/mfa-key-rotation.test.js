import crypto from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockConfig = vi.hoisted(() => ({
  config: {
    mfaEncryptionKey: '',
    mfaEncryptionKeys: {},
    mfaActiveKeyVersion: 1,
  },
}));

vi.mock('../core/config/index.js', () => mockConfig);
// These tests only exercise the encryption helpers, so the v7 client is
// replaced by a resolving stub: importing the real module would open a pool.
vi.mock('../core/config/prisma.js', () => {
  const noop = vi.fn().mockResolvedValue({});
  const model = new Proxy({}, { get: () => noop });
  return { default: new Proxy({}, { get: () => model }) };
});

const V1_KEY = 'test-mfa-encryption-key-v1---thirty-two-chars!';
const V2_KEY = 'test-mfa-encryption-key-v2---thirty-two-chars!';

function aes256GcmEncrypt(plaintext, keyStr) {
  const key = Buffer.from(keyStr.padEnd(32, 'x').slice(0, 32));
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  let enc = cipher.update(plaintext, 'utf8', 'hex');
  enc += cipher.final('hex');
  return `${iv.toString('hex')}:${cipher.getAuthTag().toString('hex')}:${enc}`;
}

describe('MFA key rotation', () => {
  let encryptSecret;
  let decryptSecret;

  beforeEach(async () => {
    mockConfig.config.mfaEncryptionKey = V1_KEY;
    mockConfig.config.mfaEncryptionKeys = { 1: V1_KEY, 2: V2_KEY };
    mockConfig.config.mfaActiveKeyVersion = 2;

    vi.resetModules();
    const mod = await import('../modules/auth/services/mfa.service.js');
    encryptSecret = mod.encryptSecret;
    decryptSecret = mod.decryptSecret;
  });

  it('encrypts with the active key version (v2)', () => {
    const ciphertext = encryptSecret('test-plaintext');
    expect(ciphertext).toMatch(/^v2:[a-f0-9]{32}:[a-f0-9]{32}:[a-f0-9]+$/);
  });

  it('encrypts and decrypts round-trip with latest key', () => {
    const plaintext = 'JBSWY3DPEHPK3PXP';
    const ciphertext = encryptSecret(plaintext);
    expect(decryptSecret(ciphertext)).toBe(plaintext);
  });

  it('decrypts ciphertext from a previous key version after rotation', () => {
    const v1Ciphertext = aes256GcmEncrypt('OLD-PLAINTEXT', V1_KEY);
    const oldFormat = `v1:${v1Ciphertext}`;

    expect(decryptSecret(oldFormat)).toBe('OLD-PLAINTEXT');
  });

  it('rotation does not impact existing users', () => {
    const plaintext = 'PERSISTENT-SECRET';
    const ciphertext = encryptSecret(plaintext);
    expect(decryptSecret(ciphertext)).toBe(plaintext);
  });

  it('produces unique ciphertexts for the same plaintext (IV randomness)', () => {
    const a = encryptSecret('SAME');
    const b = encryptSecret('SAME');
    expect(a).not.toBe(b);
    expect(decryptSecret(a)).toBe('SAME');
    expect(decryptSecret(b)).toBe('SAME');
  });

  it('rejects tampered ciphertext with auth tag failure', () => {
    const ciphertext = encryptSecret('test');
    const parts = ciphertext.split(':');
    parts[2] = 'f'.repeat(32);
    const tampered = parts.join(':');
    expect(() => decryptSecret(tampered)).toThrow();
  });
});

describe('MFA key rotation edge cases', () => {
  let decryptSecret;

  beforeEach(async () => {
    mockConfig.config.mfaEncryptionKey = V1_KEY;
    mockConfig.config.mfaEncryptionKeys = { 1: V1_KEY };
    mockConfig.config.mfaActiveKeyVersion = 1;

    vi.resetModules();
    const mod = await import('../modules/auth/services/mfa.service.js');
    decryptSecret = mod.decryptSecret;
  });

  it('decrypts old-format ciphertext (no version prefix)', () => {
    const oldFormat = aes256GcmEncrypt('BACKWARD-COMPAT-TEST', V1_KEY);
    expect(oldFormat).toMatch(/^[a-f0-9]{32}:[a-f0-9]{32}:[a-f0-9]+$/);
    expect(decryptSecret(oldFormat)).toBe('BACKWARD-COMPAT-TEST');
  });

  it('rejects completely invalid format', () => {
    expect(() => decryptSecret('invalid')).toThrow();
    expect(() => decryptSecret('a:b')).toThrow();
    expect(() => decryptSecret('')).toThrow();
  });

  it('rejects null and undefined', () => {
    expect(() => decryptSecret(null)).toThrow();
    expect(() => decryptSecret(undefined)).toThrow();
  });
});
