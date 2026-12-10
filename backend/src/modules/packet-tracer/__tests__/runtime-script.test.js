import { describe, expect, it } from 'vitest';

import {
  buildRuntimeScript,
  decodeResultFilename,
  encodeResultFilename,
  RESULT_FLAGS,
  RESULT_PREFIX,
} from '../domain/runtime-script.js';

/**
 * The generated Packet Tracer runtime script and its result encoding.
 *
 * The encoding is the adapter's only crash-proof channel: `SystemFileManager` has
 * no write, `dprint` lives in a dialog that Packet Tracer has taken down with it
 * three times, and the one thing proven to survive is the artifact's own
 * filename (§25.5). So these tests pin two properties above all:
 *
 * 1. **A round trip is exact.** A measurement read back after a restart must be
 *    the value that was written, not an approximation.
 * 2. **Teacher text cannot become code.** The script is generated from fields a
 *    teacher controls and is executed with Packet Tracer's privileges, so every
 *    interpolated value must be a well-formed string literal.
 */

const spec = () => ({
  schemaVersion: 1,
  topology: {
    devices: [
      { type: 'SWITCH', typeValue: 1, model: '2960-24TT', x: 300, y: 200 },
    ],
    links: [
      {
        fromDevice: 'Switch0',
        fromPort: 'FastEthernet0/1',
        toDevice: 'PC0',
        toPort: 'FastEthernet0',
        connectType: 'ETHERNET_STRAIGHT',
        connectValue: 8100,
      },
    ],
    removeDevices: ['Home Gateway0'],
  },
  instructions: { html: '<p>Build it</p>' },
  timer: { countDownMs: 600000 },
});

const measurements = (overrides = {}) => ({
  assessmentItemCount: 8,
  assessmentScoreCount: 8,
  leafCount: 473,
  treeChildCount: 8,
  percentageComplete: 12.5,
  isActivityFile: true,
  flags: 63,
  countDownMs: 10000,
  devicesAdded: 1,
  linksAdded: 1,
  ...overrides,
});

describe('encodeResultFilename', () => {
  it('produces a parseable name starting with the prefix', () => {
    const name = encodeResultFilename(measurements());
    expect(name.startsWith(`${RESULT_PREFIX}-`)).toBe(true);
    expect(name.endsWith('.pka')).toBe(true);
  });

  it('carries the percentage in hundredths, so 12.5 survives as 1250', () => {
    // A raw float in the name would collide with the extension separator and
    // format differently across locales.
    const name = encodeResultFilename(measurements());
    expect(name.split('-')[5]).toBe('1250');
  });

  it('encodes a missing measurement as "x", never as zero', () => {
    // Zero is a real, meaningful measurement; conflating it with "unknown" would
    // let an unread value pass a check that compares against a baseline of zero.
    const name = encodeResultFilename(measurements({ leafCount: null }));
    expect(name.split('-')[3]).toBe('x');
  });

  it('encodes a failed activity check as 0 and a passed one as 1', () => {
    expect(
      encodeResultFilename(measurements({ isActivityFile: false })).split(
        '-',
      )[6],
    ).toBe('0');
    expect(
      encodeResultFilename(measurements({ isActivityFile: true })).split(
        '-',
      )[6],
    ).toBe('1');
  });
});

describe('decodeResultFilename', () => {
  it('round-trips every field exactly', () => {
    const original = measurements();
    expect(decodeResultFilename(encodeResultFilename(original))).toEqual(
      original,
    );
  });

  it('round-trips a zero percentage without confusing it for a missing one', () => {
    const zeroed = measurements({ percentageComplete: 0 });
    expect(
      decodeResultFilename(encodeResultFilename(zeroed)).percentageComplete,
    ).toBe(0);
  });

  it('round-trips a null measurement as null', () => {
    const partial = measurements({ treeChildCount: null });
    expect(
      decodeResultFilename(encodeResultFilename(partial)).treeChildCount,
    ).toBeNull();
  });

  it('ignores a file that is not ours', () => {
    expect(decodeResultFilename('seed_activity.pka')).toBeNull();
    expect(decodeResultFilename('OUT3_b8-45_a9-46.pka')).toBeNull();
    expect(decodeResultFilename('')).toBeNull();
    expect(decodeResultFilename(null)).toBeNull();
  });

  it('ignores a file that is ours but truncated', () => {
    expect(decodeResultFilename(`${RESULT_PREFIX}-8-8.pka`)).toBeNull();
  });

  it('ignores a non-.pka carrying our prefix', () => {
    // A `.pkt` is not an activity and must never be read as one; the topology
    // would be there and the assessment would not.
    const name = encodeResultFilename(measurements()).replace(/\.pka$/, '.pkt');
    expect(decodeResultFilename(name)).toBeNull();
  });
});

