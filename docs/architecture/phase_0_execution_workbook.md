# Phase 0 — Execution Workbook

**Status: BLANK — NO TEST HAS BEEN EXECUTED.**
This workbook exists to be filled in *during* Phase 0 execution. Every field below is
currently empty or `NOT STARTED` by design. Nothing here is a result.

**Companion documents.**

| Document | Role |
|---|---|
| `packet_tracer_exam_integration_architecture.md` | authoritative for scope, classification, dependencies, platform coverage, exit criteria |
| `phase_0_packet_tracer_test_plan.md` | authoritative for each test's procedure, evidence requirement, pass/fail/blocked criteria, risk and cleanup |
| **this workbook** | the *recording* surface: where results, evidence references and sign-offs are written |

**This workbook does not restate procedures.** If a procedure is needed, read it in the
plan. Do not duplicate it here, and do not treat a filled cell here as proof that a
procedure was followed — the evidence reference is the proof.

---

## 1. Current blocking state — read this first

**D5 is OPEN — but the absence of a teacher-supplied `.pka` no longer blocks Phase 0.**
Confirmed with the owner on 2026-12-07: *no genuine teacher-authored `.pka` activity is
currently available* — and, after the D5 correction, **that is no longer a prerequisite.**
The **Phase 0 test artifact may be a controlled synthetic `.pka` built by the project team
in Packet Tracer**. What is still missing is the artifact itself: **it has not been created
yet.**

Consequences, from the plan and the architecture:

| Effect | Detail |
|---|---|
| **T3 and T4 are BLOCKED — because the artifact does not exist yet** | Both are `HARD BLOCKER`. Neither can run until a genuine `.pka` test artifact exists. **Creating it is work the project team can do** — not an owner decision. |
| **No Go/No-Go is reachable yet** | The Phase 0 exit gate cannot be satisfied while the hard-blocker path is unevaluated. |
| **T10, T11, T19, T22 cannot be meaningfully evaluated yet** | Each needs a D5-supplied artifact. **None of these is blocking**; their absence falls through to A6 (manual grading), optional-hardening loss, or a one-version evaluation. |
| **T6, T7, T8 are *not* blocked by D5** | They need *an* activity to save, locate and collect — not a teacher-authored one. Their `Blocked:` conditions reference T5/T6/T7. |

**Unblocking step:** create the synthetic `.pka` in Packet Tracer (see §3), then T3/T4 can
run. **Teacher production content** — real questions, time limits, assessment
configuration, and the corresponding `.pka` for actual exams — is a **later** validation
dependency, not a Phase 0 gate.

---

## 2. Decision closure tracker

Fill the **Resolution** and **Date** columns only when the owner decides. Do not record a
decision in this workbook that was not actually given.

| Ref | Decision | Level | Status | Resolution | Date |
|---|---|---|---|---|---|
| **D3** | Elevation boundary — may the Ubuntu install use `sudo`, and in what environment? | plan | OPEN | | |
| **D4** | macOS verification step — running `codesign`/`spctl`/`stapler` on a macOS host; is a host available? | plan | OPEN | | |
| **D5** | Test `.pka` artifact set — Phase 0 synthetic artifact (project-team), plus teacher production content as a later dependency (see §3) | plan | **OPEN — artifact not yet created** | | |
| **D6** | Is CLI capture (T12) in scope at all? | plan | OPEN | | |
| **D7** | Grace-period budget if T21 shows a full re-send exceeds 5 minutes | plan | OPEN — **answered by T21** | | |
| **PLAN-1** | The `UNDETECTABLE` policy for T18 (accept last saved / record unknown / refuse) | plan | OPEN — **informed by T18 Observation C** | | |
| **D8** | Correct the architecture's §8.1 file-identity wording | architecture register | **PENDING APPROVAL — not applied** | | |
| **D9** | T3 coverage via native T4, Option A | architecture register | **APPROVED — Option A** | n/a | 2026-12-07 |

**D7 and PLAN-1 are structurally closable only *after* their test runs.** Agreeing the
*option set* in advance is fine; choosing an option before the measurement is not.

---

## 3. D5 — artifact intake checklist

Complete one row per artifact. **The original is never the working copy.**

### 3.1 Genuine `.pka` test artifact

**A controlled synthetic artifact built by the project team in Packet Tracer is
acceptable** — a teacher-supplied file is **not** required. What *is* required is that
**Packet Tracer created and saved it**: a fabricated, renamed or hand-crafted file is not
a Packet Tracer artifact and does not satisfy T3.

