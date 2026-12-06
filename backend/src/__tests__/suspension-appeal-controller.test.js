import { beforeEach, describe, expect, it, vi } from 'vitest';

const { inspect, exchange, validateGrant } = vi.hoisted(() => ({
  inspect: vi.fn(),
  exchange: vi.fn(),
  validateGrant: vi.fn(),
}));

vi.mock('../modules/auth/services/suspension-appeal.service.js', () => ({
  SuspensionAppealService: { inspect, exchange, validateGrant },
}));

import { SuspensionAppealController } from '../modules/auth/controllers/suspension-appeal.controller.js';

function response() {
  return {
    headers: {},
    statusCode: 200,
    set(name, value) {
      this.headers[name] = value;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

describe('SuspensionAppealController', () => {
  beforeEach(() => vi.clearAllMocks());

  it('returns only a boolean for non-consuming link inspection', async () => {
    inspect.mockResolvedValue({ valid: true });
    const res = response();

    await SuspensionAppealController.inspect(
      { body: { token: 'opaque' } },
      res,
      (error) => {
        throw error;
      },
    );

    expect(inspect).toHaveBeenCalledWith('opaque');
    expect(res.headers['Cache-Control']).toBe('no-store');
    expect(res.body).toEqual({ status: 'success', data: { valid: true } });
  });

  it('returns the one-time grant only for the Next server to set as a cookie', async () => {
    const expiresAt = new Date('2026-12-06T12:15:00.000Z');
    exchange.mockResolvedValue({ token: 'grant-value', expiresAt });
    const res = response();

    await SuspensionAppealController.exchange(
      { body: { token: 'link-value' } },
      res,
      (error) => {
        throw error;
      },
    );

    expect(res.body.data).toEqual({
      valid: true,
      grantToken: 'grant-value',
      expiresAt,
    });
    expect(JSON.stringify(res.body)).not.toContain('userId');
  });

  it('gives a uniform invalid result when exchange fails', async () => {
    exchange.mockResolvedValue(null);
    const res = response();

    await SuspensionAppealController.exchange(
      { body: { token: 'invalid' } },
      res,
      (error) => {
        throw error;
      },
    );

    expect(res.body).toEqual({ status: 'success', data: { valid: false } });
  });

  it('returns no account data when validating a grant', async () => {
    validateGrant.mockResolvedValue({ valid: false });
    const res = response();

    await SuspensionAppealController.validateGrant(
      { body: { grantToken: 'grant-value' } },
      res,
      (error) => {
        throw error;
      },
    );

    expect(res.body).toEqual({ status: 'success', data: { valid: false } });
  });
});
