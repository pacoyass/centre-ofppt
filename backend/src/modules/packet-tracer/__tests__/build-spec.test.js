import { describe, expect, it } from 'vitest';

import {
  BUILD_SPEC_SCHEMA_VERSION,
  BuildSpecError,
  buildSpecHash,
  CONNECT_TYPES,
  canonicalise,
  composeBuildSpecification,
  DEVICE_TYPES,
  normaliseSpec,
  SPEC_LIMITS,
} from '../domain/build-spec.js';

/**
 * The canonical Packet Tracer build specification.
 *
 * Two properties matter most here and both are about *stability*, not features:
 *
 * 1. The same logical intent must always hash to the same value, regardless of
 *    the order its fields were written in. Otherwise a teacher who opens an exam
 *    and saves it unchanged would silently invalidate their own passing test.
 * 2. Any change that would alter the produced artifact must change the hash.
 *    Otherwise a teacher could pass a test and then change the topology before
 *    publishing — the exact gap the hash exists to close.
 */

const TEMPLATE = {
  templateKey: 'mqtt-basic',
  templateSha256: 'a'.repeat(64),
  packetTracerVersion: '9.0.1.0858',
};

const baseRaw = () => ({
  topology: {
    devices: [{ type: 'PC', model: 'PC-PT', x: 100, y: 200 }],
    links: [],
    removeDevices: [],
  },
  instructions: { html: '<p>Build the network</p>' },
  timer: { countDownMs: 600000 },
});

const hashOf = (raw, template = TEMPLATE) =>
  buildSpecHash(
    composeBuildSpecification({ spec: normaliseSpec(raw), ...template }),
  );

describe('canonicalise', () => {
  it('sorts object keys recursively so key order cannot change the hash', () => {
    const a = { b: 1, a: { d: 2, c: 3 } };
    const b = { a: { c: 3, d: 2 }, b: 1 };
    expect(JSON.stringify(canonicalise(a))).toBe(
      JSON.stringify(canonicalise(b)),
    );
  });

  it('drops undefined so an omitted field and an explicit undefined agree', () => {
    expect(canonicalise({ a: 1, b: undefined })).toEqual({ a: 1 });
  });

  it('preserves array order, because device and link order is meaningful', () => {
    expect(canonicalise([2, 1])).toEqual([2, 1]);
  });

  it('refuses a non-finite number instead of serialising it as null', () => {
    // JSON.stringify turns NaN into `null`, which would collide with a real
    // null and produce a hash that means nothing.
    expect(() => canonicalise({ x: Number.NaN })).toThrow(TypeError);
  });
});

describe('normaliseSpec — template independence', () => {
  it('produces an identical hash for the same intent written in a different key order', () => {
    const first = {
      timer: { countDownMs: 600000 },
      instructions: { html: '<p>Build the network</p>' },
      topology: {
        removeDevices: [],
        links: [],
        devices: [{ y: 200, x: 100, model: 'PC-PT', type: 'PC' }],
      },
    };
    expect(hashOf(first)).toBe(hashOf(baseRaw()));
  });

  it('resolves the device type to its verified Packet Tracer integer', () => {
    const spec = normaliseSpec(baseRaw());
    expect(spec.topology.devices[0].typeValue).toBe(DEVICE_TYPES.PC);
    expect(DEVICE_TYPES.PC).toBe(8);
    expect(DEVICE_TYPES.SWITCH).toBe(1);
  });

  it('defaults a link cable to straight-through, whose value is 8100', () => {
    const spec = normaliseSpec({
      ...baseRaw(),
      topology: {
        devices: [],
        removeDevices: [],
        links: [
          {
            fromDevice: 'Switch0',
            fromPort: 'FastEthernet0/1',
            toDevice: 'PC0',
            toPort: 'FastEthernet0',
          },
        ],
      },
    });
    expect(spec.topology.links[0].connectType).toBe('ETHERNET_STRAIGHT');
    expect(spec.topology.links[0].connectValue).toBe(
      CONNECT_TYPES.ETHERNET_STRAIGHT,
    );
    expect(CONNECT_TYPES.ETHERNET_STRAIGHT).toBe(8100);
  });

  it('defaults an absent timer to zero, meaning "no countdown"', () => {
    const raw = baseRaw();
    delete raw.timer;
    expect(normaliseSpec(raw).timer.countDownMs).toBe(0);
  });

  it('defaults absent instructions to an empty document, not undefined', () => {
    const raw = baseRaw();
    delete raw.instructions;
    expect(normaliseSpec(raw).instructions.html).toBe('');
  });

  it('stamps the schema version so an older artifact cannot authorise publication', () => {
    expect(normaliseSpec(baseRaw()).schemaVersion).toBe(
      BUILD_SPEC_SCHEMA_VERSION,
    );
  });
});

