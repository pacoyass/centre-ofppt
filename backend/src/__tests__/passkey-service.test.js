import fs from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MfaChallengeStore } from '../core/security/mfa-challenge-store.js';

// ── Mocks ────────────────────────────────────────────────────────────

const mockGenerateRegistrationOptions = vi.fn();
const mockVerifyRegistrationResponse = vi.fn();
const mockGenerateAuthenticationOptions = vi.fn();
const mockVerifyAuthenticationResponse = vi.fn();

vi.mock('@simplewebauthn/server', () => ({
  generateRegistrationOptions: mockGenerateRegistrationOptions,
  verifyRegistrationResponse: mockVerifyRegistrationResponse,
  generateAuthenticationOptions: mockGenerateAuthenticationOptions,
  verifyAuthenticationResponse: mockVerifyAuthenticationResponse,
}));

const USER_ID = 'user-passkey-1';
const USER_EMAIL = 'passkey@test.com';
const CREDENTIAL_ID = 'credential-abc-123';
const AUTHENTICATOR_ID = 'auth-internal-1';
const CHALLENGE_REG = 'reg-challenge-999';
const CHALLENGE_AUTH = 'auth-challenge-888';

const mockUser = {
  id: USER_ID,
  email: USER_EMAIL,
  name: 'Passkey User',
  isActive: true,
  emailVerified: new Date(),
  roleId: 'role-user',
  userRole: { id: 'role-user', name: 'USER', permissions: [] },
  authenticators: [],
};

const mockAuthenticator = {
  id: AUTHENTICATOR_ID,
  credentialID: CREDENTIAL_ID,
  userId: USER_ID,
  publicKey: Buffer.from([1, 2, 3, 4]),
  counter: BigInt(5),
  deviceType: 'platform',
  backedUp: false,
  transports: ['internal'],
  createdAt: new Date(),
  lastUsedAt: null,
};

let PasskeyService;

/**
 * Prisma ORM 7 stand-in. The service reads through `config/prisma.js` and
 * passes one argument object per query, so the fake records exactly those
 * envelopes. The assertions below therefore check the same arguments the v7
 * mocks checked: the `where` criterion, the relation requested, the selected
 * columns and the write payload.
 */
const dbMock = vi.hoisted(() => ({
  userFindUnique: vi.fn(),
  userUpdate: vi.fn(),
  authCreate: vi.fn(),
  authUpdate: vi.fn(),
  authFindMany: vi.fn(),
  authDelete: vi.fn(),
}));

vi.mock('../core/config/prisma.js', () => {
  const delegates = {
    user: {
      findUnique: dbMock.userFindUnique,
      update: dbMock.userUpdate,
    },
    authenticator: {
      create: dbMock.authCreate,
      update: dbMock.authUpdate,
      findMany: dbMock.authFindMany,
      delete: dbMock.authDelete,
    },
  };
  // Any delegate the service does not own (for example the audit writer) is a
  // resolving stub, so nothing can reach a real pool.
  const fallback = () =>
    new Proxy({}, { get: () => vi.fn().mockResolvedValue({}) });
  return {
    default: new Proxy(delegates, {
      get: (target, prop) =>
        prop in target
          ? target[prop]
          : prop === 'then'
            ? undefined
            : fallback(),
    }),
  };
});

// `audit.service.js` still imports the ORM 8 client; the audit call is a side
// effect only, so it is stubbed rather than dragged in.
vi.mock('../core/utils/audit.service.js', () => ({
  AuditAction: { MANAGE_PASSKEY: 'MANAGE_PASSKEY' },
  AuditService: { log: vi.fn().mockResolvedValue(undefined) },
}));

vi.mock('uuid', () => ({ v4: vi.fn().mockReturnValue('mock-uuid') }));

vi.mock('../core/utils/email.service.js', () => ({
  EmailService: {
    bestEffort: vi.fn(async (_label, send) => {
      try {
        return await send();
      } catch {
        return false;
      }
    }),
    sendPasskeyAlert: vi.fn().mockResolvedValue(undefined),
  },
}));

