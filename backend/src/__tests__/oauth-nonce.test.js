import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../core/config/index.js', () => ({
  config: {
    auth: {
      google: { clientId: 'google-client-id' },
    },
  },
}));

vi.mock('../core/utils/logger.js', () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

let OAuthService;
let googleVerifySpy;

beforeAll(async () => {
  const googleModule = await import('google-auth-library');
  const OAuth2Client = googleModule.OAuth2Client;

  OAuthService = (await import('../modules/auth/services/oauth.service.js'))
    .OAuthService;

  googleVerifySpy = vi.spyOn(OAuth2Client.prototype, 'verifyIdToken');
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe('OAuthService.validateNonce', () => {
  it('accepts a valid nonce (64 hex chars)', () => {
    const nonce = 'a'.repeat(64);
    expect(() => OAuthService.validateNonce(nonce)).not.toThrow();
  });

  it('accepts a valid nonce at minimum length (16 hex chars)', () => {
    const nonce = 'a'.repeat(16);
    expect(() => OAuthService.validateNonce(nonce)).not.toThrow();
  });

  it('rejects a missing nonce', () => {
    expect(() => OAuthService.validateNonce(undefined)).toThrow(
      'Missing or invalid OAuth nonce',
    );
  });

  it('rejects a null nonce', () => {
    expect(() => OAuthService.validateNonce(null)).toThrow(
      'Missing or invalid OAuth nonce',
    );
  });

  it('rejects a nonce shorter than 16 chars', () => {
    expect(() => OAuthService.validateNonce('short')).toThrow(
      'Missing or invalid OAuth nonce',
    );
  });

  it('rejects a nonce with non-hex characters', () => {
    expect(() => OAuthService.validateNonce(`z${'a'.repeat(15)}`)).toThrow(
      'Invalid OAuth nonce format',
    );
  });

  it('rejects a nonce that is not a string', () => {
    expect(() => OAuthService.validateNonce(123)).toThrow(
      'Missing or invalid OAuth nonce',
    );
  });
});

describe('OAuthService.verifyGoogleToken — nonce protection', () => {
  const VALID_NONCE = 'a'.repeat(64);
  const VALID_ID_TOKEN = 'google-id-token';

  function mockGoogleSuccess(payload = {}) {
    googleVerifySpy.mockResolvedValue({
      getPayload: () => ({
        email: 'test@gmail.com',
        sub: 'google-123',
        name: 'Test User',
        picture: 'https://example.com/avatar.png',
        email_verified: true,
        nonce: VALID_NONCE,
        ...payload,
      }),
    });
  }

  it('accepts valid token with matching nonce via manual check', async () => {
    mockGoogleSuccess();

    const result = await OAuthService.verifyGoogleToken(
      VALID_ID_TOKEN,
      VALID_NONCE,
    );

    expect(googleVerifySpy).toHaveBeenCalled();
    expect(result.email).toBe('test@gmail.com');
  });

  it('does not pass nonce to googleClient.verifyIdToken (manual check only)', async () => {
    mockGoogleSuccess();

    await OAuthService.verifyGoogleToken(VALID_ID_TOKEN, VALID_NONCE);

    expect(googleVerifySpy).toHaveBeenCalledWith(
      expect.not.objectContaining({ nonce: expect.anything() }),
    );
  });

  it('rejects request with missing nonce', async () => {
    await expect(
      OAuthService.verifyGoogleToken(VALID_ID_TOKEN, undefined),
    ).rejects.toThrow('Missing or invalid OAuth nonce');

    expect(googleVerifySpy).not.toHaveBeenCalled();
  });

  it('rejects when token payload has no nonce claim', async () => {
    mockGoogleSuccess({ nonce: undefined });

    await expect(
      OAuthService.verifyGoogleToken(VALID_ID_TOKEN, VALID_NONCE),
    ).rejects.toThrow('OAuth nonce mismatch');
  });

  it('rejects when token nonce does not match', async () => {
    mockGoogleSuccess({ nonce: 'different-nonce-value' });

    await expect(
      OAuthService.verifyGoogleToken(VALID_ID_TOKEN, VALID_NONCE),
    ).rejects.toThrow('OAuth nonce mismatch');
  });

  it('rejects when google-auth-library throws', async () => {
    googleVerifySpy.mockRejectedValue(new Error('Token used too late'));

    await expect(
      OAuthService.verifyGoogleToken(VALID_ID_TOKEN, VALID_NONCE),
    ).rejects.toThrow('Failed to verify Google token');
  });

  it('passes correct audience to googleClient.verifyIdToken', async () => {
    mockGoogleSuccess();

    await OAuthService.verifyGoogleToken(VALID_ID_TOKEN, VALID_NONCE);

    expect(googleVerifySpy).toHaveBeenCalledWith(
      expect.objectContaining({ audience: 'google-client-id' }),
    );
  });
});
