import { describe, expect, it } from "vitest";

import {
  attentionState,
  selectAttentionIndicators,
  severityFor,
} from "@/lib/superadmin/severity";
import { ATTENTION_INDICATORS, THRESHOLDS } from "@/lib/superadmin/thresholds";

/**
 * The band's judgement, tested away from React: the four states and the
 * thresholds are the whole contract, and a component test can only show that they
 * were rendered, not that they were derived correctly.
 */
describe("severityFor — the threshold boundaries", () => {
  it.each([
    // MFA adoption: < 50 danger, < 80 warning, else success.
    ["mfaAdoption", 0, "danger"],
    ["mfaAdoption", 49, "danger"],
    ["mfaAdoption", 50, "warning"],
    ["mfaAdoption", 79, "warning"],
    ["mfaAdoption", 80, "success"],
    ["mfaAdoption", 100, "success"],
    // Failed logins: > 20 danger, > 0 warning, 0 success.
    ["failedLogins24h", 0, "success"],
    ["failedLogins24h", 1, "warning"],
    ["failedLogins24h", 20, "warning"],
    ["failedLogins24h", 21, "danger"],
    // Locked accounts: any lock is danger.
    ["lockedAccounts", 0, "success"],
    ["lockedAccounts", 1, "danger"],
    // Unverified emails: any is a warning.
    ["unverifiedEmails", 0, "success"],
    ["unverifiedEmails", 1, "warning"],
    // Suspended accounts: any is danger.
    ["suspendedAccounts", 0, "success"],
    ["suspendedAccounts", 1, "danger"],
  ])("scores %s = %d as %s", (indicator, value, expected) => {
    expect(severityFor(indicator, value)).toBe(expected);
  });

  it("reads the boundary numbers from the threshold module", () => {
    // The copy in the band quotes these numbers, so a policy change has to move
    // both together - pinning them here makes a silent edit visible.
    expect(THRESHOLDS.mfaAdoption.dangerBelow).toBe(50);
    expect(THRESHOLDS.mfaAdoption.warningBelow).toBe(80);
    expect(THRESHOLDS.failedLogins24h.dangerAbove).toBe(20);
  });

  it("returns null for anything that was not measured", () => {
    // "unknown" is not "success": a platform nobody measured is not healthy.
    for (const unknown of [
      null,
      undefined,
      NaN,
      Infinity,
      "50",
      {},
      [],
      true,
    ]) {
      expect(severityFor("mfaAdoption", unknown)).toBeNull();
    }
  });

  it("returns null for an unknown indicator", () => {
    expect(severityFor("notAnIndicator", 5)).toBeNull();
  });

  it("treats a negative reading as danger rather than as a small number", () => {
    // A negative percentage can only come from a broken computation; it must not
    // be read as "almost fine".
    expect(severityFor("mfaAdoption", -1)).toBe("danger");
  });
});

describe("selectAttentionIndicators", () => {
  it("lists only what tripped, danger before warning", () => {
    const items = selectAttentionIndicators({
      mfaAdoption: 60, // warning
      lockedAccounts: 2, // danger
      unverifiedEmails: 4, // warning
    });

    expect(items).toEqual([
      { id: "lockedAccounts", severity: "danger" },
      { id: "mfaAdoption", severity: "warning" },
      { id: "unverifiedEmails", severity: "warning" },
    ]);
  });

  it("never returns more than three items", () => {
    const items = selectAttentionIndicators({
      mfaAdoption: 0,
      lockedAccounts: 9,
      unverifiedEmails: 9,
    });

    expect(items).toHaveLength(3);
    // The cap is structural: the attention list itself has three entries.
    expect(ATTENTION_INDICATORS).toHaveLength(3);
  });

  it("omits unmeasured indicators instead of treating them as fine", () => {
    const items = selectAttentionIndicators({ lockedAccounts: 1 });

    expect(items).toEqual([{ id: "lockedAccounts", severity: "danger" }]);
  });

  it("returns nothing when every measured indicator is healthy", () => {
    expect(
      selectAttentionIndicators({
        mfaAdoption: 92,
        lockedAccounts: 0,
        unverifiedEmails: 0,
      }),
    ).toEqual([]);
  });
});

describe("attentionState — four states, never a false all-clear", () => {
  it("reports attention with the items", () => {
    const state = attentionState({
      mfaAdoption: 36,
      lockedAccounts: 1,
      unverifiedEmails: 0,
    });

    expect(state.state).toBe("attention");
    // 36% and one locked account are both `danger`, so the order is the list's
    // own (mfaAdoption is considered first); `selectAttentionIndicators` covers
    // danger-before-warning explicitly.
    expect(state.items.map((item) => item.id)).toEqual([
      "mfaAdoption",
      "lockedAccounts",
    ]);
    expect(state.unmeasured).toBe(0);
  });

  it("reports clear only when every indicator was measured and healthy", () => {
    const state = attentionState({
      mfaAdoption: 90,
      lockedAccounts: 0,
      unverifiedEmails: 0,
    });

    expect(state.state).toBe("clear");
    expect(state.items).toEqual([]);
  });

  it("reports partial when something went unmeasured but nothing tripped", () => {
    // The band must not claim a clean bill of health over an indicator it never
    // read.
    const state = attentionState({ mfaAdoption: 90, unverifiedEmails: 0 });

    expect(state.state).toBe("partial");
    expect(state.unmeasured).toBe(1);
    expect(state.items).toEqual([]);
  });

  it("reports unavailable when nothing could be measured", () => {
    for (const values of [{}, { mfaAdoption: null, lockedAccounts: null }]) {
      const state = attentionState(values);

      expect(state.state).toBe("unavailable");
      expect(state.unmeasured).toBe(3);
    }
  });

  it("still reports attention when only some indicators could be measured", () => {
    // One known problem is worth raising even if the rest is unknown; the band
    // states what it saw and makes no claim about the rest.
    const state = attentionState({ mfaAdoption: 10 });

    expect(state.state).toBe("attention");
    expect(state.items).toEqual([{ id: "mfaAdoption", severity: "danger" }]);
    expect(state.unmeasured).toBe(2);
  });

  it("survives a missing argument", () => {
    expect(attentionState().state).toBe("unavailable");
    expect(attentionState(null).state).toBe("unavailable");
  });
});