beforeEach(async () => {
  vi.clearAllMocks();
  PasskeyService = (await import('../modules/auth/services/passkey.service.js'))
    .PasskeyService;

  // The challenge store is a static field on the class, so it outlives a
  // `clearAllMocks` and would leak between cases. A fresh memory store per test
  // keeps every case order-independent and keeps the suite off Redis: a verify
  // case that fails to seed its challenge now fails loudly instead of borrowing
  // one an earlier test left behind.
  PasskeyService.challenges = new MfaChallengeStore({ mode: 'memory' });

  dbMock.userFindUnique.mockResolvedValue(mockUser);
  dbMock.authCreate.mockResolvedValue({
    id: 'auth-created-1',
    credentialID: CREDENTIAL_ID,
  });
  dbMock.authUpdate.mockResolvedValue(mockAuthenticator);
  dbMock.authFindMany.mockResolvedValue([mockAuthenticator]);
  dbMock.authDelete.mockResolvedValue(mockAuthenticator);
});

// ═══════════════════════════════════════════════════════════════════════
//  Registration
// ═══════════════════════════════════════════════════════════════════════

describe('PasskeyService — Registration', () => {
  it('generateRegistrationOptions returns options with challenge for valid user', async () => {
    const expectedOptions = {
      challenge: CHALLENGE_REG,
      rp: { name: 'Topos', id: 'localhost' },
      user: { id: USER_ID, name: USER_EMAIL, displayName: 'Passkey User' },
    };
    mockGenerateRegistrationOptions.mockResolvedValue(expectedOptions);

    const result = await PasskeyService.generateRegistrationOptions(USER_ID);

    expect(result.challenge).toBe(CHALLENGE_REG);
    expect(mockGenerateRegistrationOptions).toHaveBeenCalledWith(
      expect.objectContaining({
        rpName: 'Topos',
        rpID: 'localhost',
        userID: expect.any(Buffer),
        userName: USER_EMAIL,
        // Possession of an unlocked device must not be enough: the authenticator
        // has to verify the person before it can be registered.
        authenticatorSelection: expect.objectContaining({
          userVerification: 'required',
        }),
      }),
    );
    expect(dbMock.userFindUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: USER_ID } }),
    );
    expect(dbMock.userFindUnique).toHaveBeenCalledWith(
      expect.objectContaining({ include: { authenticators: true } }),
    );
  });

  it('generateRegistrationOptions throws when user not found', async () => {
    dbMock.userFindUnique.mockResolvedValue(null);

    await expect(
      PasskeyService.generateRegistrationOptions(USER_ID),
    ).rejects.toThrow('User not found');
  });

  it('verifyRegistrationResponse creates authenticator on success', async () => {
    const registrationInfo = {
      credential: {
        id: CREDENTIAL_ID,
        publicKey: new Uint8Array([10, 20, 30]),
        counter: 0,
        transports: ['internal'],
      },
      credentialDeviceType: 'platform',
      credentialBackedUp: false,
    };
    mockVerifyRegistrationResponse.mockResolvedValue({
      verified: true,
      registrationInfo,
    });

    // The challenge has to have been issued by this service before it can be
    // spent; seeding it here keeps the case independent of test order.
    await PasskeyService.challenges.adopt(
      PasskeyService.challengeScopeForRegistration(USER_ID),
      CHALLENGE_REG,
    );

    const result = await PasskeyService.verifyRegistrationResponse(
      USER_ID,
      CHALLENGE_REG,
      { id: CREDENTIAL_ID, response: {} },
    );

    expect(result).toEqual({ success: true });
    expect(dbMock.authCreate).toHaveBeenCalledWith({
      data: {
        userId: USER_ID,
        credentialID: CREDENTIAL_ID,
        publicKey: Buffer.from(registrationInfo.credential.publicKey),
        counter: 0,
        deviceType: 'platform',
        backedUp: false,
        transports: ['internal'],
      },
    });
    expect(dbMock.userUpdate).toHaveBeenCalledWith({
      where: { id: USER_ID },
      data: { mfaRecoveryPending: false },
    });
  });

  it('verifyRegistrationResponse throws when verification fails', async () => {
    mockVerifyRegistrationResponse.mockResolvedValue({
      verified: false,
    });

    await expect(
      PasskeyService.verifyRegistrationResponse(USER_ID, CHALLENGE_REG, {}),
    ).rejects.toThrow('Registration verification failed');

    expect(dbMock.authCreate).not.toHaveBeenCalled();
  });

  it('verifyRegistrationResponse throws when registrationInfo is missing', async () => {
    mockVerifyRegistrationResponse.mockResolvedValue({
      verified: true,
      registrationInfo: null,
    });

    await expect(
      PasskeyService.verifyRegistrationResponse(USER_ID, CHALLENGE_REG, {}),
    ).rejects.toThrow('Registration verification failed');

    expect(dbMock.authCreate).not.toHaveBeenCalled();
  });
});

