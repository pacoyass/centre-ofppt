import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  findUnique,
  inspectToken,
  consumeToken,
  createGrant,
  findGrant,
  transaction,
} = vi.hoisted(() => ({
  findUnique: vi.fn(),
  inspectToken: vi.fn(),
  consumeToken: vi.fn(),
  createGrant: vi.fn(),
  findGrant: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock('../core/config/prisma.js', () => ({
  default: { user: { findUnique }, $transaction: transaction },
}));

vi.mock('../core/utils/token.service.js', () => ({
  TokenService: {
    findSuspensionAppealToken: inspectToken,
    consumeSuspensionAppealToken: consumeToken,
    createSuspensionAppealGrant: createGrant,
    findSuspensionAppealGrant: findGrant,
  },
}));

import { SuspensionAppealService } from '../modules/auth/services/suspension-appeal.service.js';

describe('SuspensionAppealService', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    transaction.mockImplementation((callback) =>
      callback({ user: { findUnique } }),
    );
  });

  it('does not reveal whether an account exists for an invalid link', async () => {
    inspectToken.mockResolvedValue(null);

    await expect(SuspensionAppealService.inspect('bad')).resolves.toEqual({
      valid: false,
    });
    expect(findUnique).not.toHaveBeenCalled();
  });

  it('inspects without consuming and accepts only suspended accounts', async () => {
    inspectToken.mockResolvedValue({ userId: 'user-1' });
    findUnique.mockResolvedValue({ isActive: false });

    await expect(SuspensionAppealService.inspect('valid')).resolves.toEqual({
      valid: true,
    });
    expect(inspectToken).toHaveBeenCalledWith('valid');
    expect(consumeToken).not.toHaveBeenCalled();
    expect(findUnique).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      select: { isActive: true },
    });
  });

  it('refuses active or missing accounts during inspection', async () => {
    inspectToken.mockResolvedValue({ userId: 'user-1' });
    findUnique.mockResolvedValue({ isActive: true });
    await expect(SuspensionAppealService.inspect('valid')).resolves.toEqual({
      valid: false,
    });

    findUnique.mockResolvedValue(null);
    await expect(SuspensionAppealService.inspect('valid')).resolves.toEqual({
      valid: false,
    });
  });

  it('consumes before issuing a grant and never grants an active account', async () => {
    consumeToken.mockResolvedValue({ userId: 'user-1' });
    findUnique.mockResolvedValue({ isActive: false });
    createGrant.mockResolvedValue({
      token: 'grant-secret',
      expiresAt: new Date(),
    });

    await expect(SuspensionAppealService.exchange('link')).resolves.toEqual({
      token: 'grant-secret',
      expiresAt: expect.any(Date),
    });
    expect(consumeToken).toHaveBeenCalledWith('link', expect.any(Object));
    expect(createGrant).toHaveBeenCalledWith('user-1', expect.any(Object));

    vi.clearAllMocks();
    consumeToken.mockResolvedValue({ userId: 'user-2' });
    findUnique.mockResolvedValue({ isActive: true });
    await expect(SuspensionAppealService.exchange('link')).resolves.toBeNull();
    expect(createGrant).not.toHaveBeenCalled();
  });

  it('revalidates the account on every grant read', async () => {
    findGrant.mockResolvedValue({ userId: 'user-1' });
    findUnique.mockResolvedValue({ isActive: false });
    await expect(
      SuspensionAppealService.validateGrant('grant'),
    ).resolves.toEqual({
      valid: true,
    });

    findUnique.mockResolvedValue({ isActive: true });
    await expect(
      SuspensionAppealService.validateGrant('grant'),
    ).resolves.toEqual({
      valid: false,
    });
  });
});
