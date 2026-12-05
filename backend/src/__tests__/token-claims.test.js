import crypto from 'node:crypto';
import { V4 } from 'paseto';
import { beforeAll, describe, expect, it } from 'vitest';

const { sign } = V4;

let decrypt;
let generateAccessToken;
let verifyAccessToken;
let privateKey;
let issuer;
let audience;

beforeAll(async () => {
  const auth = await import('../core/utils/auth.js');
  const config = await import('../core/config/index.js');

  decrypt = auth.decrypt;
  generateAccessToken = auth.generateAccessToken;
  verifyAccessToken = auth.verifyAccessToken;

  privateKey = config.config.paseto.privateKey;
  issuer = config.config.token.issuer;
  audience = config.config.token.audience;
});

const buildPayload = (overrides = {}) => ({
  userId: crypto.randomUUID(),
  sessionId: crypto.randomUUID(),
  role: 'USER',
  roleId: crypto.randomUUID(),
  exp: new Date(Date.now() + 60_000).toISOString(),
  iat: new Date().toISOString(),
  nonce: crypto.randomBytes(16).toString('hex'),
  iss: issuer,
  aud: audience,
  ...overrides,
});

describe('PASETO token claims', () => {
  it('generates and verifies access token with valid iss/aud', async () => {
    const token = await generateAccessToken({
      userId: crypto.randomUUID(),
      sessionId: crypto.randomUUID(),
      role: 'USER',
      roleId: crypto.randomUUID(),
    });

    const decoded = await verifyAccessToken(token);
    expect(decoded.iss).toBe(issuer);
    expect(decoded.aud).toBe(audience);
    expect(decoded.userId).toBeDefined();
    expect(decoded.sessionId).toBeDefined();
    expect(decoded.role).toBe('USER');
  });

  it('rejects token with missing issuer', async () => {
    const payload = buildPayload();
    delete payload.iss;
    const token = await sign(payload, privateKey);

    const result = await decrypt(token);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/missing issuer/i);
  });

  it('rejects token with invalid issuer', async () => {
    const payload = buildPayload({ iss: 'attacker-app' });
    const token = await sign(payload, privateKey);

    const result = await decrypt(token);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/invalid issuer/i);
  });

  it('rejects token with missing audience', async () => {
    const payload = buildPayload();
    delete payload.aud;
    const token = await sign(payload, privateKey);

    const result = await decrypt(token);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/missing audience/i);
  });

  it('rejects token with invalid audience', async () => {
    const payload = buildPayload({ aud: 'attacker-api' });
    const token = await sign(payload, privateKey);

    const result = await decrypt(token);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/invalid audience/i);
  });

  it('rejects expired token even with valid iss/aud', async () => {
    const payload = buildPayload({
      exp: new Date(Date.now() - 60_000).toISOString(),
    });
    const token = await sign(payload, privateKey);

    const result = await decrypt(token);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/expired/i);
  });

  it('rejects tampered token', async () => {
    const payload = buildPayload();
    const token = await sign(payload, privateKey);
    const tampered =
      token.slice(0, -10) +
      (token.at(-10) === 'A' ? 'B' : 'A') +
      token.slice(-9);

    const result = await decrypt(tampered);
    expect(result.success).toBe(false);
  });
});