// ═══════════════════════════════════════════════════════════════════════
//  Authentication
// ═══════════════════════════════════════════════════════════════════════

describe('PasskeyService — Authentication', () => {
  it('generateAuthenticationOptions returns options for valid user', async () => {
    dbMock.userFindUnique.mockResolvedValue({
      ...mockUser,
      authenticators: [mockAuthenticator],
    });
    const expectedOptions = {
      challenge: CHALLENGE_AUTH,
      allowCredentials: [
        { id: CREDENTIAL_ID, type: 'public-key', transports: ['internal'] },
      ],
    };
    mockGenerateAuthenticationOptions.mockResolvedValue(expectedOptions);

    const result =
      await PasskeyService.generateAuthenticationOptions(USER_EMAIL);

    expect(result.challenge).toBe(CHALLENGE_AUTH);
    expect(mockGenerateAuthenticationOptions).toHaveBeenCalledWith(
      expect.objectContaining({
        rpID: 'localhost',
        allowCredentials: expect.arrayContaining([
          expect.objectContaining({ id: CREDENTIAL_ID }),
        ]),
        // Same rule on the login side: a bare user-presence check is not enough.
        userVerification: 'required',
      }),
    );
  });

  it('generateAuthenticationOptions does not disclose unknown users', async () => {
    dbMock.userFindUnique.mockResolvedValue(null);
    mockGenerateAuthenticationOptions.mockResolvedValue({
      challenge: CHALLENGE_AUTH,
      allowCredentials: [],
    });

    const result =
      await PasskeyService.generateAuthenticationOptions(USER_EMAIL);

    expect(result.challenge).toBe(CHALLENGE_AUTH);
    expect(mockGenerateAuthenticationOptions).toHaveBeenCalledWith(
      expect.objectContaining({
        rpID: 'localhost',
        allowCredentials: [],
        // The decoy ceremony carries the same policy, so an unknown email cannot
        // be distinguished by the options it receives.
        userVerification: 'required',
      }),
    );
  });

  it('verifyAuthenticationResponse returns user and updates counter', async () => {
    dbMock.userFindUnique.mockResolvedValue({
      ...mockUser,
      authenticators: [mockAuthenticator],
    });
    mockVerifyAuthenticationResponse.mockResolvedValue({
      verified: true,
      authenticationInfo: { newCounter: 6 },
    });

    // Same as the registration case: the login challenge has to exist.
    await PasskeyService.challenges.adopt(
      PasskeyService.challengeScopeForLogin(USER_EMAIL, CHALLENGE_AUTH),
      CHALLENGE_AUTH,
    );

    const result = await PasskeyService.verifyAuthenticationResponse(
      USER_EMAIL,
      CHALLENGE_AUTH,
      { id: CREDENTIAL_ID, response: {} },
    );

    expect(result.success).toBe(true);
    expect(result.user.id).toBe(USER_ID);
    expect(dbMock.authUpdate).toHaveBeenCalledWith({
      where: { id: AUTHENTICATOR_ID },
      data: {
        counter: 6,
        lastUsedAt: expect.any(Date),
      },
    });
  });

  it('verifyAuthenticationResponse throws when authenticator not found', async () => {
    dbMock.userFindUnique.mockResolvedValue({
      ...mockUser,
      authenticators: [mockAuthenticator],
    });

    await expect(
      PasskeyService.verifyAuthenticationResponse(USER_EMAIL, CHALLENGE_AUTH, {
        id: 'unknown-credential',
        response: {},
      }),
    ).rejects.toThrow('Invalid passkey credentials');

    expect(dbMock.authUpdate).not.toHaveBeenCalled();
  });

  it('verifyAuthenticationResponse throws when verification fails', async () => {
    dbMock.userFindUnique.mockResolvedValue({
      ...mockUser,
      authenticators: [mockAuthenticator],
    });
    mockVerifyAuthenticationResponse.mockResolvedValue({
      verified: false,
    });

    await expect(
      PasskeyService.verifyAuthenticationResponse(USER_EMAIL, CHALLENGE_AUTH, {
        id: CREDENTIAL_ID,
        response: {},
      }),
    ).rejects.toThrow('Invalid passkey credentials');

    expect(dbMock.authUpdate).not.toHaveBeenCalled();
  });

  it('verifyAuthenticationResponse throws when user not found', async () => {
    dbMock.userFindUnique.mockResolvedValue(null);

    await expect(
      PasskeyService.verifyAuthenticationResponse(USER_EMAIL, CHALLENGE_AUTH, {
        id: CREDENTIAL_ID,
        response: {},
      }),
    ).rejects.toThrow('Invalid passkey credentials');
  });
});

