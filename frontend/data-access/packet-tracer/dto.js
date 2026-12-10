import "server-only";

/**
 * Packet Tracer DTO mappers — the boundary between the Express payload and the
 * UI (AGENTS.md Data Security Rules, rule 2).
 *
 * ## What is deliberately dropped
 *
 * `definitionHash`, `templateId`, `storageKey`, `sha256` and the job id. They are
 * identity and infrastructure: the UI never needs to compare hashes (the backend
 * already answers `publishable`), never addresses a template by id (it picks one
 * from the catalogue) and must never learn where an artifact lives. Forwarding
 * them would be forwarding the internals the feature is careful to keep
 * server-side, and a digest in a component is a digest in a screenshot.
 *
 * ## What is kept
 *
 * The per-check list, verbatim and in order. It is the whole point of showing a
 * result: "the topology does not satisfy the template's assessment" is only
 * actionable next to the percentage that was read and the baseline it was
 * compared against. Every detail string is produced by the backend's
 * `validation-report.js` from measurements, so it carries no path and no trace.
 *
 * ## Unknown check ids
 *
 * A check id this version does not recognise is passed through rather than
 * dropped. If the backend gains a check, the teacher sees it as an extra row
 * instead of silently seeing a shorter list that looks complete.
 */

const RUN_STATUSES = new Set([
  "QUEUED",
  "RUNNING",
  "PASSED",
  "FAILED",
  "ERROR",
  "SUPERSEDED",
]);

const toText = (value) => (typeof value === "string" ? value : "");
const toNullableText = (value) =>
  typeof value === "string" && value.length > 0 ? value : null;
const toNumber = (value) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

/**
 * One template in the picker.
 *
 * @param {object|null|undefined} row
 * @returns {object|null}
 */
export function mapToPacketTracerTemplateDTO(row) {
  if (!row?.id) return null;

  return {
    id: row.id,
    key: toText(row.key),
    name: toText(row.name),
    description: toNullableText(row.description),
    packetTracerVersion: toText(row.packetTracerVersion),
    assessmentItemCount: Number.isFinite(row.assessmentItemCount)
      ? row.assessmentItemCount
      : 0,
    baselinePercentage: toNumber(row.baselinePercentage) ?? 0,
  };
}

/**
 * @param {unknown} list
 * @returns {object[]}
 */
export function mapToPacketTracerTemplateListDTO(list) {
  return (Array.isArray(list) ? list : [])
    .map(mapToPacketTracerTemplateDTO)
    .filter(Boolean);
}

/**
 * One check row.
 *
 * @param {object|null|undefined} row
 * @returns {object|null}
 */
function toCheckDTO(row) {
  if (!row || typeof row.id !== "string") return null;

  return {
    id: row.id,
    passed: row.passed === true,
    detail: toText(row.detail),
  };
}

/**
 * One non-blocking observation.
 *
 * @param {object|null|undefined} row
 * @returns {object|null}
 */
function toWarningDTO(row) {
  if (!row || typeof row.id !== "string") return null;

  return { id: row.id, detail: toText(row.detail) };
}

/**
 * The latest run, as the panel renders it.
 *
 * @param {object|null|undefined} row
 * @returns {object|null}
 */
export function mapToPacketTracerRunDTO(row) {
  if (!row?.id) return null;

  return {
    id: row.id,
    status: RUN_STATUSES.has(row.status) ? row.status : "ERROR",
    queuedAt: row.queuedAt ?? null,
    startedAt: row.startedAt ?? null,
    finishedAt: row.finishedAt ?? null,
    attempts: Number.isFinite(row.attempts) ? row.attempts : 0,
    errorCode: toNullableText(row.errorCode),
    errorMessage: toNullableText(row.errorMessage),
    checks: (Array.isArray(row.checks) ? row.checks : [])
      .map(toCheckDTO)
      .filter(Boolean),
    warnings: (Array.isArray(row.warnings) ? row.warnings : [])
      .map(toWarningDTO)
      .filter(Boolean),
    artifact: row.artifact
      ? {
          sizeBytes: Number.isFinite(row.artifact.sizeBytes)
            ? row.artifact.sizeBytes
            : 0,
          createdAt: row.artifact.createdAt ?? null,
        }
      : null,
  };
}

/**
 * The topology description, as the editor reads it back.
 *
 * Copied field by field rather than passed through, for the same reason
 * everything else here is: a field the backend adds later must be a deliberate
 * addition to this mapper, not something that silently reaches a component. The
 * normalised spec carries `typeValue` and `connectValue` — the integers the
 * adapter needs — and those are dropped, because the editor works in names.
 *
 * @param {object|null|undefined} spec
 * @returns {object|null}
 */
export function mapToPacketTracerSpecDTO(spec) {
  if (!spec || typeof spec !== "object") return null;

  const topology = spec.topology ?? {};

  return {
    topology: {
      devices: (Array.isArray(topology.devices) ? topology.devices : []).map(
        (device) => ({
          type: toText(device.type),
          model: toText(device.model),
          label: toNullableText(device.label),
          x: Number.isFinite(device.x) ? device.x : 0,
          y: Number.isFinite(device.y) ? device.y : 0,
        }),
      ),
      links: (Array.isArray(topology.links) ? topology.links : []).map(
        (link) => ({
          fromDevice: toText(link.fromDevice),
          fromPort: toText(link.fromPort),
          toDevice: toText(link.toDevice),
          toPort: toText(link.toPort),
          connectType: toText(link.connectType),
        }),
      ),
      removeDevices: (Array.isArray(topology.removeDevices)
        ? topology.removeDevices
        : []
      ).filter((name) => typeof name === "string"),
    },
    instructions: { html: toText(spec.instructions?.html) },
    timer: {
      countDownMs: Number.isFinite(spec.timer?.countDownMs)
        ? spec.timer.countDownMs
        : 0,
    },
  };
}

/**
 * The state of a version's practical part.
 *
 * @param {object|null|undefined} data
 * @returns {object|null}
 */
export function mapToPacketTracerStateDTO(data) {
  if (!data || typeof data !== "object") return null;

  return {
    template: mapToPacketTracerTemplateDTO(data.template),
    hasTemplate: Boolean(data.template),
    definitionIssue: toNullableText(data.definitionIssue),
    spec: mapToPacketTracerSpecDTO(data.spec),
    latestRun: mapToPacketTracerRunDTO(data.latestRun),
    publishable: data.publishable === true,
    blockedReason: toNullableText(data.blockedReason),
  };
}
