import { createHash } from 'node:crypto';

/**
 * The canonical Packet Tracer build specification, and its identity hash.
 *
 * ## Why a hash at all
 *
 * The teacher's exam definition is mutable; a validated `.pka` is not. The two
 * must be bound together or a teacher can pass a test and then change the exam
 * before publishing. `buildSpecHash()` produces one stable string for a given
 * specification, a test run records the hash it validated, and publication
 * compares that recorded hash against the version's current one. A change to
 * anything that affects the artifact therefore invalidates every earlier pass —
 * by construction, not by remembering to call something.
 *
 * ## Why canonical JSON
 *
 * `JSON.stringify` preserves insertion order, so two logically identical
 * specifications built along different code paths would hash differently and
 * invalidate a perfectly good test. `canonicalise()` sorts object keys
 * recursively and drops `undefined`, making the hash a function of the
 * specification's *content* rather than of the order its author happened to
 * assign fields in.
 *
 * ## What is deliberately NOT in the specification
 *
 * Assessment items. They live inside the template `.pka`, authored once in the
 * Activity Wizard, and cannot be created through the script API — that is
 * `REFUTED`, not untested (architecture §24.32, four variants). The
 * specification therefore describes only what TOPOS is able to build: topology,
 * instructions and timer.
 */

/**
 * Bumped when the specification shape changes in a way that makes an older
 * artifact incomparable. A run recorded under a different version must not
 * authorise publication, so the version participates in the hash.
 *
 * `2` added `devices[].label`. Without it a link could only name a device by the
 * name Packet Tracer assigns, which TOPOS cannot predict and a teacher cannot be
 * asked to guess.
 */
export const BUILD_SPEC_SCHEMA_VERSION = 2;

/**
 * Packet Tracer `DeviceType` integers.
 *
 * Values are from the installed API reference
 * (`IpcAPI/class_logical_workspace.html`, `addDevice(DeviceType, …)`, which
 * spells the integers out) and were cross-checked against the framework
 * bytecode. Only the types this module can actually place are listed; anything
 * else is rejected rather than guessed, because a wrong integer places the
 * wrong device and the assessment then grades a topology nobody asked for.
 */
export const DEVICE_TYPES = Object.freeze({
  ROUTER: 0,
  SWITCH: 1,
  CLOUD: 2,
  HUB: 4,
  PC: 8,
  SERVER: 9,
  PRINTER: 10,
  WIRELESS_ROUTER: 11,
  IP_PHONE: 12,
  DSL_MODEM: 13,
  CABLE_MODEM: 14,
  MULTILAYER_SWITCH: 16,
  LAPTOP: 17,
  TABLET_PC: 18,
  PDA: 19,
  WIRELESS_END_DEVICE: 20,
  WIRED_END_DEVICE: 21,
  TV: 22,
});

/**
 * Packet Tracer `ConnectType` integers.
 *
 * `FIRST_TYPE = 8100` and the straight-through type is that same value — stated
 * in the installed API reference (`class_link.html`) and confirmed in the
 * framework bytecode (`sipush 8100`). The ordinal and the value differ, so the
 * ordinal must never be used.
 */
export const CONNECT_TYPES = Object.freeze({
  ETHERNET_STRAIGHT: 8100,
  ETHERNET_CROSS: 8101,
  ETHERNET_ROLL: 8102,
  FIBER_SINGLEMODE: 8103,
});

/** Hard ceilings that keep one job from asking the adapter to build a city. */
export const SPEC_LIMITS = Object.freeze({
  maxDevices: 40,
  maxLinks: 80,
  maxInstructionChars: 20000,
  maxTimerMs: 8 * 60 * 60 * 1000,
  minTimerMs: 60 * 1000,
  maxLabelChars: 40,
});

/**
 * Sorts object keys recursively and drops `undefined`, so the same logical
 * specification always serialises to the same string.
 *
 * Arrays keep their order: link and device order is meaningful to the adapter,
 * and reordering them is a genuine specification change.
 *
 * @param {unknown} value
 * @returns {unknown} a copy safe to `JSON.stringify`
 */
export function canonicalise(value) {
  if (Array.isArray(value)) return value.map(canonicalise);
  if (value instanceof Date) return value.toISOString();
  if (value && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value).sort()) {
      const entry = value[key];
      if (entry === undefined) continue;
      out[key] = canonicalise(entry);
    }
    return out;
  }
  if (typeof value === 'number' && !Number.isFinite(value)) {
    // NaN/Infinity serialise to `null`, which would silently collide with a
    // real null. Reject instead of producing a hash that means nothing.
    throw new TypeError(`non-finite number in build spec: ${value}`);
  }
  return value;
}