// ═══════════════════════════════════════════════════════════════════════
//  Management
// ═══════════════════════════════════════════════════════════════════════

describe('PasskeyService — Management', () => {
  it('listByUser returns authenticators for the user', async () => {
    const result = await PasskeyService.listByUser(USER_ID);

    expect(result).toHaveLength(1);
    expect(result[0].id).toBe(AUTHENTICATOR_ID);
    expect(dbMock.authFindMany).toHaveBeenCalledWith({
      where: { userId: USER_ID },
      orderBy: { createdAt: 'desc' },
    });
  });

  it('delete removes authenticator and audits', async () => {
    const result = await PasskeyService.delete(USER_ID, AUTHENTICATOR_ID);

    expect(result).toEqual(mockAuthenticator);
    expect(dbMock.authDelete).toHaveBeenCalledWith({
      where: { id: AUTHENTICATOR_ID, userId: USER_ID },
    });
  });
});

// ═══════════════════════════════════════════════════════════════════════
//  GAP-1 — the challenge is spent on the server, not just in a cookie
//
//  Before this, one-time use rested entirely on the caller deleting its cookie.
//  For an authenticator that reports `counter: 0` the library's counter check is
//  skipped, so a replayed `(challenge + assertion)` pair verified again. These
//  cases pin the server-side property that replaces it.
// ═══════════════════════════════════════════════════════════════════════

