import express from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('../core/config/index.js', () => ({
  config: {
    csrf: { secret: 'test-csrf-secret' },
    env: 'test',
    paseto: {
      privateKey: 'k.test.private.seti',
      publicKey: 'k.test.public.seti',
    },
    token: { issuer: 'test-issuer', audience: 'test-audience' },
    email: { host: 'smtp.test', port: 587, auth: null },
  },
}));
vi.mock('../core/utils/logger.js', () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

import { z } from 'zod';
import { validate } from '../core/middlewares/validate.middleware.js';

// Canary snapshots taken before any request runs
const PROTO_SNAPSHOT = JSON.stringify({
  x: Object.prototype.x,
  polluted: Object.prototype.polluted,
  isAdmin: Object.prototype.isAdmin,
});
const FnProtoSnapshot = JSON.stringify({
  y: Function.prototype.y,
});

// A schema-based route like every real endpoint: body validated then passed on
const buildApp = () => {
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: true, limit: '1mb' }));
  app.post(
    '/probe',
    validate(
      z.object({
        body: z.object({
          email: z.string().email().optional(),
          name: z.string().optional(),
        }),
      }),
    ),
    (req, res) => {
      res.json({
        body: req.body,
        protoX: Object.prototype.x,
        protoPolluted: Object.prototype.polluted,
        protoIsAdmin: Object.prototype.isAdmin,
        fnProtoY: Function.prototype.y,
        query: Object.keys(req.query || {}),
      });
    },
  );
  return app;
};

const POLLUTION_PAYLOADS = [
  // direct JSON __proto__ key
  { __proto__: { polluted: 'yes' } },
  // constructor.prototype path
  { constructor: { prototype: { polluted: 'yes' } } },
  // nested attempt inside a validated object
  {
    email: 'a@b.com',
    name: 'x',
    constructor: { prototype: { polluted: 'yes' } },
  },
];

describe('Prototype pollution canaries through the real middleware stack', () => {
  const app = buildApp();

  it.each([
    0, 1, 2,
  ])('payload #%i does not pollute Object.prototype or reach the controller', async (i) => {
    const res = await request(app).post('/probe').send(POLLUTION_PAYLOADS[i]);

    expect(res.status).toBe(200);
    // Zod strip semantics: pollution keys must be gone from what the
    // controller receives (assert own-property absence — a missing key
    // resolves to the inherited Object constructor otherwise)
    expect(res.body.body.polluted).toBeUndefined();
    expect(Object.hasOwn(res.body.body, 'constructor')).toBe(false);
    expect(Object.hasOwn(res.body.body, '__proto__')).toBe(false);
    // No global pollution
    expect(Object.prototype.polluted).toBeUndefined();
    expect(
      JSON.stringify({
        x: Object.prototype.x,
        polluted: Object.prototype.polluted,
        isAdmin: Object.prototype.isAdmin,
      }),
    ).toBe(PROTO_SNAPSHOT);
    expect(JSON.stringify({ y: Function.prototype.y })).toBe(FnProtoSnapshot);
  });

  it('urlencoded extended parser strips __proto__ keys (qs 6.16 behavior)', async () => {
    const res = await request(app)
      .post('/probe')
      .type('form')
      .send('email=a%40b.com&__proto__[polluted]=yes&name=ok');
    expect(res.status).toBe(200);
    expect(res.body.body.polluted).toBeUndefined();
    // qs 6.16 strips the pollution contents; a residual inert empty key may
    // remain, but it must carry no data and never touch Object.prototype
    const residual = Object.getOwnPropertyDescriptor(
      res.body.body,
      '__proto__',
    );
    if (residual) expect(residual.value).toEqual({});
    expect(Object.prototype.polluted).toBeUndefined();
  });

  it('query-string pollution keys are stripped by qs and never reach Object.prototype', async () => {
    const res = await request(app)
      .post('/probe?email=a%40b.com&__proto__[polluted]=yes&name=ok')
      .send({});
    expect(res.status).toBe(200);
    expect(res.body.query).not.toContain('__proto__');
    expect(Object.prototype.polluted).toBeUndefined();
  });

  it('validator still enforces the schema after pollution attempts', async () => {
    const res = await request(app)
      .post('/probe')
      .send({ email: 'not-an-email', constructor: { prototype: {} } });
    expect(res.status).toBe(400);
  });
});

describe('ssrf-guard address validation (unit)', () => {
  let assertPublicHttpUrl;
  let dnsSpy;

  beforeAll(async () => {
    // Mock config for the import chain of the guard's consumers
    const dns = await import('node:dns');
    dnsSpy = vi.spyOn(dns.promises, 'lookup');
    ({ assertPublicHttpUrl } = await import('../core/utils/ssrf-guard.js'));
  });

  afterAll(() => {
    dnsSpy.mockRestore();
  });

  it('rejects literal loopback IPv4 without DNS', async () => {
    // dns.lookup returns literal IPs directly (no network); https scheme so
    // the request reaches the address checks
    await expect(
      assertPublicHttpUrl('https://127.0.0.1:5000/admin'),
    ).rejects.toThrow(/private or internal/i);
  });

  it('rejects metadata IP 169.254.169.254', async () => {
    await expect(
      assertPublicHttpUrl('https://169.254.169.254/latest/meta-data/'),
    ).rejects.toThrow(/private or internal/i);
  });

  it('rejects http scheme for push endpoints (httpsOnly default)', async () => {
    await expect(
      assertPublicHttpUrl('http://example.com/endpoint'),
    ).rejects.toThrow(/https/i);
  });

  it('rejects internal hostnames (localhost, *.local, *.internal)', async () => {
    for (const host of ['localhost', 'redis.local', 'db.internal']) {
      await expect(assertPublicHttpUrl(`https://${host}/x`)).rejects.toThrow(
        /internal host/i,
      );
    }
  });

  it('rejects DNS resolving to a private address', async () => {
    dnsSpy.mockResolvedValue([{ address: '10.1.2.3', family: 4 }]);
    await expect(
      assertPublicHttpUrl('https://evil.example.com/hook'),
    ).rejects.toThrow(/private or internal/i);
  });

  it('rejects https-less URL (httpsOnly) and allows when http permitted', async () => {
    dnsSpy.mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
    await expect(
      assertPublicHttpUrl('http://example.com/x', { httpsOnly: true }),
    ).rejects.toThrow(/https/i);
    await expect(
      assertPublicHttpUrl('http://example.com/x', { httpsOnly: false }),
    ).resolves.toBeTruthy();
    // restore real DNS before literal-IP assertions (the spy resolves them otherwise)
    dnsSpy.mockRestore();
    await expect(
      assertPublicHttpUrl('http://192.168.1.10/x', { httpsOnly: false }),
    ).rejects.toThrow(/private or internal/i);
  });

  it('accepts a public DNS-resolving https URL', async () => {
    dnsSpy.mockResolvedValue([
      { address: '93.184.216.34', family: 4 },
      { address: '2606:2800:220:1:248:1893:25c8:1946', family: 6 },
    ]);
    await expect(
      assertPublicHttpUrl('https://example.com/x'),
    ).resolves.toBeTruthy();
  });
});
