import { z } from 'zod';

import { MAX_ARTIFACT_BASE64_CHARS } from '../domain/artifact-limits.js';
import {
  BUILD_SPEC_SCHEMA_VERSION,
  CONNECT_TYPES,
  DEVICE_TYPES,
  SPEC_LIMITS,
} from '../domain/build-spec.js';

/**
 * Packet Tracer validation schemas.
 *
 * ## Why the spec schema is strict
 *
 * The adapter turns this JSON into Packet Tracer API calls on a machine that can
 * place devices and open windows. A permissive schema would let a teacher reach
 * an argument shape the adapter must then guess at, and a wrong `DeviceType`
 * integer places the wrong device — so the enum names are validated here and the
 * integers are resolved in the domain layer, where the verified tables live.
 *
 * ## Why the report schema is not here
 *
 * The adapter's report is validated by `decideVerdict`, not by Zod: its job is a
 * verdict with a per-check explanation, and a Zod failure would collapse "the
 * topology no longer satisfies the assessment" into "invalid request data". The
 * wire shape is checked structurally by the controller instead.
 */

const deviceTypeNames = Object.keys(DEVICE_TYPES);
const connectTypeNames = Object.keys(CONNECT_TYPES);

/** A generated device name or port name. Deliberately narrow: no separators. */
const portName = z
  .string()
  .trim()
  .min(1, 'Port name is required')
  .max(60, 'Port name is too long');

const deviceRef = z
  .string()
  .trim()
  .min(1, 'Device name is required')
  .max(80, 'Device name is too long');

const specDeviceSchema = z.object({
  type: z.enum(deviceTypeNames, {
    errorMap: () => ({
      message: `Type must be one of: ${deviceTypeNames.join(', ')}`,
    }),
  }),
  model: z
    .string()
    .trim()
    .min(1, 'Model is required')
    .max(60, 'Model is too long'),
  x: z.number().finite().default(0),
  y: z.number().finite().default(0),
});

const specLinkSchema = z.object({
  fromDevice: deviceRef,
  fromPort: portName,
  toDevice: deviceRef,
  toPort: portName,
  connectType: z
    .enum(connectTypeNames, {
      errorMap: () => ({
        message: `Cable type must be one of: ${connectTypeNames.join(', ')}`,
      }),
    })
    .default('ETHERNET_STRAIGHT'),
});

/**
 * The teacher-editable Packet Tracer specification.
 *
 * Defaults mirror the domain layer so a partially-filled form is valid rather
 * than surprising: an exam with no topology edits is a legitimate exam.
 */
export const packetTracerSpecSchema = z
  .object({
    topology: z
      .object({
        devices: z
          .array(specDeviceSchema)
          .max(SPEC_LIMITS.maxDevices)
          .default([]),
        links: z.array(specLinkSchema).max(SPEC_LIMITS.maxLinks).default([]),
        removeDevices: z
          .array(deviceRef)
          .max(SPEC_LIMITS.maxDevices)
          .default([]),
      })
      .default({ devices: [], links: [], removeDevices: [] }),
    instructions: z
      .object({
        html: z
          .string()
          .max(SPEC_LIMITS.maxInstructionChars, 'Instructions are too long')
          .default(''),
      })
      .default({ html: '' }),
    timer: z
      .object({
        countDownMs: z
          .number()
          .int('Timer must be a whole number of milliseconds')
          .min(0, 'Timer cannot be negative')
          .max(SPEC_LIMITS.maxTimerMs, 'Timer is too long')
          .refine((value) => value === 0 || value >= SPEC_LIMITS.minTimerMs, {
            message: `Timer must be at least ${SPEC_LIMITS.minTimerMs} ms, or 0 for none`,
          })
          .default(0),
      })
      .default({ countDownMs: 0 }),
  })
  .strict();

/** Route params for every Packet Tracer route. */
export const packetTracerVersionParamsSchema = z.object({
  params: z.object({
    assessmentId: z.string().uuid('Assessment id must be a UUID'),
    versionId: z.string().uuid('Version id must be a UUID'),
  }),
});

/**
 * Body of `PATCH /…/packet-tracer`.
 *
 * Both fields are optional so a teacher can set the template first and the
 * topology afterwards. `packetTracerSpec: null` clears the practical part
 * entirely, which is a legitimate edit — an exam can stop being a practical exam
 * before it is published.
 */
export const updatePacketTracerSettingSchema = z.object({
  params: packetTracerVersionParamsSchema.shape.params,
  body: z
    .object({
      templateId: z
        .string()
        .uuid('Template id must be a UUID')
        .nullable()
        .optional(),
      spec: packetTracerSpecSchema.nullable().optional(),
    })
    .strict()
    .refine(
      (body) => body.templateId !== undefined || body.spec !== undefined,
      {
        message: 'Provide templateId or spec',
      },
    ),
});

/**
 * Body the adapter posts back with its result.
 *
 * `artifactBase64` is capped at the Base64 length of `MAX_ARTIFACT_BYTES`, the one
 * documented artifact ceiling — the same number the store enforces on the decoded
 * bytes and the same number the route's body parser is sized from. It used to be
 * `maxDevices × 4 MB` (160 MB), which no transport could carry: the parser
 * answered 413 long before this schema was consulted, so the schema advertised a
 * limit that could never be reached. The decode is done by the service, which
 * writes the bytes itself — the adapter never gets to name a path.
 */
export const reportTestResultSchema = z.object({
  params: z.object({
    runId: z.string().uuid('Run id must be a UUID'),
  }),
  body: z
    .object({
      report: z.record(z.string(), z.unknown()),
      artifactBase64: z
        .string()
        .max(MAX_ARTIFACT_BASE64_CHARS, 'Artifact is too large')
        .nullable()
        .optional(),
      generatorVersion: z.string().trim().min(1).max(40),
      // The fence the adapter was dispatched under. Optional by design: an adapter
      // started before this field existed sends nothing, and a route that required
      // it would reject every in-flight run across the deploy. `recordTestResult`
      // is what decides — a run that carries a token refuses a report without one.
      adapterId: z.string().trim().min(1).max(64).nullable().optional(),
    })
    .strict(),
});

/** Re-exported so a caller can assert the version it is reading. */
export const PACKET_TRACER_SPEC_VERSION = BUILD_SPEC_SCHEMA_VERSION;
