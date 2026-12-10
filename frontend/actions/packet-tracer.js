"use server";

import { revalidatePath } from "next/cache";

import {
  getPacketTracerStateDAL,
  startPacketTracerTestDAL,
  updatePacketTracerDAL,
} from "@/data-access/packet-tracer/dal";

/**
 * Packet Tracer mutations, and the read the panel polls with.
 *
 * Every mutation has the `(prevState, formData)` shape `useActionState` requires.
 * Session and CSRF are re-checked inside `mutateRequest`, never here — an action
 * is reachable by a direct POST.
 *
 * ## Why the specification is built here and not in the component
 *
 * The component posts a small, flat form: a template id, a timer in minutes, an
 * instructions blob, and one repeating group per device and per link. Turning
 * that into the `packetTracerSpec` the backend validates is form parsing, which
 * belongs on the server: it keeps the client from having to know the backend's
 * schema, and it means a malformed field is refused with a message rather than
 * with a request the backend rejects opaquely.
 *
 * ## What this action does not do
 *
 * It never sends a score, a percentage or a verdict. The adapter measures those
 * and the backend decides them. There is deliberately no field for them anywhere
 * in this file.
 */

/** Field names the device rows use, in the order the form renders them. */
const DEVICE_FIELDS = [
  "deviceType",
  "deviceModel",
  "deviceLabel",
  "deviceX",
  "deviceY",
];
const LINK_FIELDS = [
  "linkFrom",
  "linkFromPort",
  "linkTo",
  "linkToPort",
  "linkCable",
];

/**
 * Reads one parallel-array field group into rows.
 *
 * The form posts `deviceType` once per row, so the Nth value of each field
 * belongs to the Nth row. Rows are dropped when their identity fields are blank,
 * which is what makes an empty trailing row harmless.
 *
 * @param {FormData} formData
 * @param {string[]} fields
 * @param {(row: Record<string,string>) => boolean} isEmpty
 * @returns {Array<Record<string,string>>}
 */
function readRows(formData, fields, isEmpty) {
  const columns = fields.map((field) => formData.getAll(field).map(String));
  const rowCount = columns.reduce(
    (max, column) => Math.max(max, column.length),
    0,
  );

  const rows = [];
  for (let index = 0; index < rowCount; index += 1) {
    const row = {};
    fields.forEach((field, column) => {
      row[field] = (columns[column][index] ?? "").trim();
    });
    if (!isEmpty(row)) rows.push(row);
  }
  return rows;
}

/**
 * Builds the `packetTracerSpec` body the backend validates.
 *
 * Numeric fields are only included when they parse. Sending `NaN` or an empty
 * string would be refused with a schema message about a type; omitting the field
 * lets the backend apply its own documented default, which is the behaviour the
 * domain already specifies.
 *
 * @param {FormData} formData
 * @returns {object}
 */
function buildSpec(formData) {
  const devices = readRows(
    formData,
    DEVICE_FIELDS,
    (row) => !row.deviceType,
  ).map((row) => {
    const device = { type: row.deviceType, model: row.deviceModel };
    if (row.deviceLabel) device.label = row.deviceLabel;

    const x = Number(row.deviceX);
    if (Number.isFinite(x)) device.x = x;
    const y = Number(row.deviceY);
    if (Number.isFinite(y)) device.y = y;

    return device;
  });

  const links = readRows(
    formData,
    LINK_FIELDS,
    (row) => !row.linkFrom && !row.linkTo,
  ).map((row) => {
    const link = {
      fromDevice: row.linkFrom,
      fromPort: row.linkFromPort,
      toDevice: row.linkTo,
      toPort: row.linkToPort,
    };
    if (row.linkCable) link.connectType = row.linkCable;
    return link;
  });

  const removeDevices = formData
    .getAll("removeDevice")
    .map((value) => String(value).trim())
    .filter(Boolean);

  const html = String(formData.get("instructionsHtml") ?? "");
  const minutes = Number(String(formData.get("timerMinutes") ?? "").trim());
  const countDownMs = Number.isFinite(minutes)
    ? Math.round(minutes * 60 * 1000)
    : 0;

  return {
    topology: { devices, links, removeDevices },
    instructions: { html },
    timer: { countDownMs },
  };
}

/**
 * `PATCH …/packet-tracer` — save the template and the build specification.
 *
 * @param {object|null} _prevState
 * @param {FormData} formData
 */
export async function savePacketTracerSetting(_prevState, formData) {
  const assessmentId = String(formData.get("assessmentId") ?? "").trim();
  const versionId = String(formData.get("versionId") ?? "").trim();
  const templateId = String(formData.get("templateId") ?? "").trim();

  if (!assessmentId || !versionId) {
    return { success: false, message: "An assessment version is required." };
  }

  if (!templateId) {
    // Clearing the template is a deliberate act with its own control, not
    // something an empty select does by accident.
    return { success: false, message: "Choose a template before saving." };
  }

  const result = await updatePacketTracerDAL(assessmentId, versionId, {
    templateId,
    spec: buildSpec(formData),
  });

  if (!result.success) {
    return { success: false, message: result.message || "Could not save it." };
  }

  revalidatePath(`/teacher/assessments/${assessmentId}`);
  return { success: true, message: result.message };
}

/**
 * `POST …/packet-tracer/test` — queue one validation run.
 *
 * @param {object|null} _prevState
 * @param {FormData} formData
 */
export async function startPacketTracerTest(_prevState, formData) {
  const assessmentId = String(formData.get("assessmentId") ?? "").trim();
  const versionId = String(formData.get("versionId") ?? "").trim();

  if (!assessmentId || !versionId) {
    return { success: false, message: "An assessment version is required." };
  }

  const result = await startPacketTracerTestDAL(assessmentId, versionId);

  if (!result.success) {
    return { success: false, message: result.message || "Could not start it." };
  }

  revalidatePath(`/teacher/assessments/${assessmentId}`);
  return { success: true, message: result.message };
}

/**
 * Clears the practical part from the version.
 *
 * Clears the template and the specification together, which is the only
 * consistent state: a specification with no template describes a build against
 * nothing. The backend enforces the same pairing.
 *
 * @param {object|null} _prevState
 * @param {FormData} formData
 */
export async function clearPacketTracerSetting(_prevState, formData) {
  const assessmentId = String(formData.get("assessmentId") ?? "").trim();
  const versionId = String(formData.get("versionId") ?? "").trim();

  if (!assessmentId || !versionId) {
    return { success: false, message: "An assessment version is required." };
  }

  const result = await updatePacketTracerDAL(assessmentId, versionId, {
    templateId: null,
  });

  if (!result.success) {
    return { success: false, message: result.message || "Could not clear it." };
  }

  revalidatePath(`/teacher/assessments/${assessmentId}`);
  return { success: true, message: "Practical section cleared." };
}

/**
 * The read the panel polls with while a run is active.
 *
 * A Server Action rather than a route handler because the DAL holds the session:
 * the browser asks for this by name and never sees an access token.
 *
 * @param {string} assessmentId
 * @param {string} versionId
 * @returns {Promise<object>}
 */
export async function refreshPacketTracerState(assessmentId, versionId) {
  return getPacketTracerStateDAL(assessmentId, versionId);
}