describe('buildRuntimeScript', () => {
  const build = (overrides = {}) =>
    buildRuntimeScript({
      templatePath: 'C:/pt/template.pka',
      outputDirectory: 'C:/pt/out',
      spec: spec(),
      ...overrides,
    });

  it('returns a script naming both paths', () => {
    const { script } = build();
    expect(script).toContain('C:/pt/template.pka');
    expect(script).toContain('C:/pt/out');
  });

  it('bakes the verified integers, not the enum names', () => {
    // `ComparatorClass` and friends are `undefined` inside the script scope, so
    // an enum reference would be a runtime `ReferenceError`.
    const { script } = build();
    expect(script).toContain('"t":1');
    expect(script).toContain('"c":8100');
    expect(script).not.toContain('DeviceType.');
    expect(script).not.toContain('ConnectType.');
  });

  it('defines main and cleanUp, which is the lifecycle Packet Tracer calls', () => {
    const { script } = build();
    expect(script).toMatch(/function main\s*\(/);
    expect(script).toMatch(/function cleanUp\s*\(/);
  });

  it('never throws out of main — every step is wrapped', () => {
    // An uncaught error can take the session down with the artifact half written,
    // so a failure must be recorded in flags rather than propagated.
    const { script } = build();
    expect(script).toContain("dprint('TOPOS done flags='");
    expect(script).not.toMatch(/^\s*throw /m);
  });

  it('uses removeDevice for exclusions', () => {
    const { script } = build();
    expect(script).toContain('removeDevice');
    expect(script).toContain('Home Gateway0');
  });

  it('measures before saving and reopens after, so a discarded write is visible', () => {
    const { script } = build();
    const saveAt = script.indexOf('fileSaveAs');
    const reopenAt = script.indexOf('aw.fileOpen(OUTDIR');
    expect(saveAt).toBeGreaterThan(-1);
    expect(reopenAt).toBeGreaterThan(saveAt);
  });

  /**
   * The reopen handshake.
   *
   * Attempt 6 failed `CHECK_REOPENSUCCEEDED` on a run whose artifact was real:
   * 806,116 bytes, digest verified, 12.5% matching the baseline. The flag could not
   * reach the backend because the build name is the only channel that carries
   * flags, and step 6 had to write it *before* the reopen happened — so the name
   * always described a lifecycle that had not finished. These tests pin the
   * ordering and the evidence that fix it.
   */
  describe('reopen handshake', () => {
    const reopenFlag = `${RESULT_FLAGS.reopenSucceeded}`;

    it('proves the reopen by re-measuring the file, not by isActivityFile alone', () => {
      // `isActivityFile()` says the file parsed. It does not say the activity
      // survived, which is the failure the step exists to catch.
      const { script } = build();
      const openAt = script.indexOf('aw.fileOpen(OUTDIR');
      const flagAt = script.indexOf(`FLAGS = FLAGS | ${reopenFlag}`);
      expect(flagAt).toBeGreaterThan(openAt);

      const guard = script.slice(openAt, flagAt);
      expect(guard).toContain('isActivityFile()');
      expect(guard).toContain('getAssessmentItemsCount()');
      expect(guard).toContain('getPercentageComplete()');
      expect(guard).toContain('roundPct');
    });

    it('sets the reopen bit in exactly one place', () => {
      const { script } = build();
      const occurrences = script.split(`FLAGS | ${reopenFlag}`).length - 1;
      expect(occurrences).toBe(1);
    });

    it('writes the reported artifact after the verification, not before', () => {
      // The reported file's name claims the reopen happened, so it must be written
      // once that is known.
      const { script } = build();
      const firstSave = script.indexOf('fileSaveAs');
      const firstOpen = script.indexOf('aw.fileOpen(OUTDIR');
      const secondSave = script.indexOf('fileSaveAs', firstOpen);
      const secondOpen = script.indexOf('aw.fileOpen(OUTDIR', firstOpen + 1);

      expect(firstSave).toBeGreaterThan(-1);
      expect(secondSave).toBeGreaterThan(firstOpen);
      // ...and that write is itself verified, because the name is a claim about it.
      expect(secondOpen).toBeGreaterThan(secondSave);

      // Ordering alone is not enough — a `fileSaveAs` that is present but never
      // reached reads the same. The write must sit behind the verification guard,
      // which is the property that makes the reported name honest.
      const guardAt = script.indexOf('if (verified) {');
      expect(guardAt).toBeGreaterThan(firstOpen);
      expect(guardAt).toBeLessThan(secondSave);
    });

    it('withdraws the claim and rewrites the name when the reported write does not read back', () => {
      const { script } = build();
      const clearAt = script.indexOf(`FLAGS = FLAGS & ~${reopenFlag}`);
      expect(clearAt).toBeGreaterThan(-1);

      const correctiveSave = script.indexOf('fileSaveAs', clearAt);
      expect(correctiveSave).toBeGreaterThan(clearAt);
    });

    it('reports the final flags only after every save has happened', () => {
      const { script } = build();
      const lastSave = script.lastIndexOf('fileSaveAs');
      const reportAt = script.indexOf("dprint('TOPOS done flags='");
      expect(reportAt).toBeGreaterThan(lastSave);
    });
  });

  it('escapes a quote in teacher text so it cannot end the string literal', () => {
    const hostile = spec();
    hostile.instructions.html = '</script><script>alert(1)</script>"';
    const { script } = build({ spec: hostile });
    expect(script).not.toContain('</script>');
    expect(script).toContain('\\u003c');
  });

  it('escapes a backslash and a newline in template paths', () => {
    const { script } = build({ templatePath: 'C:\\pt\\a"b\\c.pka' });
    expect(script).toContain('C:\\\\pt\\\\a\\"b\\\\c.pka');
  });

  it('refuses a missing template path', () => {
    expect(() => build({ templatePath: '' })).toThrow(/templatePath/);
  });

  it('refuses a missing output directory', () => {
    expect(() => build({ outputDirectory: '  ' })).toThrow(/outputDirectory/);
  });

  it('refuses a missing specification', () => {
    expect(() => build({ spec: null })).toThrow(/spec/);
  });

  it('states the filename shape, so the adapter parses what this writes', () => {
    const { expectedFilenameShape } = build();
    expect(expectedFilenameShape).toContain('<items>');
    expect(expectedFilenameShape).toContain('<pctHundredths>');
  });
});

describe('RESULT_FLAGS', () => {
  it('gives every recorded fact a distinct bit', () => {
    const values = Object.values(RESULT_FLAGS);
    expect(new Set(values).size).toBe(values.length);
    values.forEach((value) => {
      // A power of two, so bits compose without collisions.
      expect(value & (value - 1)).toBe(0);
    });
  });
});

describe('device labels in the generated script', () => {
  /**
   * A link names its endpoints through the label the specification gave the
   * device, because the name Packet Tracer assigns is only known at runtime.
   * These tests pin both halves: the label travels into the script, and the
   * script resolves it against what `addDevice` answered.
   */

  const build = (specification) =>
    buildRuntimeScript({
      templatePath: 'C:/pt/template.pka',
      outputDirectory: 'C:/pt/out',
      spec: specification,
    });

  /** A device carrying a label, and a link that names it by that label. */
  const labelled = (label = 'CLIENT') => ({
    schemaVersion: 2,
    topology: {
      devices: [
        { type: 'PC', typeValue: 8, model: 'PC-PT', label, x: 10, y: 20 },
      ],
      links: [
        {
          fromDevice: 'CLIENT',
          fromPort: 'FastEthernet0',
          toDevice: 'Switch0',
          toPort: 'FastEthernet0/1',
          connectType: 'ETHERNET_STRAIGHT',
          connectValue: 8100,
        },
      ],
      removeDevices: [],
    },
    instructions: { html: '' },
    timer: { countDownMs: 0 },
  });

  it('emits the label as the device shorthand the loop reads', () => {
    const { script } = build(labelled());
    expect(script).toContain('"l":"CLIENT"');
  });

  it('resolves a link endpoint through the label map, falling back to a literal name', () => {
    const { script } = build(labelled());

    // The map is filled from what addDevice answered, never from the label.
    expect(script).toContain('labels[d.l] = assigned');
    // Both endpoints are resolved, so a template-resident device named directly
    // still works.
    expect(script).toContain('labels[k.fd] || k.fd');
    expect(script).toContain('labels[k.td] || k.td');
  });

  it('keeps the label map local to the build step, so two runs cannot share it', () => {
    const { script } = build(labelled());

    expect(script).toContain('var labels = {};');
    // Declared inside the `safe(...)` step rather than at script scope.
    expect(script).not.toContain('var LABELS');
  });

  it('carries an empty label for an unlabelled device without breaking the loop', () => {
    const unlabelled = labelled();
    delete unlabelled.topology.devices[0].label;

    const { script } = build(unlabelled);

    expect(script).toContain('"l":""');
    // The guard is what stops an absent label from creating a `""` key that
    // every unlabelled link would then resolve to.
    expect(script).toContain("if (d.l !== '')");
  });
});
