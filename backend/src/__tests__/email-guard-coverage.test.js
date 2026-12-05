import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Which files are allowed to call a sender directly.
 *
 * `sendEmail` throws now, and that throw is load-bearing in exactly two places:
 * the queue worker, where BullMQ turns it into a retry, and the senders
 * themselves, which must not absorb it. Everywhere else the call goes through
 * `bestEffort`, because the operation that triggered the email has already
 * committed and a delivery problem must not fail it - a login that fails because
 * an alert could not go out reports the wrong thing to the user.
 *
 * The realistic regression is a new call site added without the guard, which
 * would turn any SMTP hiccup into a failed request on whatever path it sits on.
 * This rail pins the file set rather than line numbers, so it survives ordinary
 * edits but fails the moment a new file starts calling senders directly.
 */
const SRC = path.resolve(import.meta.dirname, '..');

/** Files on the list, each because its throw is either required or already caught. */
const ALLOWED = new Set([
  // The senders. `return EmailService.sendEmail(...)` is the throw this whole
  // design rests on; absorbing it here would put the bug straight back.
  'core/utils/email.service.js',
  // Required to throw: the worker's own catch rethrows so BullMQ retries.
  'queues/workers/notification.worker.js',
  // The SMTP fallback when no queue exists, inside its own try/catch that logs
  // and continues - an undeliverable fallback must not fail the caller.
  'queues/notification.queue.js',
  // `.catch()` chained at the call site: the security alert must never mask the
  // 401 that follows it.
  'modules/auth/services/auth.service.js',
  // Enclosed in a try/catch that logs and continues.
  'modules/auth/services/passkey.service.js',
  // `.catch()` chained at both call sites, in the suspension/activation path.
  'modules/auth/controllers/superadmin.controller.js',
]);

const walk = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === '__tests__' ? [] : walk(full);
    }
    return entry.name.endsWith('.js') ? [full] : [];
  });

/**
 * A call is guarded when `bestEffort` appears on the call line or within the
 * three lines above it - the wrapper and its argument span a few lines.
 */
const unguardedFiles = () => {
  const found = new Set();

  for (const file of walk(SRC)) {
    const lines = fs.readFileSync(file, 'utf8').split('\n');

    for (let index = 0; index < lines.length; index += 1) {
      if (
        !/EmailService\.(send[A-Z]\w*)\(|EmailService\.transporter/.test(
          lines[index],
        )
      ) {
        continue;
      }
      const window = lines.slice(Math.max(0, index - 3), index + 1).join(' ');
      if (!window.includes('bestEffort')) {
        found.add(path.relative(SRC, file).split(path.sep).join('/'));
      }
    }
  }

  return found;
};

describe('the throw reaches only the callers that should see it', () => {
  it('is confined to the files whose behaviour depends on it', () => {
    expect([...unguardedFiles()].sort()).toEqual([...ALLOWED].sort());
  });

  it('guards the services that send on a committed operation', () => {
    // Named individually because these are the paths a user is waiting on:
    // each one has already written its row when the email is attempted.
    //
    // Counted, not merely present: a rail that only asked "does this file use
    // bestEffort somewhere" would pass while one call site in the same file lost
    // its guard. Bump a number here in the same change that adds a send.
    const GUARDED = {
      'modules/auth/services/auth.service.js': 7,
      'modules/auth/services/invitation.service.js': 1,
      'modules/auth/services/user.service.js': 1,
      'modules/academics/services/student.service.js': 1,
    };

    for (const [relative, expected] of Object.entries(GUARDED)) {
      const source = fs.readFileSync(path.join(SRC, relative), 'utf8');
      const used = source.match(/EmailService\.bestEffort\(/g) ?? [];
      expect(used.length, relative).toBe(expected);
    }
  });

  it('keeps the worker unguarded, so the retry is real', () => {
    // The contrast that makes the design work: the queue wants the rejection.
    const source = fs.readFileSync(
      path.join(SRC, 'queues/workers/notification.worker.js'),
      'utf8',
    );
    expect(source).not.toContain('bestEffort');
    expect(source).toContain('throw err;');
  });

  it('gives every mocked sender the guard, so a partial double cannot hide', () => {
    // A suite that replaces `EmailService` with a hand-written list is a trap:
    // the moment production code calls a method the list forgot, the suite hits
    // `undefined is not a function` inside a request and reports it as an
    // unrelated failure. That is exactly what adding `bestEffort` did to nine
    // files at once.
    //
    // A Proxy answers for any property and is complete by construction, so it
    // needs no entry.
    const incomplete = walk(SRC)
      .filter((file) => file.endsWith('.test.js'))
      .filter((file) => {
        const source = fs.readFileSync(file, 'utf8');
        const replacesSenders = /vi\.mock\([^)]*email\.service\.js/.test(
          source,
        );
        if (!replacesSenders) return false;
        return !source.includes('bestEffort') && !source.includes('new Proxy(');
      })
      .map((file) => path.relative(SRC, file).split(path.sep).join('/'));

    expect(incomplete).toEqual([]);
  });
});
