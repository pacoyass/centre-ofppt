"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import {
  clearPacketTracerSetting,
  refreshPacketTracerState,
  savePacketTracerSetting,
  startPacketTracerTest,
} from "@/actions/packet-tracer";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { StatusPill } from "@/components/ui/status-pill";

/**
 * The practical-exam section of an assessment.
 *
 * ## What the teacher does here
 *
 * Picks an approved template, describes the topology Packet Tracer should build,
 * presses **Test**, and reads the verdict. Nothing else: the requirement is that
 * producing a valid `.pka` involves zero manual Packet Tracer steps, so this panel
 * never asks for a filename, a path or a button inside Packet Tracer.
 *
 * ## What the teacher is never shown
 *
 * The artifact's location, its digest, the adapter's log, and the definition hash.
 * The verdict is rendered from `checks`, each of which carries the measurement it
 * was decided on — "the assessment percentage is 0%, but the template baseline is
 * 12.5%" is actionable; "failed" is not, and a path is a leak.
 *
 * ## Why device labels exist in this form
 *
 * Packet Tracer names a device itself when it is placed, and that name depends on
 * what the template already contains. So a link cannot name a device by its real
 * name: it names it by the label typed here, and the generated script resolves the
 * label to whatever Packet Tracer chose. Without a label, a link may still name a
 * device that is already in the template.
 *
 * ## Why the options below are duplicated from the backend
 *
 * The backend owns the authoritative `DEVICE_TYPES` and `CONNECT_TYPES` maps and
 * rejects anything outside them. Repeating the list here is a UI affordance, and
 * drift fails safely: an unknown value is refused by the server with a message
 * rather than silently placing the wrong device.
 */

const DEVICE_TYPE_OPTIONS = [
  { value: "ROUTER", label: "Router" },
  { value: "SWITCH", label: "Switch" },
  { value: "MULTILAYER_SWITCH", label: "Multilayer switch" },
  { value: "WIRELESS_ROUTER", label: "Wireless router" },
  { value: "HUB", label: "Hub" },
  { value: "CLOUD", label: "Cloud" },
  { value: "PC", label: "PC" },
  { value: "LAPTOP", label: "Laptop" },
  { value: "SERVER", label: "Server" },
  { value: "PRINTER", label: "Printer" },
  { value: "IP_PHONE", label: "IP phone" },
  { value: "DSL_MODEM", label: "DSL modem" },
  { value: "CABLE_MODEM", label: "Cable modem" },
  { value: "TV", label: "TV" },
];

const CABLE_OPTIONS = [
  { value: "ETHERNET_STRAIGHT", label: "Ethernet straight-through" },
  { value: "ETHERNET_CROSS", label: "Ethernet crossover" },
  { value: "ETHERNET_ROLL", label: "Rollover console" },
  { value: "FIBER_SINGLEMODE", label: "Fibre, single mode" },
];

/** What each terminal status means, in the teacher's terms. */
const STATUS_LABELS = {
  QUEUED: "Waiting to start",
  RUNNING: "Testing",
  PASSED: "Passed",
  FAILED: "Did not pass",
  ERROR: "Automation failed",
  SUPERSEDED: "Out of date",
};

const STATUS_TONES = {
  QUEUED: "neutral",
  RUNNING: "info",
  PASSED: "success",
  FAILED: "danger",
  ERROR: "warning",
  SUPERSEDED: "warning",
};

/**
 * Why a version cannot be published yet, in a sentence.
 *
 * Every one of these is a real state the backend distinguishes; collapsing them
 * into "not ready" would hide the one thing the teacher has to act on.
 */
const BLOCKED_REASONS = {
  NO_TEST_RUN: "No test has been run for this version yet.",
  TEST_NOT_PASSED: "The last test did not pass.",
  ARTIFACT_MISSING: "The practical exam file is no longer available.",
  TEST_STALE:
    "The exam changed after it was tested, so the test is out of date.",
  ARTIFACT_MISSING_FROM_STORE:
    "The practical exam file is no longer available on the server.",
};