describe('normaliseSpec — every field that changes the artifact changes the hash', () => {
  it('changes when a device is added', () => {
    const before = hashOf(baseRaw());
    const raw = baseRaw();
    raw.topology.devices.push({
      type: 'SWITCH',
      model: '2960-24TT',
      x: 0,
      y: 0,
    });
    expect(hashOf(raw)).not.toBe(before);
  });

  it('changes when a device position moves', () => {
    const before = hashOf(baseRaw());
    const raw = baseRaw();
    raw.topology.devices[0].x = 999;
    expect(hashOf(raw)).not.toBe(before);
  });

  it('changes when a device is scheduled for removal', () => {
    const before = hashOf(baseRaw());
    const raw = baseRaw();
    raw.topology.removeDevices.push('Home Gateway0');
    expect(hashOf(raw)).not.toBe(before);
  });

  it('changes when the instruction text changes', () => {
    const before = hashOf(baseRaw());
    const raw = baseRaw();
    raw.instructions.html = '<p>Different</p>';
    expect(hashOf(raw)).not.toBe(before);
  });

  it('changes when the timer changes', () => {
    const before = hashOf(baseRaw());
    const raw = baseRaw();
    raw.timer.countDownMs = 900000;
    expect(hashOf(raw)).not.toBe(before);
  });

  it('changes when the template bytes change under the same key', () => {
    // Swapping a template must invalidate an earlier pass even though the key is
    // identical, which is why the digest participates in the hash.
    const sameKeyDifferentBytes = {
      ...TEMPLATE,
      templateSha256: 'b'.repeat(64),
    };
    expect(hashOf(baseRaw(), sameKeyDifferentBytes)).not.toBe(
      hashOf(baseRaw()),
    );
  });

  it('changes when the Packet Tracer build changes', () => {
    const otherBuild = { ...TEMPLATE, packetTracerVersion: '9.0.2.0000' };
    expect(hashOf(baseRaw(), otherBuild)).not.toBe(hashOf(baseRaw()));
  });
});