/**
 * SHA-256 over the canonical form of a build specification.
 *
 * @param {object} spec a specification returned by {@link normaliseSpec}
 * @returns {string} lowercase hex digest
 */
export function buildSpecHash(spec) {
  const json = JSON.stringify(canonicalise(spec));
  return createHash('sha256').update(json, 'utf8').digest('hex');
}

/** Raised for a specification TOPOS must not send to the adapter. */
export class BuildSpecError extends Error {
  /**
   * @param {string} code stable, teacher-safe identifier
   * @param {string} message short explanation
   */
  constructor(code, message) {
    super(message);
    this.name = 'BuildSpecError';
    this.code = code;
  }
}

const fail = (code, message) => {
  throw new BuildSpecError(code, message);
};

const requireString = (
  value,
  field,
  { max = 500, allowEmpty = false } = {},
) => {
  if (typeof value !== 'string') fail('SPEC_TYPE', `${field} must be a string`);
  const trimmed = value.trim();
  if (!allowEmpty && trimmed === '')
    fail('SPEC_EMPTY', `${field} must not be empty`);
  if (trimmed.length > max)
    fail('SPEC_TOO_LONG', `${field} exceeds ${max} characters`);
  return trimmed;
};

const requireInteger = (value, field) => {
  if (!Number.isInteger(value))
    fail('SPEC_TYPE', `${field} must be an integer`);
  return value;
};

/**
 * Normalises the teacher's Packet Tracer intent into the one shape the adapter
 * will ever see.
 *
 * Accepts the raw JSON stored on `AssessmentVersion.packetTracerSpec` and
 * returns a fully-defaulted, canonical object. Anything the adapter would have
 * to guess about is resolved here, so a malformed specification fails at the
 * Test button rather than halfway through building a topology.
 *
 * The returned object contains **no** identity or timing fields — those come
 * from the version and the template at call time — so the same teacher intent
 * hashes identically across versions that differ only in title or dates.
 *
 * @param {object} raw
 * @returns {{schemaVersion:number, topology:object, instructions:{html:string}, timer:{countDownMs:number}}}
 * @throws {BuildSpecError}
 */