const DEFINITION_ISSUES = {
  NO_TEMPLATE: "Choose a template, then save and test.",
  NO_SPEC: "Describe the topology, then save and test.",
  NO_VERSION: "This assessment has no editable version.",
  SPEC_SHAPE: "The topology description could not be read. Save it again.",
  SPEC_DEVICE_TYPE: "One of the devices is not a type Packet Tracer can place.",
  SPEC_CONNECT_TYPE: "One of the cables is not a type Packet Tracer can use.",
  SPEC_LABEL_DUPLICATE:
    "Two devices share a label. Every label must be different.",
  SPEC_TOO_LONG: "The instructions are too long.",
  SPEC_TIMER: "The timer must be between one minute and eight hours.",
  SPEC_LIMIT: "There are too many devices or links.",
  SPEC_INVALID_VALUE: "One of the fields has a value Packet Tracer cannot use.",
  SPEC_TYPE: "One of the fields has the wrong kind of value.",
  SPEC_TEMPLATE: "The selected template is not usable.",
};

const TEXTAREA_CLASS =
  "w-full rounded-topos-2 border border-input bg-transparent px-2.5 py-2 text-sm font-mono";

const HIDDEN_CLASS =
  "h-8 w-full rounded-topos-2 border border-input bg-transparent px-2 text-sm";

/** Stable keys for the editable rows; the values themselves are uncontrolled. */
const nextKey = (() => {
  let counter = 0;
  return () => {
    counter += 1;
    return `row-${counter}`;
  };
})();

function Feedback({ state }) {
  if (state?.success === false) {
    return (
      <p
        role="alert"
        className="rounded-topos-2 border border-topos-danger/40 bg-topos-danger-soft px-3 py-2 text-sm text-topos-danger"
      >
        {state.message}
      </p>
    );
  }

  if (state?.success === true) {
    return (
      <p
        role="status"
        className="rounded-topos-2 border border-border bg-muted px-3 py-2 text-sm"
      >
        {state.message}
      </p>
    );
  }

  return null;
}