describe('normaliseSpec — rejects what the adapter must never be asked to do', () => {
  const expectCode = (raw, code) => {
    try {
      normaliseSpec(raw);
    } catch (error) {
      expect(error).toBeInstanceOf(BuildSpecError);
      expect(error.code).toBe(code);
      return;
    }
    throw new Error(`expected a BuildSpecError with code ${code}`);
  };

  it('rejects an unknown device type rather than guessing an integer', () => {
    // A wrong integer places the wrong device and the assessment then grades a
    // topology nobody asked for, so guessing is worse than refusing.
    const raw = baseRaw();
    raw.topology.devices[0].type = 'QUANTUM_ROUTER';
    expectCode(raw, 'SPEC_DEVICE_TYPE');
  });

  it('rejects an unknown cable type', () => {
    const raw = baseRaw();
    raw.topology.links = [
      {
        fromDevice: 'A',
        fromPort: 'p',
        toDevice: 'B',
        toPort: 'p',
        connectType: 'WISHFUL_THINKING',
      },
    ];
    expectCode(raw, 'SPEC_CONNECT_TYPE');
  });

  it('rejects a missing device model', () => {
    const raw = baseRaw();
    raw.topology.devices[0].model = '   ';
    expectCode(raw, 'SPEC_EMPTY');
  });

  it('rejects more devices than the ceiling', () => {
    const raw = baseRaw();
    raw.topology.devices = Array.from(
      { length: SPEC_LIMITS.maxDevices + 1 },
      () => ({
        type: 'PC',
        model: 'PC-PT',
        x: 0,
        y: 0,
      }),
    );
    expectCode(raw, 'SPEC_LIMIT');
  });

  it('rejects a timer below the minimum', () => {
    const raw = baseRaw();
    raw.timer.countDownMs = 1000;
    expectCode(raw, 'SPEC_TIMER');
  });

  it('rejects oversized instructions', () => {
    const raw = baseRaw();
    raw.instructions.html = 'x'.repeat(SPEC_LIMITS.maxInstructionChars + 1);
    expectCode(raw, 'SPEC_TOO_LONG');
  });

  it('rejects a non-object specification', () => {
    expectCode('not a spec', 'SPEC_SHAPE');
  });

  it('rejects a template digest that is not a SHA-256', () => {
    expect(() =>
      composeBuildSpecification({
        spec: normaliseSpec(baseRaw()),
        ...TEMPLATE,
        templateSha256: 'abc',
      }),
    ).toThrow(BuildSpecError);
  });
});

describe('device labels', () => {
  /**
   * A label is how a link names a device the specification adds.
   *
   * Packet Tracer assigns the real name inside `addDevice` and answers it, and
   * that name depends on what the template already holds — so it cannot be known
   * when the specification is written. Without labels, a link could only name a
   * device a teacher would have to guess, which is exactly the manual step the
   * product requirement forbids.
   */

  const withLabel = (label) => {
    const raw = baseRaw();
    raw.topology.devices = [
      { type: 'SWITCH', model: '2960-24TT', label, x: 0, y: 0 },
    ];
    return raw;
  };

  /** Local, because the other `expectCode` is scoped to its own block. */
  const expectCode = (raw, code) => {
    try {
      normaliseSpec(raw);
    } catch (error) {
      expect(error).toBeInstanceOf(BuildSpecError);
      expect(error.code).toBe(code);
      return;
    }
    throw new Error(`expected a BuildSpecError with code ${code}`);
  };

  it('carries a label through normalisation', () => {
    const spec = normaliseSpec(withLabel('SW1'));
    expect(spec.topology.devices[0].label).toBe('SW1');
  });

  it('defaults a missing label to null rather than to an empty string', () => {
    // `null` and `''` would hash differently while meaning the same thing, so
    // the absent case is normalised once.
    const spec = normaliseSpec(withLabel(undefined));
    expect(spec.topology.devices[0].label).toBeNull();
  });

  it('refuses a duplicate label, which would make a link ambiguous', () => {
    const raw = baseRaw();
    raw.topology.devices = [
      { type: 'SWITCH', model: '2960-24TT', label: 'EDGE', x: 0, y: 0 },
      { type: 'PC', model: 'PC-PT', label: 'EDGE', x: 100, y: 0 },
    ];

    expectCode(raw, 'SPEC_LABEL_DUPLICATE');
  });

  it('refuses a label longer than the ceiling', () => {
    expectCode(
      withLabel('x'.repeat(SPEC_LIMITS.maxLabelChars + 1)),
      'SPEC_TOO_LONG',
    );
  });

  it('changes the hash, because a relabelled device is a different build', () => {
    const first = buildSpecHash(
      composeBuildSpecification({
        spec: normaliseSpec(withLabel('A')),
        ...TEMPLATE,
      }),
    );
    const second = buildSpecHash(
      composeBuildSpecification({
        spec: normaliseSpec(withLabel('B')),
        ...TEMPLATE,
      }),
    );

    expect(first).not.toBe(second);
  });

  it('records the specification schema version in the hash', () => {
    expect(BUILD_SPEC_SCHEMA_VERSION).toBe(2);
    const spec = normaliseSpec(baseRaw());
    expect(spec.schemaVersion).toBe(2);
  });
});