describe('PasskeyService — challenge single-use (server-side)', () => {
  const seedLogin = () =>
    PasskeyService.challenges.adopt(
      PasskeyService.challengeScopeForLogin(USER_EMAIL, CHALLENGE_AUTH),
      CHALLENGE_AUTH,
    );

  const seedRegistration = () =>
    PasskeyService.challenges.adopt(
      PasskeyService.challengeScopeForRegistration(USER_ID),
      CHALLENGE_REG,
    );

  beforeEach(() => {
    dbMock.userFindUnique.mockResolvedValue({
      ...mockUser,
      authenticators: [mockAuthenticator],
    });
    mockVerifyAuthenticationResponse.mockResolvedValue({
      verified: true,
      authenticationInfo: { newCounter: 0 },
    });
    mockVerifyRegistrationResponse.mockResolvedValue({
      verified: true,
      registrationInfo: {
        credential: {
          id: CREDENTIAL_ID,
          publicKey: new Uint8Array([10, 20, 30]),
          counter: 0,
          transports: ['internal'],
        },
        credentialDeviceType: 'platform',
        credentialBackedUp: false,
      },
    });
  });

  const verifyLogin = () =>
    PasskeyService.verifyAuthenticationResponse(USER_EMAIL, CHALLENGE_AUTH, {
      id: CREDENTIAL_ID,
      response: {},
    });

  it('rejects a replayed login assertion even with counter 0', async () => {
    // The authenticator reports 0, so the library's monotonic check cannot fire —
    // only the server-side consumption stands between the replay and a session.
    await seedLogin();

    await expect(verifyLogin()).resolves.toMatchObject({ success: true });
    await expect(verifyLogin()).rejects.toThrow('Invalid passkey credentials');
  });

  it('rejects a replayed registration response', async () => {
    await seedRegistration();

    await expect(
      PasskeyService.verifyRegistrationResponse(USER_ID, CHALLENGE_REG, {
        id: CREDENTIAL_ID,
        response: {},
      }),
    ).resolves.toEqual({ success: true });

    await expect(
      PasskeyService.verifyRegistrationResponse(USER_ID, CHALLENGE_REG, {
        id: CREDENTIAL_ID,
        response: {},
      }),
    ).rejects.toThrow('Registration verification failed');
  });

  it('rejects a challenge this service never issued', async () => {
    // No seed: the scope has nothing to consume.
    await expect(verifyLogin()).rejects.toThrow('Invalid passkey credentials');
  });

  it('rejects a challenge that has expired', async () => {
    await seedLogin();
    const scope = PasskeyService.challengeScopeForLogin(
      USER_EMAIL,
      CHALLENGE_AUTH,
    );
    PasskeyService.challenges.memory.get(scope).expiresAt = Date.now() - 1;

    await expect(verifyLogin()).rejects.toThrow('Invalid passkey credentials');
  });

  it('does not burn the challenge when the signature check fails', async () => {
    // A botched authenticator interaction must stay retryable; only a successful
    // verification spends the challenge.
    mockVerifyAuthenticationResponse.mockResolvedValue({
      verified: false,
      authenticationInfo: { newCounter: 0 },
    });
    await seedLogin();

    await expect(verifyLogin()).rejects.toThrow('Invalid passkey credentials');

    mockVerifyAuthenticationResponse.mockResolvedValue({
      verified: true,
      authenticationInfo: { newCounter: 0 },
    });
    await expect(verifyLogin()).resolves.toMatchObject({ success: true });
  });

  it('keeps login and registration scopes apart', async () => {
    await seedRegistration();

    // A registration challenge must not satisfy a login, even for the same user.
    await expect(verifyLogin()).rejects.toThrow('Invalid passkey credentials');
  });

  it('never puts the email address in the scope', async () => {
    const scope = PasskeyService.challengeScopeForLogin(
      USER_EMAIL,
      CHALLENGE_AUTH,
    );

    expect(scope).not.toContain(USER_EMAIL);
    expect(scope).toMatch(/^login:[a-f0-9]{64}:[a-f0-9]{64}$/);
  });

  it('treats case and surrounding space as the same email', () => {
    const a = PasskeyService.challengeScopeForLogin(USER_EMAIL, CHALLENGE_AUTH);
    const b = PasskeyService.challengeScopeForLogin(
      `  ${USER_EMAIL.toUpperCase()} `,
      CHALLENGE_AUTH,
    );

    expect(b).toBe(a);
  });

  it('gives each ceremony its own slot, so one cannot overwrite another', async () => {
    // The cross-user interference this replaces: with the email alone as the key,
    // anyone who knew an address could call `login/options` and displace the
    // challenge a legitimate sign-in was waiting on. The challenge is part of the
    // key now, so the second call writes a different entry.
    const victimChallenge = 'a'.repeat(43);
    const attackerChallenge = 'b'.repeat(43);

    const victimScope = PasskeyService.challengeScopeForLogin(
      USER_EMAIL,
      victimChallenge,
    );
    const attackerScope = PasskeyService.challengeScopeForLogin(
      USER_EMAIL,
      attackerChallenge,
    );
    expect(attackerScope).not.toBe(victimScope);

    await PasskeyService.challenges.adopt(victimScope, victimChallenge);
    await PasskeyService.challenges.adopt(attackerScope, attackerChallenge);

    // Both survive, and each is consumed by its own challenge.
    await expect(
      PasskeyService.challenges.consume(victimScope, victimChallenge),
    ).resolves.toBe(true);
    await expect(
      PasskeyService.challenges.consume(attackerScope, attackerChallenge),
    ).resolves.toBe(true);
  });
});

