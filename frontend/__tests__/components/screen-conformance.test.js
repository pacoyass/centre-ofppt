import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Phase 4 conformance gate for migrated screens (audit §F).
 *
 * These are source-level assertions: they pin the *shape* of each migration so a
 * later edit cannot quietly reintroduce a hand-rolled table, a glow shadow, or a
 * pixel width cap. Behaviour is covered by the screen's own suite.
 */

const root = process.cwd();
const read = (p) => readFileSync(path.join(root, p), "utf8");
const strip = (s) =>
  s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

/** Every `.jsx` file under `dir`, recursively. */
function collectJsx(dir) {
  const found = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) found.push(...collectJsx(full));
    else if (entry.endsWith(".jsx")) found.push(full);
  }
  return found;
}

/**
 * Turn 304. `EmptyState` renders its `icon` as `<Icon />`, so the prop must be a
 * component. `icon={<KeySquare />}` made React throw "Element type is invalid:
 * ... but got: <KeySquare />" and took the entire `/superadmin/roles` route down
 * on first paint, because `selectedRole` starts null and that is the initial
 * state of the right-hand panel.
 *
 * A source-level rail is the right shape for this: the mistake is a one-line
 * prop change that no behavioural test notices unless it happens to drive the
 * exact branch, and there are dozens of EmptyState call sites.
 */
