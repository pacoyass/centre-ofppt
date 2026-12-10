import { describe, expect, it, vi } from "vitest";

/**
 * The Packet Tracer DTO boundary.
 *
 * Two properties, both of them security or honesty properties rather than
 * formatting:
 *
 * 1. **Nothing internal crosses.** The definition hash, the template id, the
 *    storage key, the digest and the job id are dropped. A digest or a path in a
 *    component is a digest or a path in a screenshot, and the UI never needs
 *    either: the backend answers `publishable`, and the picker addresses a
 *    template by the id it was given.
 * 2. **The check list is not trimmed.** A check id this version does not know is
 *    still rendered. A silently shorter list looks complete, which is the one
 *    outcome a validation report must never produce.
 */

vi.mock("server-only", () => ({}));

import {
  mapToPacketTracerRunDTO,
  mapToPacketTracerSpecDTO,
  mapToPacketTracerStateDTO,
  mapToPacketTracerTemplateDTO,
} from "@/data-access/packet-tracer/dto";

const backendState = () => ({
  template: {
    id: "template-1",
    key: "mqtt-basic",
    name: "MQTT Basic",
    description: null,
    packetTracerVersion: "9.0.1.0858",
    assessmentItemCount: 8,
    baselinePercentage: 12.5,
  },
  definitionHash: "a".repeat(64),
  definitionIssue: null,
  spec: {
    schemaVersion: 2,
    topology: {
      devices: [
        {
          type: "PC",
          typeValue: 8,
          model: "PC-PT",
          label: "CLIENT",
          x: 10,
          y: 20,
        },
      ],
      links: [
        {
          fromDevice: "CLIENT",
          fromPort: "FastEthernet0",
          toDevice: "Switch0",
          toPort: "FastEthernet0/1",
          connectType: "ETHERNET_STRAIGHT",
          connectValue: 8100,
        },
      ],
      removeDevices: ["Home Gateway0"],
    },
    instructions: { html: "" },
    timer: { countDownMs: 600000 },
  },
  latestRun: {
    id: "run-1",
    versionId: "version-1",
    templateId: "template-1",
    definitionHash: "a".repeat(64),
    status: "FAILED",
    jobId: "job-1",
    attempts: 1,
    queuedAt: "2026-12-08T04:00:00.000Z",
    startedAt: "2026-12-08T04:00:01.000Z",
    finishedAt: "2026-12-08T04:00:30.000Z",
    report: { adapterError: null, internal: "must not cross" },
    checks: [
      {
        id: "packetTracerLaunched",
        passed: true,
        detail: "Packet Tracer started.",
      },
      {
        id: "assessmentPercentageMatches",
        passed: false,
        detail:
          "Assessment percentage is 0%, but the template baseline is 12.5%.",
      },
      { id: "aCheckFromAFutureVersion", passed: true, detail: "Still shown." },
    ],
    warnings: [{ id: "timerApplied", detail: "Timer applied." }],
    errorCode: "CHECK_ASSESSMENTPERCENTAGEMATCHES",
    errorMessage: "Assessment percentage is 0%.",
    artifact: {
      id: "artifact-1",
      sha256: "b".repeat(64),
      sizeBytes: 174413,
      createdAt: "2026-12-08T04:00:30.000Z",
    },
  },
  publishable: false,
  blockedReason: "TEST_NOT_PASSED",
});

