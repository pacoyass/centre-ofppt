import { Writable } from 'node:stream';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import winston from 'winston';
import { logger } from '../core/utils/logger.js';

/**
 * Empirical serialization coverage for the ACTUAL configured logger.
 *
 * The logger's `sanitizeFormat` used to return `redact(info)` — a new plain
 * object — which discarded winston's non-enumerable `Symbol.for('level')` /
 * `Symbol.for('splat')` metadata. Every transport then silently dropped the
 * record, so the logger wrote nothing at all. These tests attach a capturing
 * stream transport to the real logger and assert on what it actually emits.
 */

let lines = [];
let transport = null;

const stream = new Writable({
  write(chunk, _encoding, callback) {
    lines.push(chunk.toString());
    callback();
  },
});

beforeAll(() => {
  transport = new winston.transports.Stream({ stream });
  logger.add(transport);
});

afterAll(() => {
  if (transport) logger.remove(transport);
});

beforeEach(() => {
  lines = [];
});

async function emitted() {
  await new Promise((resolve) => setTimeout(resolve, 50));
  return lines.join('');
}

describe('configured logger serialization', () => {
  it('emits a plain record instead of silently discarding it', async () => {
    logger.info('SERIALIZE_PLAIN_MARKER');

    const output = await emitted();

    expect(output).toContain('SERIALIZE_PLAIN_MARKER');
    expect(output).toContain('"level":"info"');
  });

  it('preserves the message and stack of an Error passed as a second argument', async () => {
    logger.error('Unhandled Error', new Error('SERIALIZE_ERR_MARKER'));

    const output = await emitted();

    expect(output).toContain('Unhandled Error');
    expect(output).toContain('SERIALIZE_ERR_MARKER');
    expect(output).toContain('"stack"');
  });

  it('preserves the message and stack when the Error is the first argument', async () => {
    logger.error(new Error('SERIALIZE_FIRST_ARG_MARKER'));

    const output = await emitted();

    expect(output).toContain('SERIALIZE_FIRST_ARG_MARKER');
    expect(output).toContain('"stack"');
  });

  it('preserves structured metadata logged alongside an error', async () => {
    const error = new Error('SERIALIZE_META_MARKER');
    logger.error(error, { method: 'POST', path: '/api/x', status: 500 });

    const output = await emitted();

    expect(output).toContain('SERIALIZE_META_MARKER');
    expect(output).toContain('"method":"POST"');
    expect(output).toContain('"path":"/api/x"');
    expect(output).toContain('"status":500');
  });

  it('still redacts sensitive keys while keeping the record', async () => {
    logger.error('redaction probe', {
      password: 'hunter2-marker',
      token: 'tok-marker',
      userId: 'user-marker',
    });

    const output = await emitted();

    expect(output).toContain('redaction probe');
    expect(output).toContain('[REDACTED]');
    expect(output).toContain('user-marker');
    expect(output).not.toContain('hunter2-marker');
    expect(output).not.toContain('tok-marker');
  });
});
