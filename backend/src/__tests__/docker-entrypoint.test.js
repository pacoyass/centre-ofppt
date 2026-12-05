import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ENTRYPOINT = fileURLToPath(
  new URL('../../docker-entrypoint.sh', import.meta.url),
);

const shAvailable =
  spawnSync('sh', ['-c', 'true'], { encoding: 'utf8' }).status === 0;

describe.skipIf(!shAvailable)('docker-entrypoint.sh migration guard', () => {
  it('refuses to start with MIGRATE_ON_STARTUP=true (runtime image has no Prisma CLI)', () => {
    const r = spawnSync('sh', [ENTRYPOINT], {
      env: { ...process.env, MIGRATE_ON_STARTUP: 'true' },
      encoding: 'utf8',
    });
    expect(r.status).toBe(1);
    const output = `${r.stdout}${r.stderr}`.toLowerCase();
    expect(output).toContain('dockerfile.migrate');
    expect(output).toContain('without the prisma cli');
  });

  it('starts the application normally when MIGRATE_ON_STARTUP is not set', () => {
    // Quote-free exec target: sh re-parses "$@", so embedded quotes in args
    // would be stripped on Windows-sh as well as POSIX sh.
    const r = spawnSync('sh', [ENTRYPOINT, 'node', '-p', '1+1'], {
      encoding: 'utf8',
    });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('2');
  });

  it('starts the application normally with MIGRATE_ON_STARTUP=false', () => {
    const r = spawnSync('sh', [ENTRYPOINT, 'node', '-p', '1+1'], {
      env: { ...process.env, MIGRATE_ON_STARTUP: 'false' },
      encoding: 'utf8',
    });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('2');
  });
});