describe("mapToPacketTracerStateDTO", () => {
  it("keeps what the panel renders", () => {
    const state = mapToPacketTracerStateDTO(backendState());

    expect(state.hasTemplate).toBe(true);
    expect(state.template.name).toBe("MQTT Basic");
    expect(state.template.baselinePercentage).toBe(12.5);
    expect(state.publishable).toBe(false);
    expect(state.blockedReason).toBe("TEST_NOT_PASSED");
    expect(state.latestRun.status).toBe("FAILED");
  });

  it("drops every internal identifier and secret", () => {
    const serialized = JSON.stringify(
      mapToPacketTracerStateDTO(backendState()),
    );

    for (const secret of [
      "definitionHash",
      "templateId",
      "storageKey",
      "sha256",
      "jobId",
      "versionId",
      "adapterError",
      "must not cross",
      "a".repeat(64),
      "b".repeat(64),
    ]) {
      expect(serialized).not.toContain(secret);
    }
  });

  it("renders a check id it has never seen, rather than shortening the list", () => {
    const state = mapToPacketTracerStateDTO(backendState());

    expect(state.latestRun.checks).toHaveLength(3);
    expect(state.latestRun.checks[2].id).toBe("aCheckFromAFutureVersion");
    expect(state.latestRun.checks[2].detail).toBe("Still shown.");
  });

  it("carries the measurement behind each check, which is what makes it actionable", () => {
    const state = mapToPacketTracerStateDTO(backendState());
    const percentage = state.latestRun.checks.find(
      (check) => check.id === "assessmentPercentageMatches",
    );

    expect(percentage.passed).toBe(false);
    expect(percentage.detail).toContain("12.5");
  });

  it("exposes only the artifact's size, which is all the panel shows", () => {
    const state = mapToPacketTracerStateDTO(backendState());

    expect(state.latestRun.artifact).toEqual({
      sizeBytes: 174413,
      createdAt: "2026-12-08T04:00:30.000Z",
    });
  });

  it("keeps an unknown run status out of the panel's tone map instead of guessing", () => {
    const raw = backendState();
    raw.latestRun.status = "SOMETHING_NEW";

    expect(mapToPacketTracerStateDTO(raw).latestRun.status).toBe("ERROR");
  });

  it("answers null for a payload it cannot read", () => {
    expect(mapToPacketTracerStateDTO(null)).toBeNull();
    expect(mapToPacketTracerStateDTO("nope")).toBeNull();
  });
});

describe("mapToPacketTracerSpecDTO", () => {
  it("drops the Packet Tracer integers and keeps the names the editor works in", () => {
    const spec = mapToPacketTracerSpecDTO(backendState().spec);

    expect(spec.topology.devices[0]).toEqual({
      type: "PC",
      model: "PC-PT",
      label: "CLIENT",
      x: 10,
      y: 20,
    });
    // The editor posts names; the integers are the adapter's business.
    expect(spec.topology.devices[0].typeValue).toBeUndefined();
    expect(spec.topology.links[0].connectValue).toBeUndefined();
    expect(spec.topology.links[0].connectType).toBe("ETHERNET_STRAIGHT");
  });

  it("normalises a missing label to null, matching the domain", () => {
    const raw = backendState().spec;
    raw.topology.devices[0].label = null;

    expect(mapToPacketTracerSpecDTO(raw).topology.devices[0].label).toBeNull();
  });

  it("drops a non-string removal rather than sending it back to the server", () => {
    const raw = backendState().spec;
    raw.topology.removeDevices = ["Switch0", 42, null];

    expect(mapToPacketTracerSpecDTO(raw).topology.removeDevices).toEqual([
      "Switch0",
    ]);
  });

  it("answers null when there is no specification yet", () => {
    expect(mapToPacketTracerSpecDTO(null)).toBeNull();
  });
});

describe("mapToPacketTracerTemplateDTO", () => {
  it("keeps the digest out of the picker", () => {
    const template = mapToPacketTracerTemplateDTO({
      id: "t1",
      key: "k",
      name: "n",
      sha256: "c".repeat(64),
      storageKey: "aa/bb/cc.pka",
      assessmentItemCount: 8,
      baselinePercentage: 12.5,
    });

    expect(template).toEqual({
      id: "t1",
      key: "k",
      name: "n",
      description: null,
      packetTracerVersion: "",
      assessmentItemCount: 8,
      baselinePercentage: 12.5,
    });
  });

  it("answers null for a row with no id, so a malformed list cannot grow", () => {
    expect(mapToPacketTracerTemplateDTO({ name: "orphan" })).toBeNull();
  });
});

describe("mapToPacketTracerRunDTO", () => {
  it("treats a missing warning list as empty rather than throwing", () => {
    const run = mapToPacketTracerRunDTO({ id: "run-1", status: "PASSED" });

    expect(run.warnings).toEqual([]);
    expect(run.checks).toEqual([]);
    expect(run.artifact).toBeNull();
  });

  it("never reports a non-boolean check as passed", () => {
    const run = mapToPacketTracerRunDTO({
      id: "run-1",
      status: "FAILED",
      // `"true"`, `1` and `undefined` are all "not proven", never "passed".
      checks: [
        { id: "a", passed: "true", detail: "x" },
        { id: "b", passed: 1, detail: "y" },
        { id: "c", passed: undefined, detail: "z" },
      ],
    });

    expect(run.checks.map((check) => check.passed)).toEqual([
      false,
      false,
      false,
    ]);
  });
});