| Field | Value |
|---|---|
| Origin — teacher-authored / project-team synthetic | |
| File name | |
| Full path (as created) | |
| Author or creator (name / role) | |
| Contents — what topology and tasks it exercises | |
| Date created or last modified | |
| SHA-256 of the **original** | |
| Where the pristine original is preserved | |
| Who confirmed **Packet Tracer created and saved it** | |
| **Validation boundary** — what this artifact does *not* prove | |
| Date recorded | |

### 3.2 Disposable copies — one per platform

Record the copy actually used for each platform's native T4. **D9 requires this.**

| Platform | Copy file name | Full path | SHA-256 | Verified identical to original? | Date |
|---|---|---|---|---|---|
| Windows | | | | | |
| macOS | | | | | |
| Ubuntu | | | | | |

**Rule:** if any platform runs T4 against a file that is **not** a copy of the genuine
`.pka` test artifact — or against a file **Packet Tracer did not create and save** —
**stop and record the discrepancy here**: it does not satisfy T3.

| Discrepancy log | Detail |
|---|---|
| Platform | |
| What was used instead | |
| Why | |
| Owner informed (date) | |

### 3.3 Known-score activity (for T10 / T11)

| Field | Value |
|---|---|
| File name | |
| Expected score (deliberately set) | |
| How the expectation was established | |
| Number of assessable items | |
| SHA-256 | |
| Date recorded | |

### 3.4 Second Packet Tracer version (for T22)

| Field | Value |
|---|---|
| Version + build | |
| Legal source / licence | |
| Installer file name and SHA-256 | |
| Platform(s) available on | |
| Date recorded | |

**If any artifact above cannot be obtained, say so explicitly here — do not substitute.**

| Artifact | Available? | If not, why | Impact |
|---|---|---|---|
| Genuine activity | | | |
| Disposable copies (×3) | | | |
| Known-score activity | | | |
| Second version | | | |

---

## 4. Environment record — T1 and T2

### 4.1 T1 — version tuple

| Field | Windows | macOS | Ubuntu |
|---|---|---|---|
| NetAcad URL + account context (recorded once) | | | |
| Installer file name | `CiscoPacketTracer_901_win_64bit.exe` | `CiscoPacketTracer_901_macOS_64bit.dmg` | `CiscoPacketTracer_901_Ubuntu_64bit.deb` |
| Installer SHA-256 (already recorded) | `615E60BA…4EFDEB` | `AB2438F0…3D23784` | `3683DD87…59479B` |
| **Build the installed application reports** | *NOT STARTED — needs installation* | *NOT STARTED* | *NOT STARTED* |
| Date recorded | | | |

**Note:** the Windows build `9.0.1.858` is the **installer-declared** build. It must
**not** be presented as a universal Packet Tracer 9.0.1 build, and it must not be copied
into the macOS or Ubuntu rows.

### 4.2 T2 — OS environments

| Field | Windows | macOS | Ubuntu |
|---|---|---|---|
| Exact OS build (`winver` / `sw_vers` / `lsb_release -a`) | | | |
| Architecture (`uname -m` — must be `amd64`/`x86-64`) | | | |
| Free RAM (≥4 GB) | | | |
| Free disk (≥1.4 GB) | | | |
| Virtualised or bare metal | | | |
| Meets the documented baseline? | | | |
| Operator + date | | | |

**An Apple-Silicon host is not a claimed configuration** — record it as a discrepancy,
not as a pass.

---

## 5. Test result register — T1 to T22

Fill one row per test **per platform**. Leave a row blank until the test actually runs.

**Allowed outcomes:** `PASS` · `FAIL` · `BLOCKED` · `UNDETECTABLE` · `NOT APPLICABLE`.
`UNDETECTABLE` is a **recorded result**, not an unmet criterion. A documented *absence*
of a capability is also a recorded result.

**Class** is copied from the plan — it is not re-assessed here.

