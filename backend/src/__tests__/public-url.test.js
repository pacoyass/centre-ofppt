import { describe, expect, it } from 'vitest';
import { resolvePublicAppUrl } from '../core/config/public-url.js';

/**
 * `APP_URL` is the single input every absolute link in this API is built from,
 * so these cases are about what a recipient can actually open, not about
 * configuration neatness.
 */
describe('public app URL — development', () => {
  it('falls back to the local origin when unset', () => {
    expect(resolvePublicAppUrl(undefined, 'development')).toBe(
      'http://localhost:3000',
    );
    expect(resolvePublicAppUrl('   ', 'development')).toBe(
      'http://localhost:3000',
    );
  });

  it('accepts a plain http origin, because local and LAN development are http', () => {
    expect(resolvePublicAppUrl('http://192.168.1.20:3000', 'development')).toBe(
      'http://192.168.1.20:3000',
    );
  });

  it('strips a trailing slash so links do not gain a double slash', () => {
    expect(resolvePublicAppUrl('http://localhost:3000/', 'development')).toBe(
      'http://localhost:3000',
    );
  });
});

describe('public app URL — production', () => {
  it('refuses to invent an origin', () => {
    expect(() => resolvePublicAppUrl(undefined, 'production')).toThrow(
      /APP_URL is required in production/,
    );
    expect(() => resolvePublicAppUrl('', 'production')).toThrow(
      /APP_URL is required in production/,
    );
  });

  it('refuses http, because links would be downgraded in transit', () => {
    expect(() =>
      resolvePublicAppUrl('http://app.example.com', 'production'),
    ).toThrow(/https:\/\/ in production/);
  });

  it.each([
    'https://localhost',
    'https://localhost:3000',
    'https://app.localhost',
    'https://127.0.0.1',
    'https://127.0.0.9:8443',
    'https://0.0.0.0',
    'https://[::1]',
  ])('refuses the loopback host %s', (value) => {
    expect(() => resolvePublicAppUrl(value, 'production')).toThrow(
      /must be a public host/,
    );
  });

  it('accepts a public https origin and returns the canonical form', () => {
    expect(resolvePublicAppUrl('https://topos.example.ma/', 'production')).toBe(
      'https://topos.example.ma',
    );
  });

  it('normalises the host case and default port', () => {
    expect(
      resolvePublicAppUrl('https://TOPOS.example.ma:443', 'production'),
    ).toBe('https://topos.example.ma');
  });
});

describe('public app URL — rejected shapes, in every environment', () => {
  it.each([
    ['not a url', /must be an absolute URL/],
    ['app.example.com', /must be an absolute URL/],
    ['javascript:alert(1)', /must use http:\/\/ or https:\/\//],
    ['ftp://app.example.com', /must use http:\/\/ or https:\/\//],
    ['https://user:secret@app.example.com', /must not contain credentials/],
    ['https://app.example.com/login', /origin only/],
    ['https://app.example.com?x=1', /origin only/],
    ['https://app.example.com#top', /origin only/],
  ])('rejects %s', (value, message) => {
    expect(() => resolvePublicAppUrl(value, 'development')).toThrow(message);
  });
});

describe('invitation link shape', () => {
  it('produces the URL an invitee is e-mailed, with no double slash', () => {
    const origin = resolvePublicAppUrl(
      'https://topos.example.ma/',
      'production',
    );
    expect(`${origin}/auth/invite/accept?token=abc`).toBe(
      'https://topos.example.ma/auth/invite/accept?token=abc',
    );
  });
});