describe("Turn 304 - EmptyState icon contract", () => {
  it("is never handed a JSX element as its icon", () => {
    expect(collectJsx(path.join(root, "components")).length).toBeGreaterThan(0);

    const offenders = [];

    for (const file of collectJsx(path.join(root, "components"))) {
      const lines = readFileSync(file, "utf8").split("\n");
      lines.forEach((line, index) => {
        if (/icon=\{</.test(line)) {
          offenders.push(
            `${path.relative(root, file)}:${index + 1}  ${line.trim()}`,
          );
        }
      });
    }

    expect(
      offenders,
      `EmptyState takes a component, not an element:\n${offenders.join("\n")}`,
    ).toEqual([]);
  });
});

const SCREEN = "app/superadmin/SuperadminDashboardClient.jsx";

describe("Phase 4 — superadmin overview migration", () => {
  const source = read(SCREEN);
  const code = strip(source);

  it("composes the sanctioned primitives rather than local re-implementations", () => {
    for (const needle of [
      'from "@/components/ui/stat-tile"',
      'from "@/components/ui/status-pill"',
      'from "@/components/ui/table"',
      'from "@/components/ui/empty-state"',
      'from "@/components/ui/page-header"',
      'from "@/components/ui/button"',
    ]) {
      expect(source).toContain(needle);
    }
  });

  it("renders no hand-rolled table markup", () => {
    expect(code).not.toMatch(/<table[\s>]/);
    expect(code).not.toMatch(/<thead[\s>]/);
    expect(code).not.toMatch(/<th[\s>]/);
    expect(code).not.toMatch(/<td[\s>]/);
  });

  it("carries no elevation or glow (§D.5 surfaces; §A.8 #4 crimson glow)", () => {
    expect(code).not.toMatch(/shadow-(sm|md|lg|xl|2xl|inner)\b/);
    expect(code).not.toMatch(/shadow-primary/);
  });

  it("uses the ratified width token instead of a pixel cap", () => {
    expect(code).toContain("max-w-topos-wide");
    expect(code).not.toMatch(/max-w-\[\d+px\]/);
  });

  it("renders the single page h1 through PageHeader", () => {
    expect(code).toContain("<PageHeader");
    // The old screen rendered <h2>Overview</h2> as the top-level heading, which
    // left the route with no h1 at all.
    expect(code).not.toMatch(/<h2[^>]*>\s*Overview/);
  });

  it("keeps the state figures on a single StatGrid band", () => {
    // The overview carries exactly one band: six state figures, one question
    // each. A second band would compete with it for the first glance.
    expect(code.match(/<StatGrid columns=\{6\}>/g)).toHaveLength(1);
    expect(code.match(/<MetricTile/g)).toHaveLength(6);
  });

  it("drives status by tone plus text, never colour alone (§D.8)", () => {
    expect(code).toContain("<StatusPill");
    expect(code).toMatch(/tone=\{pending \? "warning"/);
    expect(code).toContain("dot");
    expect(code).toMatch(/Pending|Active|Suspended/);
  });

  it("uses no manual dark variants and no space-x/y utilities", () => {
    expect(code).not.toMatch(/\bdark:/);
    expect(code).not.toMatch(/\bspace-[xy]-/);
  });

  it("keeps the middot as an escape, not mojibake", () => {
    // The em dash moved into `overview-primitives.jsx` with the date helpers in
    // Turn 307, so only the separators are still rendered from this file.
    expect(source).toContain("\\u00b7");
    expect(source).not.toContain("\u00c3");
    expect(source).not.toContain("\u00e2\u20ac");
  });
});

const USERS_SCREEN = "app/superadmin/users/UsersTableClient.jsx";

describe("Phase 4 — superadmin users migration", () => {
  const source = read(USERS_SCREEN);
  const code = strip(source);

  it("composes the sanctioned primitives rather than local re-implementations", () => {
    for (const needle of [
      'from "@/components/ui/button"',
      'from "@/components/ui/input"',
      'from "@/components/ui/page-header"',
      'from "@/components/ui/status-pill"',
      'from "@/components/ui/table"',
    ]) {
      expect(source).toContain(needle);
    }
  });

  it("renders no hand-rolled table markup", () => {
    expect(code).not.toMatch(/<table[\s>]/);
    expect(code).not.toMatch(/<thead[\s>]/);
    expect(code).not.toMatch(/<tbody[\s>]/);
    expect(code).not.toMatch(/<th[\s>]/);
    expect(code).not.toMatch(/<td[\s>]/);
  });

  it("carries no elevation (§D.5 surfaces)", () => {
    expect(code).not.toMatch(/shadow-(sm|md|lg|xl|2xl|inner)\b/);
  });

  it("leaves no motion wrapper behind", () => {
    expect(source).not.toContain("framer-motion");
    expect(code).not.toMatch(/<motion\./);
  });

  it("uses the ratified width token instead of a pixel cap", () => {
    expect(code).toContain("max-w-topos-wide");
    expect(code).not.toMatch(/max-w-\[\d+px\]/);
  });

  it("renders the single page h1 through PageHeader", () => {
    expect(code).toContain("<PageHeader");
    // The old screen rendered <h2>Users</h2>, leaving the route with no h1.
    expect(code).not.toMatch(/<h1[\s>]/);
    expect(code).not.toMatch(/<h2[\s>]/);
  });

  it("keeps all seven columns on the Table primitive, with the empty row", () => {
    // [\s>] keeps <TableHeader> from being counted as a <TableHead>.
    // Seven since the email-verification column joined the row: 2FA says
    // whether an account holds a second factor, Verified says whether its
    // address was ever confirmed, and they are different questions.
    expect(code.match(/<TableHead[\s>]/g)).toHaveLength(7);
    expect(code).toContain("<TableEmpty");
    expect(code).toContain("colSpan={7}");
    // <TableHead> sets scope="col" itself; the screen must not override it.
    expect(code).not.toMatch(/\bscope=/);
  });

  it("drives status by tone plus text, never colour alone (§D.8)", () => {
    expect(code).toContain("<StatusPill");
    expect(code).toMatch(/tone=\{isActive \? "success" : "danger"\}/);
    expect(code).toMatch(/Active|Suspended/);
  });

  it("keeps the auto-submitting role control and both mutation contracts", () => {
    expect(code).toContain('name="roleId"');
    expect(code).toContain('name="userId"');
    expect(code).toContain('name="isActive"');
    expect(code).toContain("requestSubmit()");
  });

  it("uses no hardcoded hex colours", () => {
    // The previous markup hardcoded bg-[#111] on the role options, which was
    // wrong in light mode.
    expect(code).not.toMatch(/\[#/);
  });

  it("sizes square elements with size-*, not paired w-/h-", () => {
    expect(code).toMatch(/\bsize-\d/);
    expect(code).not.toMatch(/\bw-\d+(\.\d+)?\s+h-\d/);
    expect(code).not.toMatch(/\bh-\d+(\.\d+)?\s+w-\d/);
  });

  it("uses no manual dark variants and no space-x/y utilities", () => {
    expect(code).not.toMatch(/\bdark:/);
    expect(code).not.toMatch(/\bspace-[xy]-/);
  });

  it("keeps the em dash as an escape, not mojibake", () => {
    expect(source).toContain("\\u2014");
    expect(source).not.toContain("\u00c3");
    expect(source).not.toContain("\u00e2\u20ac");
  });
});

/**
 * Turn 303 — the three remaining hand-rolled superadmin tables.
 *
 * Each was a `<table>` with `<th>`/`<td>` markup, `rounded-xl` panels, motion
 * wrappers and pixel width caps. These assertions pin the primitives, the
 * column count, the page header contract and the absence of the old patterns.
 */
const TURN_303_SCREENS = [
  {
    name: "invitations",
    file: "app/superadmin/invitations/InvitationsManagerClient.jsx",
    eyebrow: "Identity & Access",
    title: "Invitations",
    description: "Track and manage account invitations.",
    columns: 5,
  },
  {
    name: "audit logs",
    file: "app/superadmin/audit-logs/AuditLogsClient.jsx",
    eyebrow: "Governance",
    title: "Audit Logs",
    description: "Review administrative actions and security-relevant events.",
    columns: 5,
  },
  {
    name: "security blacklist",
    file: "app/superadmin/blacklist/BlacklistClient.jsx",
    eyebrow: "Governance",
    title: "Security Blacklist",
    description: "Review and manage blocked identities or security entries.",
    columns: 6,
  },
];

describe.each(TURN_303_SCREENS)("Turn 303 — superadmin $name migration", ({
  file,
  eyebrow,
  title,
  description,
  columns,
}) => {
  const source = read(file);
  const code = strip(source);

  it("composes the shared primitives", () => {
    for (const needle of [
      'from "@/components/ui/button"',
      'from "@/components/ui/page-header"',
      'from "@/components/ui/status-pill"',
      'from "@/components/ui/table"',
    ]) {
      expect(source).toContain(needle);
    }
  });

  it("renders no hand-rolled table markup", () => {
    expect(code).not.toMatch(/<table[\s>]/);
    expect(code).not.toMatch(/<thead[\s>]/);
    expect(code).not.toMatch(/<tbody[\s>]/);
    expect(code).not.toMatch(/<th[\s>]/);
    expect(code).not.toMatch(/<td[\s>]/);
  });

  it("carries no elevation or glow (§D.5 surfaces)", () => {
    expect(code).not.toMatch(/shadow-(sm|md|lg|xl|2xl|inner)\b/);
  });

  it("leaves no motion wrapper behind", () => {
    expect(source).not.toContain("framer-motion");
    expect(code).not.toMatch(/<motion\./);
    expect(code).not.toContain("AnimatePresence");
  });

  it("uses the ratified width token instead of a pixel cap", () => {
    expect(code).toContain("max-w-topos-wide");
    expect(code).not.toMatch(/max-w-\[\d+px\]/);
  });

  it("renders the single page h1 through PageHeader", () => {
    expect(code).toContain("<PageHeader");
    expect(code).not.toMatch(/<h1[\s>]/);
    expect(code).not.toMatch(/<h2[\s>]/);
  });

  it("keeps the ratified header contract", () => {
    expect(code).toContain(`eyebrow="${eyebrow}"`);
    expect(code).toContain(`title="${title}"`);
    expect(code).toContain(`description="${description}"`);
  });

  it("keeps every column on the Table primitive, with the empty row", () => {
    // [\s>] keeps <TableHeader> from being counted as a <TableHead>.
    expect(code.match(/<TableHead[\s>]/g)).toHaveLength(columns);
    expect(code).toContain("<TableEmpty");
    expect(code).toContain(`colSpan={${columns}}`);
    // <TableHead> sets scope="col" itself; the screen must not override it.
    expect(code).not.toMatch(/\bscope=/);
  });

  it("uses no hardcoded hex colours", () => {
    // The previous markup hardcoded bg-[#111] on <option> elements, which was
    // wrong in light mode.
    expect(code).not.toMatch(/\[#/);
  });

  it("sizes square elements with size-*, not paired w-/h-", () => {
    expect(code).toMatch(/\bsize-\d/);
    expect(code).not.toMatch(/\bw-\d+(\.\d+)?\s+h-\d/);
    expect(code).not.toMatch(/\bh-\d+(\.\d+)?\s+w-\d/);
  });

  it("uses no manual dark variants and no space-x/y utilities", () => {
    expect(code).not.toMatch(/\bdark:/);
    expect(code).not.toMatch(/\bspace-[xy]-/);
  });

  it("keeps the em dash as an escape, not mojibake", () => {
    expect(source).toContain("\\u2014");
    expect(source).not.toContain("\u00c3");
    expect(source).not.toContain("\u00e2\u20ac");
  });
});

describe("Turn 303 — destructive superadmin actions are confirmed", () => {
  it("confirms a revocation before it is sent", () => {
    const code = strip(
      read("app/superadmin/invitations/InvitationsManagerClient.jsx"),
    );
    expect(code).toContain('from "@/components/ui/dialog"');
    expect(code).toMatch(/<DialogTitle>/);
    expect(code).toContain('name="invitationId"');
  });

  it("confirms a blacklist removal before it is sent", () => {
    const code = strip(read("app/superadmin/blacklist/BlacklistClient.jsx"));
    expect(code).toContain('from "@/components/ui/dialog"');
    expect(code).toMatch(/<DialogTitle>/);
    expect(code).toContain('name="value"');
  });

  it("confirms a role deletion before it is sent", () => {
    const code = strip(read("app/superadmin/roles/RolesManagerClient.jsx"));
    expect(code).toContain('from "@/components/ui/dialog"');
    expect(code).toMatch(/<DialogTitle>/);
    expect(code).toContain('name="roleId"');
  });
});

describe("Turn 303 — dashboard mandate", () => {
  const source = read(SCREEN);
  const code = strip(source);

  it("uses the ratified title and description", () => {
    // Turn 307 split the combined overview: the academic copy moved to the
    // academic page, and this one now describes platform administration only.
    expect(code).toContain('title="Platform Overview"');
    expect(code).toContain(
      'description="Platform administration and governance: accounts and role assignments, administrative activity, access controls and security posture."',
    );
    expect(code).toContain('eyebrow="Overview"');
  });

  it("adds the operations, growth and security panels", () => {
    for (const panel of [
      "Recent administrative operations",
      "Platform growth",
      "Security posture",
    ]) {
      expect(code).toContain(`title="${panel}"`);
    }
  });

  it("renders no role-distribution panel", () => {
    // Removed by decision: the panel was carried over from the previous layout
    // and was not in the approved wireframe. The role counts stay in the data,
    // because the "Teaching accounts" tile derives its figure from them.
    expect(code).not.toContain('title="Role distribution"');
    expect(code).not.toMatch(/<DistributionBar/);
    expect(code).toMatch(/metrics\??\.roleDistribution/);
  });

  it("links the activity preview to the audit log", () => {
    expect(code).toContain('href="/superadmin/audit-logs"');
  });

  it("states no invented risk score", () => {
    // The dashboard may report MFA adoption; it must not grade the platform.
    expect(code).not.toMatch(/risk|score|health index/i);
  });
});

describe("Turn 303 — page headers use the ratified copy", () => {
  it("describes the users screen without leading with a count", () => {
    const code = strip(read(USERS_SCREEN));
    expect(code).toContain('eyebrow="Identity & Access"');
    expect(code).toContain('title="Users"');
    expect(code).toContain(
      'description="Manage platform accounts, access and account status."',
    );
  });
});

const ACADEMIC_SCREEN = "app/superadmin/academic/AcademicOverviewClient.jsx";
const PRIMITIVES = "components/superadmin/overview-primitives.jsx";

describe("Turn 307 — Platform Overview reports platform facts only", () => {
  const code = strip(read(SCREEN));

  it("orders platform state before administrative activity", () => {
    const state = code.indexOf('title="Platform state"');
    const activity = code.indexOf('title="Platform activity"');

    expect(state, "The state section must exist").toBeGreaterThan(-1);
    expect(activity).toBeGreaterThan(state);
  });

  it("carries no academic aggregate at all", () => {
    // The endpoint, the availability envelope and every academic label belong
    // to `/superadmin/academic` now. Duplicating any of them here would give one
    // figure two sources of truth.
    expect(code).not.toMatch(/academicOverview/i);
    expect(code).not.toMatch(/academic-overview/);
    expect(code).not.toMatch(/Academic aggregates unavailable/);
    expect(code).not.toMatch(/No academic activity yet/);
    expect(code).not.toMatch(/Aggregate and read-only/);
    expect(code).not.toMatch(/attempts\./);
    expect(code).not.toMatch(/learning\./);
  });

  it("keeps the platform facts the page is responsible for", () => {
    // The figures the overview renders. `newUsersThisWeek` and `totalRoles` are
    // deliberately absent: the first moved into the growth panel's summary (which
    // sums the bars), and the second was a near-constant that informed no daily
    // decision.
    for (const needle of [
      /metrics\?\.totalUsers/,
      /metrics\?\.activeUsers/,
      /metrics\?\.suspendedUsers/,
      /metrics\?\.pendingInvitations/,
      /metrics\?\.mfaEnabled/,
      /metrics\?\.mfaAdoptionRate/,
      /metrics\?\.roleDistribution/,
      /security\?\.blacklistCount/,
      // The 30-day window travels as its own prop, not as a counter.
      /\bgrowth\b/,
    ]) {
      expect(code).toMatch(needle);
    }
  });

  it("counts teaching accounts from accounts, not from the aggregate", () => {
    // A TEACHER role assignment among platform accounts is an identity fact.
    // Counting it from the account list keeps the academic aggregate off this
    // page entirely.
    expect(code).toMatch(
      /roleDistribution\.find\(\(entry\) => entry\.role === "TEACHER"\)/,
    );
    expect(code).toContain('label="Teaching accounts"');
  });

  it("hands no metric tile a literal zero", () => {
    expect(code).not.toContain("value={0}");
  });
});

describe("Turn 307 — Academic Overview owns the aggregate", () => {
  const code = strip(read(ACADEMIC_SCREEN));

  it("reads the dedicated endpoint's availability envelope", () => {
    expect(code).toMatch(/academicOverview\?\.available === true/);
    expect(code).toMatch(/academicOverview\?\.data/);
  });

  it("reports an unavailable aggregate as unavailable, never as zeros", () => {
    // "Nothing exists" and "we could not ask" are different statements, so a
    // retrieval failure gets its own surface instead of the metric band.
    expect(code).toMatch(/<UnavailableNote/);
    expect(code).toMatch(/Academic aggregates unavailable/);
    // No metric tile may be handed a literal 0: only a real response may.
    expect(code).not.toContain("value={0}");
  });

  it("passes null, not zero, for each unavailable academic metric", () => {
    // `StatTile` renders a null as an em dash plus a screen-reader-only "Not
    // available"; a 0 would be read as a genuine count.
    expect(code).toMatch(
      /const students = academic\?\.people\?\.students \?\? null/,
    );
    expect(code).toMatch(/value=\{classes\.total \?\? null\}/);
    expect(code).toMatch(/value=\{attempts\.total \?\? null\}/);
    expect(code).toMatch(/value=\{enrollments\.total \?\? null\}/);
  });

  it("keeps the empty state additive, gated on a real response", () => {
    expect(code).toContain("No academic activity yet");
    expect(code).toMatch(/values\.every\(\(v\) => v === 0\)/);

    // Turn 308: the notice must follow the metric band, never stand in for it.
    // A source-order check is the right shape here because the regression is a
    // structural one - the band disappearing behind a branch.
    const band = code.indexOf("<StatGrid");
    const notice = code.indexOf("<EmptyState");
    expect(band).toBeGreaterThan(-1);
    expect(notice).toBeGreaterThan(band);

    // And the availability branch must still hand the retrieved response
    // straight to the band, with no all-zero test in between.
    expect(code).not.toMatch(/\} : isEmpty \? \(/);
  });

  it("renders every preserved metric from the snapshot", () => {
    for (const needle of [
      /const teachers = academic\?\.people\?\.teachers \?\? null/,
      /classes\.active \?\? null/,
      /classes\.archived \?\? null/,
      /enrollments\.classesWithoutStudents \?\? null/,
      /enrollments\.active \?\? null/,
      /learning\.exercises \?\? null/,
      /learning\.exams \?\? null/,
      /learning\.published \?\? null/,
      /attempts\.inProgress \?\? null/,
      /attempts\.submitted \?\? null/,
      /attempts\.graded \?\? null/,
      /attempts\.expired \?\? null/,
      /attempts\.submittedLast7Days \?\? null/,
    ]) {
      expect(code).toMatch(needle);
    }
  });

  it("states the aggregate boundary", () => {
    expect(code).toMatch(/Aggregate and read-only/);
    expect(code).toMatch(/TEACHER/);
    // The superseded Turn 305 claim was that no platform-wide educational
    // totals could exist at all; the aggregate endpoint makes that false.
    expect(code).not.toMatch(/no platform-wide educational\s+totals exist/);
  });
});

describe("Turn 307 — shared overview primitives", () => {
  const source = read(PRIMITIVES);
  const code = strip(source);

  it("keeps the em dash as an escape, not mojibake", () => {
    expect(source).toContain("\\u2014");
    expect(source).not.toContain("\u00c3");
    expect(source).not.toContain("\u00e2\u20ac");
  });

  it("carries no elevation or glow (§D.5 surfaces)", () => {
    expect(code).not.toMatch(/shadow-(sm|md|lg|xl|2xl|inner)\b/);
  });
});