function DeviceRow({ rowKey, device, onRemove }) {
  return (
    <li className="grid gap-2 sm:grid-cols-[10rem_10rem_1fr_5rem_5rem_auto]">
      <select
        name="deviceType"
        aria-label="Device type"
        defaultValue={device?.type ?? "PC"}
        className={HIDDEN_CLASS}
      >
        {DEVICE_TYPE_OPTIONS.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <Input
        name="deviceModel"
        aria-label="Device model"
        placeholder="PC-PT"
        defaultValue={device?.model ?? ""}
        required
      />
      <Input
        name="deviceLabel"
        aria-label="Device label"
        placeholder="CLIENT"
        maxLength={40}
        defaultValue={device?.label ?? ""}
      />
      <Input
        name="deviceX"
        aria-label="Horizontal position"
        type="number"
        placeholder="0"
        defaultValue={device?.x ?? 0}
      />
      <Input
        name="deviceY"
        aria-label="Vertical position"
        type="number"
        placeholder="0"
        defaultValue={device?.y ?? 0}
      />
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={() => onRemove(rowKey)}
        aria-label="Remove this device"
      >
        Remove
      </Button>
    </li>
  );
}

function LinkRow({ rowKey, link, onRemove }) {
  return (
    <li className="grid gap-2 sm:grid-cols-[1fr_1fr_1fr_1fr_11rem_auto]">
      <Input
        name="linkFrom"
        aria-label="Link from device"
        placeholder="CLIENT or Switch0"
        defaultValue={link?.fromDevice ?? ""}
      />
      <Input
        name="linkFromPort"
        aria-label="Link from port"
        placeholder="FastEthernet0"
        defaultValue={link?.fromPort ?? ""}
      />
      <Input
        name="linkTo"
        aria-label="Link to device"
        placeholder="Switch0"
        defaultValue={link?.toDevice ?? ""}
      />
      <Input
        name="linkToPort"
        aria-label="Link to port"
        placeholder="FastEthernet0/1"
        defaultValue={link?.toPort ?? ""}
      />
      <select
        name="linkCable"
        aria-label="Cable type"
        defaultValue={link?.connectType ?? "ETHERNET_STRAIGHT"}
        className={HIDDEN_CLASS}
      >
        {CABLE_OPTIONS.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={() => onRemove(rowKey)}
        aria-label="Remove this link"
      >
        Remove
      </Button>
    </li>
  );
}

/**
 * The verdict, as a list of what was checked.
 *
 * `checks` is rendered whole, in the backend's order, and each row shows the
 * measurement the verdict was based on. A check the component does not recognise
 * is still shown: a shorter list would look complete.
 */
function RunResult({ run }) {
  if (!run) {
    return (
      <p className="text-xs/relaxed text-topos-ink-muted">
        No test has been run for this version.
      </p>
    );
  }

  const failed = run.checks.filter((check) => !check.passed);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <StatusPill tone={STATUS_TONES[run.status] ?? "neutral"} size="sm" dot>
          {STATUS_LABELS[run.status] ?? run.status}
        </StatusPill>
        {run.artifact ? (
          <span className="text-xs text-topos-ink-subtle tabular-nums">
            Exam file ready ·{" "}
            {Math.max(1, Math.round(run.artifact.sizeBytes / 1024))} KB
          </span>
        ) : null}
      </div>

      {run.errorMessage ? (
        <p
          role={run.status === "PASSED" ? "status" : "alert"}
          className={
            run.status === "PASSED"
              ? "text-sm text-topos-ink-muted"
              : "rounded-topos-2 border border-topos-danger/40 bg-topos-danger-soft px-3 py-2 text-sm text-topos-danger"
          }
        >
          {run.errorMessage}
        </p>
      ) : null}

      {run.checks.length > 0 ? (
        <div>
          <h3 className="text-[11px] font-medium tracking-[0.14em] text-topos-ink-subtle uppercase">
            Checks
          </h3>
          <ul className="mt-1.5 space-y-1">
            {run.checks.map((check) => (
              <li key={check.id} className="flex gap-2 text-xs/relaxed">
                <span
                  aria-hidden="true"
                  className={
                    check.passed
                      ? "mt-0.5 text-topos-success"
                      : "mt-0.5 text-topos-danger"
                  }
                >
                  {check.passed ? "✓" : "✕"}
                </span>
                <span
                  className={
                    check.passed ? "text-topos-ink-muted" : "text-topos-ink"
                  }
                >
                  <span className="sr-only">
                    {check.passed ? "Passed: " : "Failed: "}
                  </span>
                  {check.detail}
                </span>
              </li>
            ))}
          </ul>
          {failed.length > 0 ? (
            <p className="mt-2 text-xs text-topos-ink-subtle">
              {failed.length} of {run.checks.length} checks did not pass.
            </p>
          ) : null}
        </div>
      ) : null}

      {run.warnings.length > 0 ? (
        <div>
          <h3 className="text-[11px] font-medium tracking-[0.14em] text-topos-ink-subtle uppercase">
            Notes
          </h3>
          <ul className="mt-1.5 space-y-1 text-xs/relaxed text-topos-ink-muted">
            {run.warnings.map((warning) => (
              <li key={warning.id}>{warning.detail}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

export function PacketTracerPanel({
  assessmentId,
  versionId,
  editable,
  templates,
  initialState,
}) {
  const [state, setState] = useState(initialState);
  const [saveState, saveAction, saving] = useActionState(
    savePacketTracerSetting,
    null,
  );
  const [testState, testAction, testing] = useActionState(
    startPacketTracerTest,
    null,
  );
  const [clearState, clearAction, clearing] = useActionState(
    clearPacketTracerSetting,
    null,
  );

  const [deviceRows, setDeviceRows] = useState(() =>
    (initialState?.spec?.topology?.devices ?? []).map((device) => ({
      key: nextKey(),
      device,
    })),
  );
  const [linkRows, setLinkRows] = useState(() =>
    (initialState?.spec?.topology?.links ?? []).map((link) => ({
      key: nextKey(),
      link,
    })),
  );

  const active =
    state?.latestRun?.status === "QUEUED" ||
    state?.latestRun?.status === "RUNNING";

  // Poll only while a run is in flight. A timer that ran forever would be a
  // request every few seconds for a page that is usually idle.
  const pollRef = useRef(null);
  useEffect(() => {
    if (!active) return undefined;

    let cancelled = false;

    const tick = async () => {
      const next = await refreshPacketTracerState(assessmentId, versionId);
      if (cancelled || next.state !== "ok") return;
      setState(next.packetTracer);
    };

    pollRef.current = setInterval(tick, 4000);
    return () => {
      cancelled = true;
      clearInterval(pollRef.current);
    };
  }, [active, assessmentId, versionId]);

  // A save or a test changes the record the server just re-read; adopt it as soon
  // as the action reports success so the panel is not one poll behind.
  useEffect(() => {
    if (saveState?.success || testState?.success || clearState?.success) {
      refreshPacketTracerState(assessmentId, versionId).then((next) => {
        if (next.state === "ok") setState(next.packetTracer);
      });
    }
  }, [
    saveState?.success,
    testState?.success,
    clearState?.success,
    assessmentId,
    versionId,
  ]);

  const spec = state?.spec ?? {};
  const topology = spec.topology ?? {};
  const blockedMessage = state?.blockedReason
    ? (BLOCKED_REASONS[state.blockedReason] ?? null)
    : null;
  const issueMessage = state?.definitionIssue
    ? (DEFINITION_ISSUES[state.definitionIssue] ?? null)
    : null;

  function addDevice() {
    setDeviceRows((rows) => [...rows, { key: nextKey(), device: null }]);
  }

  function addLink() {
    setLinkRows((rows) => [...rows, { key: nextKey(), link: null }]);
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2
            id="packet-tracer"
            className="font-topos-display text-sm font-semibold text-topos-ink"
          >
            Practical exam
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            {state?.hasTemplate ? (
              <StatusPill
                tone={state.publishable ? "success" : "neutral"}
                size="sm"
                dot
              >
                {state.publishable ? "Ready to publish" : "Test required"}
              </StatusPill>
            ) : (
              <StatusPill tone="neutral" size="sm">
                Not configured
              </StatusPill>
            )}
          </div>
        </div>
        {state?.template ? (
          <p className="mt-1 text-xs text-topos-ink-subtle">
            Template “{state.template.name}” ·{" "}
            {state.template.assessmentItemCount} assessment item
            {state.template.assessmentItemCount === 1 ? "" : "s"} · Packet
            Tracer {state.template.packetTracerVersion}
          </p>
        ) : null}
      </CardHeader>

      <CardContent className="space-y-5">
        {!editable ? (
          <p className="text-xs/relaxed text-topos-ink-muted">
            This assessment is frozen, so the practical section is read-only.
            Its verdict is shown below.
          </p>
        ) : null}

        {blockedMessage ? (
          <p className="rounded-topos-2 border border-topos-warning/40 bg-topos-warning-soft px-3 py-2 text-xs/relaxed text-topos-ink">
            {blockedMessage}
          </p>
        ) : null}

        {issueMessage ? (
          <p className="rounded-topos-2 border border-topos-warning/40 bg-topos-warning-soft px-3 py-2 text-xs/relaxed text-topos-ink">
            {issueMessage}
          </p>
        ) : null}

        <RunResult run={state?.latestRun} />

        {editable ? (
          <>
            <form action={saveAction} className="space-y-4">
              <input type="hidden" name="assessmentId" value={assessmentId} />
              <input type="hidden" name="versionId" value={versionId} />
              <Feedback state={saveState} />

              <div className="grid gap-4 sm:grid-cols-2">
                <Field
                  label="Template"
                  required
                  hint="The activity whose assessment items grade this exam. It is prepared and approved by the project, not uploaded per exam."
                >
                  <select
                    name="templateId"
                    defaultValue={state?.template?.id ?? ""}
                    required
                    className={HIDDEN_CLASS}
                  >
                    <option value="">Choose a template…</option>
                    {templates.map((template) => (
                      <option key={template.id} value={template.id}>
                        {template.name} ({template.assessmentItemCount} items)
                      </option>
                    ))}
                  </select>
                </Field>

                <Field
                  label="Timer (minutes)"
                  hint="0 means no countdown. Otherwise at least 1 minute."
                >
                  <Input
                    name="timerMinutes"
                    type="number"
                    min="0"
                    max="480"
                    step="1"
                    defaultValue={
                      spec.timer?.countDownMs
                        ? String(Math.round(spec.timer.countDownMs / 60000))
                        : "0"
                    }
                  />
                </Field>
              </div>

              <Field
                label="Instructions"
                hint="Shown inside the activity. Leave blank to keep the template's own instructions."
              >
                <textarea
                  name="instructionsHtml"
                  rows={3}
                  maxLength={20000}
                  defaultValue={spec.instructions?.html ?? ""}
                  className={TEXTAREA_CLASS}
                  placeholder="<p>Configure the switch, then connect the client.</p>"
                />
              </Field>

              <fieldset className="space-y-3">
                <legend className="text-sm font-medium text-topos-ink">
                  Devices to add
                </legend>
                <p className="text-xs text-topos-ink-muted">
                  A label is how a link below names a device. Packet Tracer
                  assigns the real name itself, so the label is the only stable
                  way to refer to a device this exam adds.
                </p>
                <ul className="space-y-2">
                  {deviceRows.map((row) => (
                    <DeviceRow
                      key={row.key}
                      rowKey={row.key}
                      device={row.device}
                      onRemove={(key) =>
                        setDeviceRows((rows) =>
                          rows.filter((item) => item.key !== key),
                        )
                      }
                    />
                  ))}
                </ul>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={addDevice}
                >
                  Add a device
                </Button>
              </fieldset>

              <fieldset className="space-y-3">
                <legend className="text-sm font-medium text-topos-ink">
                  Links
                </legend>
                <p className="text-xs text-topos-ink-muted">
                  Name a device by the label above, or by the name it already
                  has in the template.
                </p>
                <ul className="space-y-2">
                  {linkRows.map((row) => (
                    <LinkRow
                      key={row.key}
                      rowKey={row.key}
                      link={row.link}
                      onRemove={(key) =>
                        setLinkRows((rows) =>
                          rows.filter((item) => item.key !== key),
                        )
                      }
                    />
                  ))}
                </ul>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={addLink}
                >
                  Add a link
                </Button>
              </fieldset>

              <Field
                label="Remove template devices"
                hint="One device name per line. This is how an exam omits part of the template's topology."
              >
                <textarea
                  name="removeDevice"
                  rows={2}
                  defaultValue={(topology.removeDevices ?? []).join("\n")}
                  className={TEXTAREA_CLASS}
                  placeholder="Home Gateway0"
                />
              </Field>

              <div className="flex flex-wrap gap-2">
                <Button type="submit" disabled={saving}>
                  {saving ? "Saving…" : "Save practical section"}
                </Button>
              </div>
            </form>

            <form action={testAction} className="space-y-3">
              <input type="hidden" name="assessmentId" value={assessmentId} />
              <input type="hidden" name="versionId" value={versionId} />
              <Feedback state={testState} />
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="submit"
                  disabled={testing || active || !state?.hasTemplate}
                >
                  {testing || active ? "Testing…" : "Test"}
                </Button>
                <span className="text-xs text-topos-ink-subtle">
                  Opens Packet Tracer on the exam server, builds the topology,
                  saves a real activity file and reopens it to check the
                  assessment. No clicks are needed in Packet Tracer.
                </span>
              </div>
            </form>

            {state?.hasTemplate ? (
              <form action={clearAction}>
                <input type="hidden" name="assessmentId" value={assessmentId} />
                <input type="hidden" name="versionId" value={versionId} />
                <Feedback state={clearState} />
                <Button
                  type="submit"
                  variant="ghost"
                  size="sm"
                  disabled={clearing}
                >
                  {clearing ? "Clearing…" : "Remove the practical exam"}
                </Button>
              </form>
            ) : null}
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}