| Test | Class | Platform | Status | Outcome (verbatim) | Evidence ref | Operator | Date | Cleanup done | Notes |
|---|---|---|---|---|---|---|---|---|---|
| T1 Fix the PT version | PREREQUISITE | | | | | | | | |
| T2 Fix the OS environments | PREREQUISITE | | | | | | | | |
| T3 Open a real `.pka` | HARD BLOCKER | | **BLOCKED (artifact not created)** | | | | | | satisfied via T4; synthetic artifact acceptable |
| T4 Launch … | HARD BLOCKER | | **BLOCKED (artifact not created)** | | | | | | carries T3; disposable copy of the genuine artifact |
| T5 How the student saves | DESIGN INPUT | | | | | | | | |
| T6 Locate the saved file | HARD BLOCKER | | | | | | | | |
| T7 Collect without corruption | HARD BLOCKER | | | | | | | | |
| T8 Reopen the collected file | HARD BLOCKER | | | | | | | | |
| T9 Inspect by safe documented methods | DESIGN INPUT | | | | | | | | |
| T10 Score extraction | DESIGN INPUT | | | | | | | | non-blocking (R3, A6) |
| T11 Item-level extraction | DESIGN INPUT | | | | | | | | non-blocking (R3) |
| T12 CLI history availability | POLICY DECISION | | | | | | | | scope is D6 |
| T13 Process monitoring | DESIGN INPUT | | | | | | | | |
| T14 Exit and restart behaviour | DESIGN INPUT | | | | | | | | |
| T15 Repeat collection on all three OSes | HARD BLOCKER — PER PLATFORM | — | **NOT EXECUTED** | — | see §7 rollup | — | — | — | **computed, not run** |
| T16 Save behaviour: overwrite or new file | DESIGN INPUT | | | | | | | | |
| T17 Concurrent file access | DESIGN INPUT | | | | | | | | fallback = request to close PT |
| T18 Unsaved work at the deadline | POLICY DECISION | | | | | | | | three observations — see §6 |
| T19 File identity | DESIGN INPUT | | | | | | | | internal identity only |
| T20 Activity reset / reopen | DESIGN INPUT | | | | | | | | |
| T21 Transfer interruption | POLICY DECISION | | | | | | | | informs D7 |
| T22 Version compatibility | POLICY DECISION | | | | | | | | depends on T3, **not** T10 |

**Platform rows:** run the macOS and Ubuntu sets natively. **Never copy a Windows result
into a macOS or Ubuntu row.**

---

## 6. T18 — the three observations

Recorded separately. **Do not collapse them.** An unchanged hash says nothing about
in-memory work.

| Observation | Platform | Outcome | Evidence ref | Date | Notes |
|---|---|---|---|---|---|
| **A — in-memory state** (visible inside PT, unsaved indicator shown) | | `OBSERVED` / `NOT OBSERVED` | | | does **not** establish disk state |
| **B — on-disk state** (hash or mtime before Save) | | `UNCHANGED` / `CHANGED` | | | repeat after autosave if it exists |
| **B (after autosave, if any)** | | `UNCHANGED` / `CHANGED` | | | |
| **C — Agent observability** (documented, non-invasive mechanism only) | | `DETECTABLE — <mechanism>` / `UNDETECTABLE` | | | **no process-memory inspection, keystroke capture or invasive monitoring** |

**Mechanism recorded for Observation C, if any:**

| Field | Value |
|---|---|
| Mechanism | |
| Where it is documented | |
| Demonstration evidence ref | |
| If none exists — state it plainly: | |

**Policy consequence — the plan deliberately does not choose.** If C is `UNDETECTABLE`,
the owner must pick one and record it here:

| Option | Chosen? | Date |
|---|---|---|
| Accept the last saved artefact | | |
| Record *"work state unknown"* without asserting anything | | |
| Refuse the submission | | |

---

## 7. T15 — rollup record (not a test run)

**T15 is not executed.** It is satisfied when every required cell of the architecture's
§13 matrix carries a **native, evidence-backed** result. Recording is bookkeeping over
evidence already produced.

Record the Section 13 matrix here as it is filled:

| Capability | Windows | macOS | Ubuntu | Evidence ref per cell |
|---|---|---|---|---|
| PT installation discovery | UNKNOWN | UNKNOWN | UNKNOWN | |
| Launch PT with a specific `.pka` | UNKNOWN | UNKNOWN | UNKNOWN | |
| Process monitoring (exists/exit) | UNKNOWN | UNKNOWN | UNKNOWN | |
| Detect abnormal exit vs normal close | UNKNOWN | UNKNOWN | UNKNOWN | |
| Locate student's saved `.pka` | UNKNOWN | UNKNOWN | UNKNOWN | |
| Collect file without corruption | UNKNOWN | UNKNOWN | UNKNOWN | |
| Reopen collected file | UNKNOWN | UNKNOWN | UNKNOWN | |
| Install without Administrator | UNKNOWN | UNKNOWN | UNKNOWN | |
| Signed distribution | UNKNOWN | UNKNOWN | UNKNOWN | |
| Signed self-update | UNKNOWN | UNKNOWN | UNKNOWN | |
| Secure credential storage | UNKNOWN | UNKNOWN | UNKNOWN | |