// ═══════════════════════════════════════════════════════════════════════
//  User verification is required, not preferred
//
//  With `preferred` an authenticator may answer UV=0, and the library accepts
//  it: possession of an unlocked device was enough to sign in. Both ceremonies
//  now demand the flag, and both verify calls pass `requireUserVerification` so
//  the library refuses an assertion that leaves it unset.
// ═══════════════════════════════════════════════════════════════════════

describe('PasskeyService — user verification is enforced', () => {
  it('passes requireUserVerification on registration', async () => {
    mockVerifyRegistrationResponse.mockResolvedValue({
      verified: true,
      registrationInfo: {
        credential: {
          id: CREDENTIAL_ID,
          publicKey: new Uint8Array([10, 20, 30]),
          counter: 0,
          transports: ['internal'],
        },
        credentialDeviceType: 'platform',
        credentialBackedUp: false,
      },
    });
    await PasskeyService.challenges.adopt(
      PasskeyService.challengeScopeForRegistration(USER_ID),
      CHALLENGE_REG,
    );

    await PasskeyService.verifyRegistrationResponse(USER_ID, CHALLENGE_REG, {
      id: CREDENTIAL_ID,
      response: {},
    });

    expect(mockVerifyRegistrationResponse).toHaveBeenCalledWith(
      expect.objectContaining({ requireUserVerification: true }),
    );
  });

  it('passes requireUserVerification on authentication', async () => {
    dbMock.userFindUnique.mockResolvedValue({
      ...mockUser,
      authenticators: [mockAuthenticator],
    });
    mockVerifyAuthenticationResponse.mockResolvedValue({
      verified: true,
      authenticationInfo: { newCounter: 1 },
    });
    await PasskeyService.challenges.adopt(
      PasskeyService.challengeScopeForLogin(USER_EMAIL, CHALLENGE_AUTH),
      CHALLENGE_AUTH,
    );

    await PasskeyService.verifyAuthenticationResponse(
      USER_EMAIL,
      CHALLENGE_AUTH,
      { id: CREDENTIAL_ID, response: {} },
    );

    expect(mockVerifyAuthenticationResponse).toHaveBeenCalledWith(
      expect.objectContaining({ requireUserVerification: true }),
    );
  });

  it('never falls back to the permissive policy in the service source', () => {
    // A guard against reintroducing `preferred` anywhere in the service.
    const source = fs.readFileSync(
      new URL('../modules/auth/services/passkey.service.js', import.meta.url),
      'utf8',
    );

    expect(source).not.toContain("userVerification: 'preferred'");
    expect(source.match(/requireUserVerification: true/g)).toHaveLength(2);
  });

  it('reports a missing UV flag on login as 401, not 500', async () => {
    // The library throws before it checks the signature. Left unmapped, an
    // ordinary failed sign-in reached Sentry as a server error.
    dbMock.userFindUnique.mockResolvedValue({
      ...mockUser,
      authenticators: [mockAuthenticator],
    });
    mockVerifyAuthenticationResponse.mockRejectedValue(
      new Error('User verification required, but user could not be verified'),
    );

    await expect(
      PasskeyService.verifyAuthenticationResponse(USER_EMAIL, CHALLENGE_AUTH, {
        id: CREDENTIAL_ID,
        response: {},
      }),
    ).rejects.toMatchObject({ statusCode: 401 });
  });

  it('reports a missing UV flag on registration as 400', async () => {
    mockVerifyRegistrationResponse.mockRejectedValue(
      new Error(
        'User verification was required, but user could not be verified',
      ),
    );

    await expect(
      PasskeyService.verifyRegistrationResponse(USER_ID, CHALLENGE_REG, {
        id: CREDENTIAL_ID,
        response: {},
      }),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it('leaves any other library failure at its own status', async () => {
    // Only the UV case is remapped; a genuine fault must stay visible as a 500
    // rather than be disguised as a failed sign-in.
    dbMock.userFindUnique.mockResolvedValue({
      ...mockUser,
      authenticators: [mockAuthenticator],
    });
    mockVerifyAuthenticationResponse.mockRejectedValue(
      new Error('Unexpected authentication response challenge'),
    );

    const error = await PasskeyService.verifyAuthenticationResponse(
      USER_EMAIL,
      CHALLENGE_AUTH,
      { id: CREDENTIAL_ID, response: {} },
    ).catch((caught) => caught);

    expect(error).toBeInstanceOf(Error);
    expect(error.statusCode).toBeUndefined();
  });
});

// ═══════════════════════════════════════════════════════════════════════
//  The two remaining policy choices are recorded, not accidental
// ═══════════════════════════════════════════════════════════════════════

const PASSKEY_SOURCE = fs.readFileSync(
  new URL('../modules/auth/services/passkey.service.js', import.meta.url),
  'utf8',
);

describe('attestation is deliberately not verified', () => {
  it('requests no attestation and says why in the source', () => {
    expect(PASSKEY_SOURCE).toContain("attestationType: 'none'");
    // The comment is the record: verifying attestation needs a trusted-root
    // policy, which is an operational decision this project has not made.
    expect(PASSKEY_SOURCE).toMatch(/recorded decision, not an oversight/);
  });

  it('keeps the metadata it relies on instead', () => {
    // Without attestation, device characterisation comes from the parsed authData.
    expect(PASSKEY_SOURCE).toContain('deviceType: credentialDeviceType');
    expect(PASSKEY_SOURCE).toContain('backedUp: credentialBackedUp');
  });
});

describe('the challenge store fails closed, and cannot break boot', () => {
  it('is built lazily rather than at import', () => {
    // `MfaChallengeStore.create()` throws when Redis is enabled and the client is
    // missing. Called at module scope that would take the whole process down;
    // called on first use it fails one ceremony with 503 instead.
    expect(PASSKEY_SOURCE).toContain('static #challengeStore = null;');
    expect(PASSKEY_SOURCE).toContain('static get challenges()');
  });

  it('denies adopt and consume when Redis is unreachable', async () => {
    const failing = {
      set: async () => {
        throw new Error('Connection closed');
      },
      get: async () => {
        throw new Error('Connection closed');
      },
      del: async () => {
        throw new Error('Connection closed');
      },
    };
    const store = new MfaChallengeStore({ mode: 'redis', client: failing });

    await expect(store.adopt('scope', 'a'.repeat(43))).rejects.toMatchObject({
      statusCode: 503,
    });
    // Never a silent memory fallback.
    await expect(store.consume('scope', 'a'.repeat(43))).resolves.toBe(false);
  });

  it('uses a Redis namespace of its own, away from the MFA challenges', async () => {
    const keys = [];
    const client = {
      set: async (key) => {
        keys.push(key);
        return 'OK';
      },
      get: async () => null,
      del: async () => 0,
    };
    const store = new MfaChallengeStore({
      mode: 'redis',
      client,
      namespace: 'webauthn',
    });

    await store.adopt('scope-1', 'c'.repeat(43));

    expect(keys).toEqual(['webauthn:challenge:scope-1']);
  });
});
