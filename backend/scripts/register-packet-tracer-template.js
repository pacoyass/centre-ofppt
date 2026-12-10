#!/usr/bin/env node
/**
 * Registers an approved Packet Tracer `.pka` as a reusable template.
 *
 * ## Why this is a CLI and not an endpoint
 *
 * A template is not user content. It is the baseline every exam artifact derives
 * from, it carries the assessment items that TOPOS deliberately cannot create
 * (architecture §24.32 — four commit variants discarded on save, and no
 * item-creation method in the script API), and replacing one silently changes what
 * every future exam is graded on. Registering one is therefore an operator act
 * with a record of who did it, not something a teacher can POST.
 *
 * ## Why the measurements are arguments, not something the script works out
 *
 * The baseline (`assessmentItemCount`, `baselinePercentage`, `baselineCountDownMs`)
 * can only be measured by opening the file in Packet Tracer. This process has no
 * Packet Tracer and must not pretend to. The values are required arguments, and a
 * wrong one does not fail loudly here — it fails later, as a validation verdict
 * that blames the teacher's topology. So they are required, undocumented defaults
 * are refused, and the operator is told to run the adapter once to read them.
 *
 * ## What it does
 *
 * 1. Hashes the file and stores it in the artifact store.
 * 2. **Inserts** the template row with `create()`. Nothing is ever overwritten: a
 *    key that already exists fails with Prisma `P2002`, and that failure is
 *    deliberately not caught. Replacing the bytes that every already-published
 *    exam is graded against is not a decision a re-run of an operator script
 *    should be able to make silently.
 *
 * ## Usage
 *
 *   node scripts/register-packet-tracer-template.js \
 *     --key mqtt-basic --name "MQTT Basic" \
 *     --file "path/to/mqttdemo.pka" \
 *     --pt-version 9.0.1.0858 \
 *     --items 8 --percentage 12.5 --countdown-ms 10000 \
 *     [--description "…"]
 */

import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';

import prisma from '../src/core/config/prisma.js';
import { writeArtifact } from '../src/modules/packet-tracer/services/artifact-store.js';

/** Parses `--name value` pairs into an object. */
function parseArgs(argv) {
  const args = {};
  const flags = new Set();
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith('--')) continue;
    const key = token.slice(2);
    const next = argv[index + 1];
    if (next === undefined || next.startsWith('--')) {
      flags.add(key);
      continue;
    }
    args[key] = next;
    index += 1;
  }
  return { args, flags };
}

const requireArg = (args, key) => {
  const value = args[key];
  if (value === undefined || String(value).trim() === '') {
    throw new Error(`--${key} is required`);
  }
  return String(value).trim();
};

async function main() {
  const { args, flags } = parseArgs(process.argv.slice(2));

  // `--replace` has no implementation any more. It is refused by name rather
  // than ignored, so an operator who reaches for it learns that nothing was
  // overwritten instead of assuming it was.
  if (flags.has('replace')) {
    throw new Error(
      '--replace is no longer supported: this script only inserts. Remove the existing row deliberately, then register again.',
    );
  }

  const key = requireArg(args, 'key');
  const name = requireArg(args, 'name');
  const filePath = requireArg(args, 'file');
  const packetTracerVersion = requireArg(args, 'pt-version');

  if (!/^[a-z0-9][a-z0-9-]{1,40}$/.test(key)) {
    throw new Error(
      '--key must be lowercase alphanumeric with dashes, 2-41 characters',
    );
  }

  const items = Number(requireArg(args, 'items'));
  if (!Number.isInteger(items) || items < 0) {
    throw new Error(
      '--items must be a non-negative integer measured in Packet Tracer',
    );
  }

  const percentage = Number(requireArg(args, 'percentage'));
  if (!Number.isFinite(percentage) || percentage < 0 || percentage > 100) {
    throw new Error(
      '--percentage must be a number between 0 and 100 measured in Packet Tracer',
    );
  }

  const countdownMs = Number(requireArg(args, 'countdown-ms'));
  if (!Number.isInteger(countdownMs) || countdownMs < 0) {
    throw new Error(
      '--countdown-ms must be a non-negative integer measured in Packet Tracer',
    );
  }

  if (items === 0) {
    // A template with no assessment items makes `getPercentageComplete()` carry no
    // information, so the publication gate would have nothing to compare and every
    // topology would "pass". Refusing here is the difference between a useful
    // template and a silent no-op.
    throw new Error(
      'A template must carry at least one assessment item, otherwise validation cannot detect a broken topology',
    );
  }

  const bytes = await fs.readFile(filePath);
  if (bytes.length === 0) throw new Error('template file is empty');

  const digest = createHash('sha256').update(bytes).digest('hex');

  const existing = await prisma.packetTracerTemplate.findUnique({
    where: { key },
    select: { id: true, sha256: true },
  });

  if (existing && existing.sha256 === digest) {
    process.stdout.write(
      `Template "${key}" already registered with identical bytes.\n`,
    );
    return;
  }

  if (existing) {
    // Reached only when the digests differ — the identical-bytes case returned
    // above, so this is an idempotent re-run's counterpart: the same key holding
    // different bytes. There is no replacement path; see the module docstring.
    throw new Error(
      `Template "${key}" is already registered with different bytes. This script only inserts; it will not overwrite an existing row.`,
    );
  }

  const stored = await writeArtifact(bytes);

  const template = await prisma.packetTracerTemplate.create({
    data: {
      key,
      name,
      description: args.description ?? null,
      sha256: stored.sha256,
      sizeBytes: stored.sizeBytes,
      storageKey: stored.storageKey,
      packetTracerVersion,
      assessmentItemCount: items,
      baselinePercentage: percentage,
      baselineCountDownMs: countdownMs,
      active: true,
    },
    select: { id: true, key: true, sha256: true, sizeBytes: true },
  });

  process.stdout.write(
    `Registered template "${template.key}" (${template.sizeBytes} bytes, sha256 ${template.sha256.slice(0, 16)}…).\n`,
  );
}

main()
  .catch((error) => {
    process.stderr.write(`register-packet-tracer-template: ${error.message}\n`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect().catch(() => {});
  });