**A cell stays `UNKNOWN` until its own platform's evidence exists.** A Windows value must
never be written into a macOS or Ubuntu cell.

| T15 satisfied? | Detail |
|---|---|
| Windows column complete and evidence-backed | |
| macOS column complete and evidence-backed | |
| Ubuntu column complete and evidence-backed | |
| **Date T15 recorded** | |

---

## 8. Evidence index and naming

Every result row above must point at retained evidence. Suggested reference format:

```
P0-<platform>-<test>-<seq>
e.g.  P0-W-T4-001 , P0-M-T7-003 , P0-U-T13-002
```

| Ref | Platform | Test | What it is | Path / location | Retained until | SHA-256 (if a file) |
|---|---|---|---|---|---|---|
| | | | | | | |

**Retention:** keep every evidence item until the Go/No-Go is signed. Evidence is what
makes a `PASS` legitimate — *no test is marked passed without execution evidence*.

---

## 9. STOP conditions

Record immediately here if any occurs, and **stop** — do not continue past it.

| Stop condition | Source | Occurred? | Detail |
|---|---|---|---|
| A T4 run uses a non-genuine file | D9 / plan §2 | | does **not** satisfy T3 — record the discrepancy |
| The only original `.pka` was about to be opened or modified | plan §7 | | never open or modify the only original copy |
| Windows installer Authenticode is **not** `Valid` on re-check | plan §5 | | do not run the installer |
| T7 or T8 fails — collection is not integrity-safe | R2 | | collection is the blocking path |
| A macOS step requires mounting beyond the approved scope | plan §5 | | needs separate approval |
| The Ubuntu install demands elevation beyond D3 | plan §5 | | needs separate approval |
| A silent migration changes topology, configuration or a score | T22 | | grading-integrity concern |
| Extraction disagrees with Packet Tracer's displayed result | T10 | | **do not use it** |
| A hard blocker fails | architecture exit gate | | a **design reduction** (e.g. manual-open) requires **separate approval** — it does not follow automatically |

---

## 10. Go / No-Go sheet

Complete only when the register in §5 and the rollup in §7 are filled.

| Question | Answer |
|---|---|
| Can T3/T4 be satisfied natively on Windows? | |
| … on macOS? | |
| … on Ubuntu? | |
| Can the collected artefact be reopened (T8)? | |
| Is extraction proven? (a *No* is acceptable — A6 fallback) | |
| Which platforms can be declared supported? | |
| Which capabilities remain `UNKNOWN`? | |
| Recommended: GO / NO-GO | |
| Decided by / date | |

```
PHASE 0 EXIT GATE — not yet evaluated
```

---

## Final status

> **STALE — superseded 2026-12-08.** This block said "blank / not started" and was
> accurate when the workbook was opened. Phase 0 has since been executed, the
> copy that follows in this file is a **plan**, and the results live where they
> were actually recorded. The three lines below are kept so the change is visible
> rather than silently overwritten. `phase_0_packet_tracer_test_plan.md` holds the
> plan; `packet_tracer_exam_integration_architecture.md` §23–§25 holds the
> evidence; §26 holds the implementation record.

- Phase 0 execution: **EXECUTED** — evidence in `packet_tracer_exam_integration_architecture.md` §23 (PoC B checkpoint), §24 (Gate B, 24.1–24.36) and §25 (Gate B **PASSED**; the refuted and verified capability matrices).
- Packet Tracer installation: **PERFORMED** — 9.0.1.0858 at `C:\Program Files\Cisco Packet Tracer 9.0.1`. Windows only; macOS and Linux remain **NOT TESTED**.
- Implementation: **IMPLEMENTED, NOT PROVEN END TO END** — architecture §26, and the open items are enumerated in §26.9 and in `task.md` row 17.
- User approval for Phase 0 execution: **GIVEN** (the owner directed the investigation, and the template architecture was approved as D16–D18).

~~This workbook is blank. No test has been executed, no result recorded, no platform
marked supported.~~