export function normaliseSpec(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    fail('SPEC_SHAPE', 'packetTracerSpec must be an object');
  }

  const rawTopology = raw.topology ?? {};
  if (typeof rawTopology !== 'object' || Array.isArray(rawTopology)) {
    fail('SPEC_SHAPE', 'topology must be an object');
  }

  const devices = rawTopology.devices ?? [];
  const links = rawTopology.links ?? [];
  const removals = rawTopology.removeDevices ?? [];

  if (!Array.isArray(devices))
    fail('SPEC_SHAPE', 'topology.devices must be an array');
  if (!Array.isArray(links))
    fail('SPEC_SHAPE', 'topology.links must be an array');
  if (!Array.isArray(removals))
    fail('SPEC_SHAPE', 'topology.removeDevices must be an array');

  if (devices.length > SPEC_LIMITS.maxDevices) {
    fail(
      'SPEC_LIMIT',
      `at most ${SPEC_LIMITS.maxDevices} devices may be added`,
    );
  }
  if (links.length > SPEC_LIMITS.maxLinks) {
    fail('SPEC_LIMIT', `at most ${SPEC_LIMITS.maxLinks} links may be added`);
  }

  const labelsSeen = new Set();

  const normalisedDevices = devices.map((device, index) => {
    if (!device || typeof device !== 'object') {
      fail('SPEC_SHAPE', `devices[${index}] must be an object`);
    }
    const typeKey = requireString(device.type, `devices[${index}].type`, {
      max: 40,
    });
    const typeValue = DEVICE_TYPES[typeKey];
    if (typeValue === undefined) {
      fail(
        'SPEC_DEVICE_TYPE',
        `devices[${index}].type "${typeKey}" is not a known device type`,
      );
    }
    const x = device.x === undefined ? 0 : device.x;
    const y = device.y === undefined ? 0 : device.y;
    if (typeof x !== 'number' || !Number.isFinite(x)) {
      fail('SPEC_TYPE', `devices[${index}].x must be a number`);
    }
    if (typeof y !== 'number' || !Number.isFinite(y)) {
      fail('SPEC_TYPE', `devices[${index}].y must be a number`);
    }

    // The label is how a link names a device this specification adds. Packet
    // Tracer assigns the real name itself (`addDevice` answers it) and that name
    // depends on what the template already holds, so it is not knowable here.
    let label = null;
    if (device.label !== undefined && device.label !== null) {
      label = requireString(device.label, `devices[${index}].label`, {
        max: SPEC_LIMITS.maxLabelChars,
      });
      if (labelsSeen.has(label)) {
        fail(
          'SPEC_LABEL_DUPLICATE',
          `devices[${index}].label "${label}" is used more than once`,
        );
      }
      labelsSeen.add(label);
    }

    return {
      type: typeKey,
      typeValue,
      model: requireString(device.model, `devices[${index}].model`, {
        max: 60,
      }),
      label,
      x,
      y,
    };
  });

  const normalisedLinks = links.map((link, index) => {
    if (!link || typeof link !== 'object') {
      fail('SPEC_SHAPE', `links[${index}] must be an object`);
    }
    const connectKey = link.connectType ?? 'ETHERNET_STRAIGHT';
    const connectValue = CONNECT_TYPES[connectKey];
    if (connectValue === undefined) {
      fail(
        'SPEC_CONNECT_TYPE',
        `links[${index}].connectType "${connectKey}" is not a known cable type`,
      );
    }
    return {
      fromDevice: requireString(link.fromDevice, `links[${index}].fromDevice`, {
        max: 80,
      }),
      fromPort: requireString(link.fromPort, `links[${index}].fromPort`, {
        max: 60,
      }),
      toDevice: requireString(link.toDevice, `links[${index}].toDevice`, {
        max: 80,
      }),
      toPort: requireString(link.toPort, `links[${index}].toPort`, { max: 60 }),
      connectType: connectKey,
      connectValue,
    };
  });

  const normalisedRemovals = removals.map((name, index) =>
    requireString(name, `topology.removeDevices[${index}]`, { max: 80 }),
  );

  const instructions = raw.instructions ?? {};
  if (typeof instructions !== 'object' || Array.isArray(instructions)) {
    fail('SPEC_SHAPE', 'instructions must be an object');
  }
  const html = instructions.html === undefined ? '' : instructions.html;
  if (typeof html !== 'string')
    fail('SPEC_TYPE', 'instructions.html must be a string');
  if (html.length > SPEC_LIMITS.maxInstructionChars) {
    fail(
      'SPEC_TOO_LONG',
      `instructions exceed ${SPEC_LIMITS.maxInstructionChars} characters`,
    );
  }

  const timer = raw.timer ?? {};
  if (typeof timer !== 'object' || Array.isArray(timer)) {
    fail('SPEC_SHAPE', 'timer must be an object');
  }
  let countDownMs = 0;
  if (timer.countDownMs !== undefined && timer.countDownMs !== null) {
    countDownMs = requireInteger(timer.countDownMs, 'timer.countDownMs');
    if (countDownMs !== 0) {
      if (countDownMs < SPEC_LIMITS.minTimerMs) {
        fail(
          'SPEC_TIMER',
          `timer must be at least ${SPEC_LIMITS.minTimerMs} ms, or 0 for none`,
        );
      }
      if (countDownMs > SPEC_LIMITS.maxTimerMs) {
        fail(
          'SPEC_TIMER',
          `timer must be at most ${SPEC_LIMITS.maxTimerMs} ms`,
        );
      }
    }
  }

  return canonicalise({
    schemaVersion: BUILD_SPEC_SCHEMA_VERSION,
    topology: {
      devices: normalisedDevices,
      links: normalisedLinks,
      removeDevices: normalisedRemovals,
    },
    instructions: { html },
    timer: { countDownMs },
  });
}

/**
 * The full specification a run validates: the teacher's intent plus the exact
 * template bytes it will be applied to.
 *
 * The template's `sha256` is included because re-uploading different bytes
 * under the same key must invalidate an earlier pass. Including only the key
 * would let a template be swapped while its test result still authorised
 * publication.
 *
 * @param {{spec:object, templateKey:string, templateSha256:string, packetTracerVersion:string}} input
 * @returns {object} canonical specification, ready for {@link buildSpecHash}
 */
export function composeBuildSpecification({
  spec,
  templateKey,
  templateSha256,
  packetTracerVersion,
}) {
  if (typeof templateKey !== 'string' || templateKey.trim() === '') {
    fail('SPEC_TEMPLATE', 'templateKey is required');
  }
  if (
    typeof templateSha256 !== 'string' ||
    !/^[0-9a-f]{64}$/.test(templateSha256)
  ) {
    fail(
      'SPEC_TEMPLATE',
      'templateSha256 must be a lowercase hex SHA-256 digest',
    );
  }
  if (
    typeof packetTracerVersion !== 'string' ||
    packetTracerVersion.trim() === ''
  ) {
    fail('SPEC_TEMPLATE', 'packetTracerVersion is required');
  }

  return canonicalise({
    schemaVersion: spec.schemaVersion,
    template: {
      key: templateKey.trim(),
      sha256: templateSha256,
      packetTracerVersion: packetTracerVersion.trim(),
    },
    topology: spec.topology,
    instructions: spec.instructions,
    timer: spec.timer,
  });
}
