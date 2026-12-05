import { describe, expect, it } from 'vitest';
import { redact } from '../core/utils/logger.js';

describe('logger redact', () => {
  it('should redact password', () => {
    const result = redact({ password: 'supersecret' });
    expect(result.password).toBe('[REDACTED]');
  });

  it('should redact token', () => {
    const result = redact({ token: 'jwt-abc-123' });
    expect(result.token).toBe('[REDACTED]');
  });

  it('should redact nested secret', () => {
    const input = { user: { name: 'Alice', mfaSecret: 'JBSWY3DPEHPK3PXP' } };
    const result = redact(input);
    expect(result.user.mfaSecret).toBe('[REDACTED]');
    expect(result.user.name).toBe('Alice');
  });

  it('should sanitize arrays containing sensitive keys', () => {
    const input = {
      items: [
        { password: 'secret1', name: 'a' },
        { password: 'secret2', name: 'b' },
      ],
    };
    const result = redact(input);
    expect(result.items[0].password).toBe('[REDACTED]');
    expect(result.items[0].name).toBe('a');
    expect(result.items[1].password).toBe('[REDACTED]');
  });

  it('should redact case-insensitive keys', () => {
    const result = redact({
      Password: 'secret',
      TOKEN: 'abc',
      Authorization: 'Bearer x',
    });
    expect(result.Password).toBe('[REDACTED]');
    expect(result.TOKEN).toBe('[REDACTED]');
    expect(result.Authorization).toBe('[REDACTED]');
  });

  it('should not mutate original object', () => {
    const input = { password: 'supersecret', name: 'test' };
    const result = redact(input);
    expect(input.password).toBe('supersecret');
    expect(result.password).toBe('[REDACTED]');
  });

  it('should preserve non-sensitive fields', () => {
    const result = redact({ email: 'user@test.com', name: 'Bob', age: 30 });
    expect(result.email).toBe('user@test.com');
    expect(result.name).toBe('Bob');
    expect(result.age).toBe(30);
  });
});
