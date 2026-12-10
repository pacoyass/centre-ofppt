# Phase 0 — Packet Tracer Feasibility Test Plan

**Status: PLANNING COMPLETE — EXECUTION NOT STARTED.**
Nothing in this plan has been executed. No Packet Tracer was installed, mounted,
opened or run. No test result is recorded here.

**Source of truth.** `packet_tracer_exam_integration_architecture.md` is authoritative
for Phase 0 scope, classification, dependencies, platform coverage and exit criteria.
This file **plans** that Phase 0 and supplies the detailed procedures; it does not
redesign the architecture, replace its decisions, or record outcomes. Where the
architecture does not settle a detail, this plan says so explicitly rather than
resolving it by inference.

**Status labels used throughout:**

| Label | Meaning |
|---|---|
| `DOCUMENTED` | explicitly supported by the architecture document |
| `OBSERVED` | supported by inspection evidence already recorded |
| `INFERRED` | reasoned conclusion, not yet tested |
| `UNVERIFIED` | requires future evidence — an experiment or a decision |

**Classification labels** (identical to the architecture's taxonomy):

| Class | Meaning |
|---|---|
| `PREREQUISITE` | cannot start without it; not itself a feasibility finding |
| `HARD BLOCKER` | failure prevents the minimum viable launch → save → locate → collect → reopen workflow |
| `HARD BLOCKER — PER PLATFORM` | failure blocks that platform from being declared supported; does not block the project |
| `DESIGN INPUT` | failure requires an explicit design adaptation; the project continues |
| `POLICY DECISION` | requires an owner decision before the dependent behaviour can be specified |

---

## 1. Executive summary

Phase 0 contains **22 tests, T1–T22**. The architecture's `Scope` and `Acceptance
criteria` lines previously said *"the 15 tests listed in the brief"*; that defect was
recorded as **D1** and has since been **corrected in the architecture document**, which
now states 22 tests (T1–T22). **D1 is RESOLVED.** `DOCUMENTED`

Four facts shape the whole plan:

1. **Only five tests can stop the project** — **T3, T4, T6, T7, T8** — with **T15**
   able to stop a *platform* rather than the project. The architecture's exit gate and
   its R1/R2 risks (both *Critical*, R2 `Blocks? **Yes**`) define this set. `DOCUMENTED`
2. **Extraction cannot block anything.** The architecture states that if extraction is
   not proven the project proceeds on manual grading (A6) and that this *"is not a
   failure of Phase 0"*. **R3 is `Blocks? No (fallback exists)`.** T10, T11 and T12 are
   therefore never blockers; T12 is additionally a **policy decision** (privacy, R4).
   `DOCUMENTED`
3. **Phase 0 needs three native machines, not one.** Section 13's capability matrix is
   **`UNKNOWN` for every cell on every platform**, and a Windows result says nothing
   about macOS or Ubuntu. `DOCUMENTED`
4. **T19 does not test association.** Student/exam/attempt association is already
   provided externally by the architecture's Section 8.1; T19 tests **internal file
   identity only**, and its failure is non-blocking. `DOCUMENTED`

**Current blockers before execution** `OBSERVED`: no Packet Tracer is installed on any
platform; the macOS signature and notarization are **unchecked**; the Ubuntu
`_gpgorigin` is **cryptographically unverified**; cross-platform build metadata is
**incomplete** — only the Windows installer declares a build.

**No test in this plan has been executed.** Every platform result remains `UNKNOWN`.

---

## 2. Phase 0 test matrix

**Platform assignment** follows the architecture's *Native platform validation* matrix.
Where the architecture marks a platform `Sufficient` rather than `Native`, this plan says
so.

### Cluster A — Environment and launch

#### T1 — Fix the PT version · `PREREQUISITE`
- **Objective:** remove version drift as an explanation for any later result.
- **Platform:** all three.
- **Preconditions:** recorded version `9.0.1`; Windows build `9.0.1.858`; the NetAcad screenshot; all three installers on hand.
- **Procedure:** 1) record the NetAcad URL, account context and observation date; 2) record each installer filename + SHA-256; 3) once installed, record the build the *application* reports; 4) freeze the tuple (version, per-OS build, OS build) as the Phase 0 reference.
- **Evidence:** the existing inspection record; an About/Help screenshot per platform.
- **Pass:** every later result is attributable to one documented tuple.
- **Fail:** the installed application reports something other than `9.0.1`.
- **Blocked:** no installation (the current state).
- **Risk:** quoting the Windows build as universal — the architecture forbids this.
- **Cleanup:** none.
- **Depends on:** nothing.

#### T2 — Fix the OS environments · `PREREQUISITE`
- **Objective:** pin the OS builds the baselines were stated for.
- **Platform:** all three.
- **Preconditions:** **Windows 11**, **macOS 12 or newer**, **Ubuntu 22.04 or 24.04 LTS**, all **amd64/x86-64**; ≥4 GB free RAM, ≥1.4 GB free disk.
- **Procedure:** 1) record exact OS build numbers; 2) confirm `amd64/x86-64` rather than ARM; 3) confirm free RAM and disk; 4) record virtualised vs bare metal per machine.
- **Evidence:** `winver`; `sw_vers`; `lsb_release -a` and `uname -m`; free-space output.
- **Pass:** all three match the documented baselines exactly.
- **Fail:** an ARM host, an OS below the floor, or insufficient free space.
- **Blocked:** no access to one of the three platforms.
- **Risk:** an Apple-Silicon host tests an unclaimed configuration.
- **Cleanup:** none.
- **Depends on:** nothing.

#### T3 — Open a real `.pka` · `HARD BLOCKER` · `UNVERIFIED — requires experiment`
- **Objective:** confirm a genuine Packet Tracer artifact opens. **T3 is satisfied
  per platform by that platform's native T4** — see T4 for the precondition. No separate
  T3 execution is required when the precondition is met.
- **What counts as "genuine".** A **genuine Packet Tracer artifact** is a `.pka` that was
  **created and saved by Cisco Packet Tracer**. The **Phase 0 test artifact may be a
  controlled synthetic `.pka` built by the project team** in Packet Tracer — it does **not**
  have to be teacher-authored, and the absence of a teacher-supplied file **does not**
  block this test.
- **Platform:** **native per platform.** T3 coverage is **platform-specific**: Windows
  evidence **cannot** establish T3 coverage on macOS or Ubuntu. Every platform claiming
  support must satisfy T3 through its own native T4 workflow.
- **Preconditions:** Packet Tracer installed on that OS; the genuine `.pka` test artifact (teacher-authored **or** project-team synthetic); a **separate disposable copy** of it; the original preserved untouched.
- **Procedure:** 1) hash the original; 2) confirm a disposable copy exists and record which copy is used for this platform; 3) open the **disposable copy** (this is the T4 open step); 4) confirm the activity loads and the Activity Wizard recognises it; 5) re-hash the untouched original; 6) record any prompt, warning or migration dialogue **verbatim**.
- **Evidence:** screenshot of the opened activity; hashes before and after; an identifier for the disposable copy used; verbatim dialogue text.
- **Pass:** the genuine test artifact opens and behaves as authored, from a disposable copy, on that platform.
- **Fail:** refuses to open, errors, or silently migrates.
- **Blocked:** no genuine `.pka` test artifact has been created yet; Packet Tracer not installed on that platform.
- **Risk:** **data loss if the original is opened and overwritten** — never open or modify the only original copy.
- **Cleanup:** delete the disposable copy; keep the original untouched.
- **Depends on:** T1, T2.
- **Not genuine ⇒ not satisfied:** **a fabricated or otherwise invalid file — one that Packet Tracer did not create and save — does not satisfy T3.** **Stop and record the discrepancy.** A **project-team-created synthetic artifact created and validated in Packet Tracer is acceptable** and *does* satisfy it.
- **Validation boundary:** a synthetic artifact proves only the technical behaviours exercised with **that** artifact. It does **not** prove compatibility with every teacher-authored activity or production assessment design. That depends on **teacher production content** and remains a later validation dependency (see D5).
- **Note:** T3 is a **hard blocker**, but a failure does **not** authorise a reduced design (for example a manual-open workflow). **Any design reduction requires separate approval.**

#### T4 — Launch by a documented or experimentally verified mechanism · `HARD BLOCKER` · `UNVERIFIED — requires experiment`
- **Objective:** establish whether an Agent *can* launch the activity at all. This is the load-bearing unknown — architecture risk **R1, *Critical***. **T4 also carries T3**: opening the genuine disposable copy here satisfies T3 on this platform.
- **Platform:** **native per platform.** Windows first, then macOS and Ubuntu separately. **A Windows result says nothing about macOS or Ubuntu.**
- **Preconditions:** Packet Tracer installed on that OS; the **disposable copy of the genuine `.pka` test artifact** (required precondition below).
- **Required precondition — the genuine disposable copy.** Before each platform's T4 execution:
  1. Obtain the genuine `.pka` test artifact — **a controlled synthetic artifact created by the project team in Packet Tracer is acceptable**, provided Packet Tracer created and saved it.
  2. Create a separate **disposable copy**.
  3. **Preserve the original unchanged — never open or modify the only original copy.**
  4. Record enough evidence to identify **which** disposable copy was used for that platform.
  5. Execute the native T4 workflow against that disposable copy.
- **Procedure:** 1) confirm the precondition above; 2) try the CLI/argument form; 3) try the OS document-association or URL-scheme form; 4) try programmatic "open with"; 5) for each, capture the exact command, exit status, and whether the **correct** file opened; 6) classify the mechanism as **Cisco-documented** or **merely observed**; 7) record the T3 open result from the same run.
- **Evidence:** the recorded disposable-copy identifier; exact command lines; exit codes; screenshots proving the right activity opened; the documented-vs-observed classification; the T3 open result.
- **Pass:** an automatable mechanism opens the assigned genuine test artifact non-interactively, on that platform.
- **Fail:** only manual GUI opening works — the Agent cannot launch. **A manual-open workflow is a design reduction requiring separate approval; it does not follow automatically from a T4 failure.**
- **Blocked:** Packet Tracer not installed; no licensed copy for that OS; no genuine test artifact created yet.
- **Risk:** an unknown argument could open the wrong file or nothing — **use the disposable copy, never the only original**.
- **Cleanup:** close Packet Tracer; delete the disposable copy; verify the original is unchanged.
- **Depends on:** T1, T2.

### Cluster B — Save, locate, collect, reopen

#### T5 — Determine how the student saves · `DESIGN INPUT` · `UNVERIFIED — requires experiment`
- **Objective:** learn what the Save action actually does. Its outcome defines what T6 must look for.
- **Platform:** native on each platform.
- **Preconditions:** Packet Tracer installed; a working copy of a `.pka`; a directory snapshot.
- **Procedure:** 1) record the directory listing and hashes **before**; 2) save; 3) record listing and hashes **after**; 4) determine whether the same path changed or a new file appeared; 5) determine whether `Save As` is ever forced.
- **Evidence:** before/after listings; hashes; Save-dialogue screenshots.
- **Pass:** the save destination is deterministic and describable.
- **Fail:** the destination varies unpredictably — the Agent must then discover files, which is a design adaptation, not a project stop.
- **Blocked:** Packet Tracer not installed.
- **Risk:** low, if a copy is used.
- **Cleanup:** remove produced files.
- **Depends on:** T3.

#### T6 — Locate the saved file · `HARD BLOCKER` · `UNVERIFIED — requires experiment` (R2, *Critical*, `Blocks? Yes`)
- **Objective:** prove the Agent can find the artefact rather than guessing.
- **Platform:** native on each platform.
- **Preconditions:** T5 answered; a known save.
- **Procedure:** 1) save; 2) search by name, by extension, and by modification time; 3) repeat in a directory containing **other** `.pka` files to expose ambiguity; 4) record whether a stable, unique locator exists.
- **Evidence:** the search commands; the resolved path; the ambiguity result.
- **Pass:** an unambiguous locator exists.
- **Fail:** several plausible files and no way to choose.
- **Blocked:** T5 unanswered.
- **Risk:** collecting the **wrong** artefact — an integrity failure, not an inconvenience.
- **Cleanup:** remove search artefacts.
- **Depends on:** T5.

#### T7 — Collect without corruption · `HARD BLOCKER` · `UNVERIFIED — requires experiment` (R2, *Critical*, `Blocks? Yes`)
- **Objective:** prove a taken copy hashes identical to the source.
- **Platform:** native on each platform.
- **Preconditions:** T6 answered.
- **Procedure:** 1) hash the source; 2) copy using the intended method; 3) hash the copy; 4) compare; 5) repeat with Packet Tracer **closed**, then **open**; 6) record any lock or sharing error verbatim.
- **Evidence:** all hashes; the commands; verbatim error text.
- **Pass:** copy hash equals source hash, reproducibly.
- **Fail:** mismatch, truncated read, or a hard lock error.
- **Blocked:** T6 unanswered.
- **Risk:** an undetected partial copy becomes a submitted artefact.
- **Cleanup:** delete copies.
- **Depends on:** T6.

#### T8 — Reopen the collected file · `HARD BLOCKER` · `UNVERIFIED — requires experiment` (R2, `Blocks? Yes`)
- **Objective:** prove the collected artefact is still a valid activity.
- **Platform:** native on Windows; native on macOS and Ubuntu **to confirm** — the format question is *probably* platform-independent, and that is an assumption, not a finding.
- **Preconditions:** T7 produced a copy.
- **Procedure:** 1) open the **copy**; 2) confirm the topology and configuration are present; 3) confirm the Activity Wizard still recognises it; 4) record any repair or migration prompt.
- **Evidence:** screenshots of the reopened copy; dialogue text.
- **Pass:** the copy opens intact and behaves identically.
- **Fail:** corrupt, empty, or repaired with data loss.
- **Blocked:** T7 failed.
- **Risk:** none to the original — **open the copy, never the original**.
- **Cleanup:** delete the copy.
- **Depends on:** T7.

#### T16 — Save behaviour: overwrite or new file · `DESIGN INPUT` · `UNVERIFIED — requires experiment`
- **Objective:** decide whether the Agent watches one known path or must discover new files.
- **Platform:** native on each platform.
- **Preconditions:** T5.
- **Procedure:** 1) save over the working file and observe; 2) modify and save again; 3) attempt `Save As` to a different path; 4) repeat after an activity reset.
- **Evidence:** listings and hashes at each step; dialogue screenshots.
- **Pass:** behaviour is consistent and predictable.
- **Fail:** behaviour varies by state or prompts unexpectedly.
- **Blocked:** Packet Tracer not installed.
- **Risk:** low.
- **Cleanup:** remove produced files.
- **Depends on:** T3, T5.

#### T17 — Concurrent file access · `DESIGN INPUT` · `UNVERIFIED — requires experiment`
- **Objective:** can the Agent collect while Packet Tracer holds the file open?
- **Platform:** **native on each platform separately** — this is expected to differ by OS and must not be assumed.
- **Preconditions:** the T7 method available.
- **Procedure:** 1) open the activity and leave Packet Tracer running; 2) attempt collection; 3) hash both; 4) record any sharing-violation error verbatim; 5) if it fails, determine what an explicit "close Packet Tracer" step would require.
- **Evidence:** hashes; verbatim OS error; per-platform result.
- **Pass:** collection succeeds with Packet Tracer open, hash-identical.
- **Fail:** locked while open — **the documented fallback is an explicit request to close Packet Tracer.** That is **a request, not something the server can enforce**: it is **not guaranteed enforcement and not prevention.** This is a **design adaptation, not a project stop** — T17 is a design input, not a hard blocker.
- **Blocked:** Packet Tracer not installed.
- **Risk:** a partial read under contention.
- **Cleanup:** close Packet Tracer; delete copies.
- **Depends on:** T7.

#### T18 — Unsaved work at the deadline · `POLICY DECISION` · `UNVERIFIED — requires experiment`
- **Objective:** establish the state of the work when the deadline arrives and the student never saved. **Three independent observations**, which answer different questions and must not be collapsed.
- **Platform:** native on each platform — observations A and B are file-level, but **C is OS-specific**.
- **Preconditions:** T5, T16.

**Observation A — in-memory state.** Can the visible modification be observed **inside Packet Tracer** before saving?
- **Procedure:** 1) open the activity; 2) make a visible change; 3) confirm the change is visible in Packet Tracer **while the unsaved indicator is present**.
- **Evidence:** a screenshot showing both the modification and the visible unsaved indicator.
- **Outcome:** `OBSERVED` / `NOT OBSERVED`.
- **Note:** this **does not establish disk state**.

**Observation B — on-disk state.** Does the file hash **or** modification time change before Save?
- **Procedure:** 1) record hash and modification time; 2) make the visible modification **without saving**; 3) record hash and modification time again; 4) compare.
- **Evidence:** both hash/mtime pairs and the change made.
- **Outcome:** `UNCHANGED` / `CHANGED`.
- **Repeat after an autosave if autosave exists** — it changes the answer.

**Observation C — Agent observability.** Does the Agent have a **documented, reliable, non-invasive** way to detect the in-memory modification?
- **Procedure:** 1) consider only **documented** mechanisms; 2) **do not use undocumented process-memory inspection, keystroke capture, or general-purpose invasive monitoring**; 3) record the candidate mechanism and its documentation, or record its absence; 4) demonstrate it or document that no demonstration was possible.
- **Evidence:** the mechanism, its documentation, and the demonstration — or a recorded absence.
- **Outcome:** `DETECTABLE — <mechanism>` / **`UNDETECTABLE`**.

**Four statements this test exists to enforce:**
1. **An unchanged file hash does not prove that no unsaved in-memory changes exist.**
2. **`UNCHANGED` means absence of on-disk evidence, not evidence of absence of work.**
3. **If no supported detection mechanism exists, `UNDETECTABLE` is a valid outcome** — not a fabricated pass or fail.
4. **The Agent must not claim to know that unsaved work exists unless Observation C supports that claim.**

- **Unresolved policy choices — deliberately not decided here.** When the deadline occurs and the state is `UNDETECTABLE`, exactly one of these must be chosen, and **this plan does not choose on the owner's behalf**: accept the last saved artefact; record *"work state unknown"* without asserting anything; or refuse the submission.
- **Blocked:** Packet Tracer not installed.
- **Risk:** none to data if a copy is used.
- **Cleanup:** remove copies.
- **Depends on:** T5, T16. **Not a hard blocker.**

#### T19 — File identity · `DESIGN INPUT` · `UNVERIFIED — requires experiment`
- **Objective:** determine whether a stable identifier **inside the file** distinguishes the distributed activity from the returned activity. **T19 tests internal file identity only.**
- **What T19 does *not* test — external association.** Student/exam/attempt association is **already provided by the architecture's Section 8.1** and is **not** a Phase 0 question: association is modelled through `StudentProfile` and the stored `enrollmentId`, kept so that *"the enrollment that authorized this attempt stays auditable forever"*; and the Agent token **names the attempt**, with the server **re-deriving the attempt from the token** rather than trusting a body field. **External association does not depend on any internal file identifier**, and nothing here may imply that it does.
- **Platform:** Windows **sufficient**; macOS and Ubuntu **not required** — needs one collected file to inspect, and association is server-side.
- **Preconditions:** the authored `.pka` and a student-modified copy.
- **Procedure:** 1) hash both; 2) compare internal metadata — creation and modification stamps, author fields, activity identifiers — using **safe, documented** inspection only; 3) determine whether any *stable* identity field exists; 4) check whether it survives a save.
- **Evidence:** hashes; extracted metadata; an explicit verdict on whether an identity field exists at all.
- **Pass:** a stable identifier distinguishes the distributed activity from the returned copy.
- **Fail:** no such field — **failure is non-blocking and removes only optional hardening.** Association is unaffected.
- **Blocked:** no genuine `.pka` pair.
- **Risk:** **do not build a design dependency on undocumented internals** — any such field stays `UNVERIFIED` until Cisco documents it.
- **Cleanup:** none.
- **Depends on:** T3.
- **Note — D8:** the architecture's Section 8.1 wording that appears to tie file identity to association is recorded as **D8, `PENDING APPROVAL — not applied`**. **This task does not apply that correction**, and T19's failure must not be read as breaking association.

### Cluster C — Inspection, extraction, process, lifecycle

#### T9 — Inspect the file by safe documented methods · `DESIGN INPUT` · `UNVERIFIED — requires experiment`
- **Objective:** learn what is inspectable **without** relying on undocumented internals.
- **Platform:** all three.
- **Preconditions:** a collected copy.
- **Procedure:** 1) identify the container or archive type read-only; 2) list what a generic reader can see; 3) record what required undocumented interpretation; 4) state which findings are Cisco-documented and which are reverse-engineered.
- **Evidence:** the inspection commands; raw findings; the documented/undocumented split.
- **Pass:** a defensible, documented inspection path exists.
- **Fail:** only undocumented parsing works — then anything depending on it is version-fragile (R13). A design adaptation, not a project stop.
- **Blocked:** T7 or T8 failed.
- **Risk:** inspecting a hostile file — **read-only, never execute embedded content**.
- **Cleanup:** none.
- **Depends on:** T8.

#### T10 — Score extraction · `DESIGN INPUT` · `UNVERIFIED — requires experiment`
- **Objective:** can the activity's own score be read automatically?
- **Platform:** all three.
- **Preconditions:** T9; an activity with a **known, deliberately set** expected score.
- **Procedure:** 1) author an activity with a known expected score; 2) complete it to that score; 3) attempt extraction by each candidate method, in order: documented export → official API → file internals; 4) compare the extracted value with Packet Tracer's own displayed result.
- **Evidence:** the expected score; the displayed score (screenshot); the extracted value; agreement or disagreement.
- **Pass:** extracted equals displayed, reproducibly, by a **documented** method.
- **Fail:** no method, a mismatch, or only an undocumented method.
- **Blocked:** T8 or T9 failed; no authored activity.
- **Risk:** **a mis-extracted score is worse than no score** — it would enter a grade as if authoritative.
- **Cleanup:** delete the test activity.
- **Depends on:** T8, T9.
- **Non-blocking — `R3`, `Blocks? No (fallback exists)`:** **failure here does not block the project.** The architecture's exit gate states that failure to prove extraction *"is not a failure of Phase 0"*; manual grading is the accepted fallback (**A6**). It carries a secondary policy trigger: **whether to ship extraction at all**.

#### T11 — Item-level extraction · `DESIGN INPUT` · `UNVERIFIED — requires experiment`
- **Objective:** can per-item results be read, not only the total?
- **Platform:** all three.
- **Preconditions:** the T10 method exists; an activity with several assessable items.
- **Procedure:** as T10, per item, including at least one deliberately wrong item.
- **Evidence:** per-item expected vs displayed vs extracted.
- **Pass:** per-item agreement.
- **Fail:** only the total is available — a design constraint, not a project stop.
- **Blocked:** T10 failed.
- **Risk:** partial extraction presented as complete.
- **Cleanup:** delete the activity.
- **Depends on:** T10. **Non-blocking (R3).**

#### T12 — CLI history availability · `POLICY DECISION` · `UNVERIFIED — requires experiment`
- **Objective:** is command history available at all?
- **Platform:** all three.
- **Preconditions:** an activity in which CLI commands are entered.
- **Procedure:** 1) enter a known sequence of commands; 2) determine whether any history is persisted in the file, and whether it is documented; 3) record the privacy consequence if it *is* available.
- **Evidence:** the command sequence; whether history was found; the documented/undocumented verdict.
- **Pass:** available **and** documented **and** privacy-acceptable.
- **Fail:** unavailable, undocumented, or privacy-unacceptable.
- **Blocked:** no CLI activity.
- **Risk:** **capturing every command on a student's own machine is a surveillance decision, not merely a technical one** (Section 12; risk R4).
- **Cleanup:** delete the activity.
- **Depends on:** T9.
- **Policy:** **whether CLI capture is in scope at all is an owner decision (D6).**

#### T13 — Process monitoring · `DESIGN INPUT` · `UNVERIFIED — requires experiment`
- **Objective:** can the Agent tell whether Packet Tracer is running, and when it exits?
- **Platform:** **native on each platform independently** — process-enumeration APIs are OS-specific and capabilities must not be assumed.
- **Preconditions:** Packet Tracer installed.
- **Procedure:** 1) start Packet Tracer; 2) enumerate processes by name and path; 3) observe and timestamp the exit; 4) distinguish clean exit from crash or kill where the OS allows; 5) record whether any step needs elevation.
- **Evidence:** process listings; the exit timestamp; the clean-vs-abnormal result; an elevation note.
- **Pass:** presence and exit are detectable and clean/abnormal can be distinguished.
- **Fail:** not detectable, or requires elevation — reduced observability, which **A3 already accepts** (Level A is observation, not prevention).
- **Blocked:** Packet Tracer not installed.
- **Risk:** **an exit event is not misconduct** — the architecture forbids treating it as such.
- **Cleanup:** none.
- **Depends on:** T2.

#### T14 — Exit and restart behaviour · `DESIGN INPUT` · `UNVERIFIED — requires experiment`
- **Objective:** what state survives closing and reopening?
- **Platform:** native on each platform.
- **Preconditions:** T13.
- **Procedure:** 1) open, modify, close **without saving**, reopen, and record what remains; 2) repeat **with** saving; 3) force-kill Packet Tracer mid-session and reopen.
- **Evidence:** screenshots; hashes; the exact prompts shown.
- **Pass:** behaviour is deterministic and describable.
- **Fail:** prompts or silent loss the Agent cannot predict — informs recovery wording (failure-matrix rows 8–11).
- **Blocked:** Packet Tracer not installed.
- **Risk:** a kill test can lose unsaved work — **use a disposable copy**.
- **Cleanup:** remove copies.
- **Depends on:** T13.

#### T20 — Activity reset / reopen · `DESIGN INPUT` · `UNVERIFIED — requires experiment`
- **Objective:** does reopening or resetting change the result or discard work? Feeds failure-matrix rows 9 and 15.
- **Platform:** Windows **sufficient**; macOS and Ubuntu **repeat only if a difference appears** — reset is a Packet Tracer feature over the same file format.
- **Preconditions:** a completed attempt with a non-zero score.
- **Procedure:** 1) record the result; 2) reopen and record the result; 3) perform an activity reset if one exists and record the result and the work state; 4) repeat after a simulated crash.
- **Evidence:** the result before and after each step; work-state screenshots.
- **Pass:** reopen is non-destructive and reset behaviour is documented.
- **Fail:** reset silently discards or zeroes work — recovery must then warn the student.
- **Blocked:** Packet Tracer not installed.
- **Risk:** **the reset test destroys work by design — never on a real student copy.**
- **Cleanup:** restore from the preserved original.
- **Depends on:** T3, T13.

#### T21 — Transfer interruption · `POLICY DECISION` · `UNVERIFIED — requires experiment`
- **Objective:** can an upload resume, or must the whole file be re-sent? Decides the submission protocol and the grace budget.
- **Platform:** any one, plus a second if cheap.
- **Preconditions:** a ~300 MB artefact and a controllable network path.
- **Procedure:** 1) start an upload; 2) interrupt at roughly 50%; 3) attempt a resume; 4) if it cannot resume, measure a full re-send; 5) compare against the provisional 5-minute grace (A5).
- **Evidence:** the interruption method; transfer timings; the resume verdict.
- **Pass:** resume works, or a full re-send fits comfortably inside the grace window.
- **Fail:** a full re-send exceeds the window — **then the architecture states the grace policy must change** (A5 is **provisional**; Q6). This is an owner decision, not a plan choice.
- **Blocked:** no artefact; no network control.
- **Risk:** none to data.
- **Cleanup:** remove transferred copies.
- **Depends on:** T7.

#### T22 — Version compatibility · `POLICY DECISION` · `UNVERIFIED — requires experiment` (R13)
- **Objective:** does a `.pka` saved by a different Packet Tracer version still open and behave identically? **Assessed independently of score extraction.**
- **Platform:** at least one, ideally each.
- **Preconditions:** a second legal Packet Tracer version, and `.pka` files authored or saved by both.
- **Four signals:**
  1. **Whether the file opens**, and whether migration is required.
  2. **The migration prompt verbatim**, if one is shown.
  3. **Topology equivalence** — device count and types, link count and endpoints, addressing.
  4. **Configuration equivalence** — the running configuration of the assessed devices.
- **Procedure:** 1) save an activity in version A; 2) open it in version B; 3) record the migration text; 4) compare topology and configuration; 5) *optionally* compare scores if T10's extraction method exists; 6) repeat in the other direction.
- **Evidence:** both versions' exact build numbers; migration dialogue text; before/after topology and configuration comparisons; optionally the score comparison.
- **Pass:** opens and behaves identically with no silent change to topology or configuration.
- **Fail:** silent migration, a changed score, or refusal.
- **Blocked:** only one legal version available.
- **Risk:** **a silent migration could change a student's score** — a grading-integrity risk, not a convenience one.
- **Cleanup:** remove test files.
- **Depends on:** **T3, not T10.** Score comparison is **optional and separately blocked on T10** — it is not a T22 prerequisite.
- **Limit of this evidence:** topology and configuration equivalence does **not** prove every aspect of internal activity behaviour. It answers *"does it still open and behave the same for the graded topology and configuration"*, not *"is the file equivalent in every respect"*.
- **Fallback preserved:** **manual grading remains the accepted fallback under A6.**

#### T15 — Repeat collection on all three OSes · `HARD BLOCKER — PER PLATFORM`
- **Objective:** turn the Section 13 matrix from `UNKNOWN` into native, evidence-backed results, per platform.
- **T15 has no test prerequisites of its own** — it carries no `Depends on:` list and cannot block another test.
- **T15 is not executed.** It is **computed** from the native per-platform results, and is **satisfied only after those results exist** in the Section 13 matrix. Having no `Depends on:` list does **not** mean it is satisfied before those results exist: one property is about ordering, the other about nature.
- **How the native results are recorded — test execution versus rollup recording.** *Execution* is Phases 0 · W, 0 · M and 0 · U below; *recording* is Phase 0 · R. Recording is a bookkeeping step over evidence already produced, and is kept separate from the test procedures.
- **Procedure (recording only):** 1) take each platform's completed native results; 2) fill the corresponding Section 13 cell with the result **and** the command or observation that produced it; 3) leave every cell `UNKNOWN` until its own platform's evidence exists.
- **Evidence:** the matrix with a per-cell result and the command that produced it.
- **Satisfied when:** every required cell carries a **native, evidence-backed** result. Windows evidence comes from Phase 0 · W, macOS from Phase 0 · M, Ubuntu from Phase 0 · U.
- **Outcome — per platform:** a platform whose native workflow cannot complete launch → save → locate → collect → reopen **cannot be declared supported**. **This does not block the project**; Phase 9 scopes the supported OS versions.
- **Blocked:** no native machine, or no licensed Packet Tracer for that OS.
- **Risk:** treating a Windows success as a cross-platform success — **explicitly forbidden**.
- **Cleanup:** remove all copies.
- **No test depends on T15**, and T15 is not a prerequisite of T4–T8 or of any test it summarizes.

---

## 3. Platform-specific test requirements

**Native validation matrix** — aligned with the architecture. A Windows observation must **never** be copied into a macOS or Ubuntu cell as though it were native evidence.

| Test | Windows | macOS | Ubuntu | Note |
|---|---|---|---|---|
| T3 Open a real `.pka` | Native | **Native — covered by T4 (D9)** | **Native — covered by T4 (D9)** | the native T4 open step satisfies T3 |
| T4 Launch | Native | Native | Native | three different launch surfaces |
| T5 How the student saves | Native | Native | Native | default locations differ per OS |
| T6 Locate | Native | Native | Native | search paths differ per OS |
| T7 Collect | Native | Native | Native | Windows sharing violations and POSIX advisory locking are different mechanisms |
| T8 Reopen | Native | Native (to confirm) | Native (to confirm) | *probably* platform-independent — an assumption, not a finding |
| T13 Process monitoring | Native | Native | Native | process-enumeration APIs are OS-specific |
| T14 Exit / restart | Native | Native | Native | prompts and crash handling may differ |
| T16 Save overwrite / new file | Native | Native | Native | `Save` / `Save As` behaviour is per-OS |
| T17 Concurrent access | Native | Native | Native | the test where the OSes differ most |
| T18 Unsaved work | Native | Native | Native | observations A and B are file-level; **C is OS-specific** |
| T19 Internal file identity | **Sufficient** | Not required | Not required | needs one collected file; association is external (Section 8.1) |
| T20 Activity reset / reopen | **Sufficient** | Repeat only if a difference appears | Repeat only if a difference appears | reset is a Packet Tracer feature over the same format |

**Other requirements:**

| Requirement | Tests | Why | Status |
|---|---|---|---|
| **Packet Tracer authoring capability** | T3, T10, T11, T19 | creating and validating the synthetic `.pka` test artifact in Packet Tracer; defining a known expected score | `INFERRED` — **no teacher account required** |
| **Real student account** | — | **Phase 0 is feasibility only** and does not need TOPOS end-to-end | `INFERRED` |
| **Multiple concurrent clients** | T17 (partial) | concurrency here means *file lock contention*; multi-user server load is Phase 7 | `INFERRED` |
| **Network interruption simulation** | T21 | needs a controllable path | `DOCUMENTED` |
| **A second Packet Tracer version** | T22 | needs a second legal build on hand | `UNVERIFIED` — availability unknown |

**Installer evidence to carry into execution** `OBSERVED`:

- **Windows** — version `9.0.1`, build `9.0.1.858` / FileVersion `9.0.1.0858`, Authenticode **Valid** (Cisco Systems, Inc., DigiCert), SHA-256 `615E60BA…4EFDEB`. **The build number must not be generalised to other platforms.**
- **macOS** — DMG SHA-256 `AB2438F0…3D23784`, UDZO/APFS, **signature and notarization NOT CHECKED**. **Do not assume the package is safe or signed merely because it was downloaded.**
- **Ubuntu** — DEB SHA-256 `3683DD87…59479B`, `Version: 9.0.1`, `Architecture: amd64`, `_gpgorigin` present and **cryptographically unverified**. **`sudo` in `Depends` does not establish actual installer behaviour.**

---

## 4. Classification and what may stop the project

The plan uses the architecture's five-class taxonomy. **P0/P1/P2 is not the operative
classification.**

| Class | Tests | Meaning |
|---|---|---|
| **`PREREQUISITE`** | T1, T2 | Cannot start without them |
| **`HARD BLOCKER`** | **T3, T4, T6, T7, T8** | Failure prevents the minimum viable launch → save → locate → collect → reopen workflow |
| **`HARD BLOCKER — PER PLATFORM`** | **T15** | Failure blocks that platform from being declared supported; **does not block the project** |
| **`DESIGN INPUT`** | T5, T9, T10, T11, T13, T14, T16, T17, T19, T20 | Failure requires an explicit design adaptation; the project continues |
| **`POLICY DECISION`** | T12, T18, T21, T22 | Requires an owner decision before the dependent behaviour can be specified |

**R2/R3 — preserved exactly as the architecture states them:**

- **R2 — blocking.** Collection that corrupts, misses or cannot reopen the file stops the workflow. R2 is `Blocks? **Yes**` and covers **T6, T7, T8**.
- **R3 — non-blocking.** Failure to extract scores is **not** blocking, because manual grading is the accepted fallback (**A6**). R3 is `Blocks? No (fallback exists)`.
- **Failure to prove extraction is explicitly not a Phase 0 failure.**

> **Historical note — the retired P0/P1/P2 priority scheme.** Kept only so that earlier
> notes remain readable; **it does not override the taxonomy above.** Under it, P0 was
> *"critical blocker"* (T4, T5, T6, T7, T8, T16, T17, T18, T19), P1 *"required before
> implementation"* (T1, T2, T3, T9, T13, T14, T15, T20, T21, T22) and P2 *"important if
> resources permit"* (T10, T11, T12). **That scheme over-classified:** T5, T16, T17, T18
> and T19 were **not** blockers, and T15 blocks only a platform. The five-class taxonomy
> supersedes it.

**Design reductions are not automatic.** A failed hard blocker does **not** silently
trigger a manual-open workflow or any other reduced design. **Any such reduction
requires separate approval.** R1's manual-open mitigation is explicitly one of these.

---

## 5. Dependency-ordered execution sequence

```mermaid
flowchart TD
  S0["Stage 0 — Approval and platforms<br/>D3-D7 + PLAN-1, three machines, three installers"] --> S1
  S1["Stage 1 — Windows install<br/>T1, T2, re-verify Authenticode"] --> S2
  S2["Stage 2 — Windows core<br/>T3 + T4 (genuine disposable copy), T5, T16"] --> S3
  S3["Stage 3 — Windows collect<br/>T6, T7, T8, T17, T18, T19"] --> S4
  S4["Stage 4 — Windows inspection<br/>T9, T13, T14, T20"] --> S5
  S5["Stage 5 — Windows extraction<br/>T10, T11, T12 (policy-dependent)"] --> S6
  S6["Stage 6 — macOS native<br/>T4, T5, T6, T7, T8, T13, T14, T16, T17, T18, T20<br/>T3 via its own native T4"] --> S7
  S7["Stage 7 — Ubuntu native<br/>the same set, with its own native T4"] --> S8
  S8["Stage 8 — Transfer and version<br/>T21, T22"] --> S9
  S9["Stage 9 — Rollup and GO/NO-GO<br/>record T15 from native results, then decide"]
```

**Stage-to-platform mapping** — aligned with the architecture's Phase 0 · W / · M / · U / · R:

| Stage | Platform | Executes natively |
|---|---|---|
| 1–5 | Windows (**Phase 0 · W**) | T1–T22, with T10–T12 policy-dependent |
| 6 | macOS (**Phase 0 · M**) | **T4, T5, T6, T7, T8, T13, T14, T16, T17, T18, T20** — T4 satisfies **T3** here under **D9** |
| 7 | Ubuntu (**Phase 0 · U**) | **the same set as stage 6**, including its own T3 coverage through its own native T4 |
| 9 | — (**Phase 0 · R**) | **T15 is recorded here**, from the results above. It is **not executed**. |

| Stage | Approve first | Install / configure | Back up | Evidence to collect | **STOP immediately if** |
|---|---|---|---|---|---|
| 0 | **D3–D7 and PLAN-1** (D1 resolved, D2 superseded, D9 approved) | nothing | nothing | the approval record | any test is proposed against an unrecorded version |
| 1 | Stage 0 | Packet Tracer `9.0.1` on Windows 11 | nothing | About-box screenshot; Authenticode re-check | the signature is **not** Valid on re-check |
| 2 | Stage 1 | the genuine `.pka` test artifact (teacher-authored **or** project-team synthetic, created in Packet Tracer) **plus a separate disposable copy** | hash of the original; the original preserved untouched | disposable-copy identifier; commands; exit codes; screenshots; T3 open result | the file was **not created and saved by Packet Tracer** — stop and record the discrepancy; or **T4 fails** |
| 3 | Stage 2 | nothing | the disposable copy | hashes before and after each step | **T7 or T8 fails** — collection is not integrity-safe |
| 4 | Stage 3 | nothing | copies | inspection findings; the documented/undocumented split | T9 shows only undocumented parsing is viable |
| 5 | Stage 4 | an activity with a **known** score | the authored activity | expected vs displayed vs extracted | extraction disagrees with the display — **do not use it** |
| 6 | Stage 5 | Packet Tracer on macOS 12+; verify `codesign`/`spctl`/`stapler` | originals preserved | per-platform native results for the stage-6 set | a macOS step requires mounting beyond the approved scope |
| 7 | Stage 6 | Packet Tracer on Ubuntu 22.04 or 24.04 | originals preserved | per-platform native results for the same set | the install demands elevation beyond what D3 approved |
| 8 | Stage 7 | a second Packet Tracer version, if available | originals preserved | migration dialogues; topology and configuration comparisons | a silent migration changes topology, configuration, or a score |
| 9 | Stage 8 | nothing | all evidence | the populated Section 13 matrix (T15 rollup); the feasibility report; the Go/No-Go | any matrix cell still `UNKNOWN` for a platform being declared supported |

**No stage runs without the previous gate satisfied.** Each stage's evidence is retained,
because the architecture's acceptance criterion is that **no test is marked passed
without execution evidence**. A test whose correct outcome is `UNDETECTABLE`, or a
documented *absence* of a capability, is a **recorded result** — not an unmet criterion.

---

## 6. Required equipment, accounts and test data

| Item | Requirement | Status |
|---|---|---|
| Windows 11 machine, amd64 | native | `DOCUMENTED` (baseline) |
| macOS 12+ machine, amd64/x86-64 | native — **an Apple-Silicon host is not a claimed configuration** | `DOCUMENTED`, with ARM `UNVERIFIED` |
| Ubuntu 22.04 or 24.04 LTS machine, amd64 | native | `DOCUMENTED` |
| ≥4 GB free RAM, ≥1.4 GB free disk per machine | per the NetAcad page | `OBSERVED` |
| NetAcad account with download rights | to re-obtain installers if needed | `OBSERVED` |
| Packet Tracer authoring capability | to create and validate the synthetic `.pka` test artifact, and one with a known score | `INFERRED` — **no teacher account required** |
| **A genuine `.pka` test artifact** — teacher-authored **or** a controlled synthetic artifact created by the project team in Packet Tracer — plus a separate disposable copy per platform, plus a preserved pristine original | the core test artefact — **required for T3/T4 under D9**; **a teacher-supplied file is not a prerequisite** | `UNVERIFIED` — **not yet created** |
| An activity with a **known expected score** | for T10 and T11 comparison | `UNVERIFIED` |
| Up to two legal Packet Tracer versions | for T22 | `UNVERIFIED` |
| A controllable network path | for T21 | `INFERRED` |

**Not needed in Phase 0** `INFERRED`: a TOPOS student account, a staged TOPOS
environment, or a running backend. Phase 0 is Packet-Tracer-only feasibility; the
platform integration is Phases 5 and 6.

---

## 7. Security and data-loss precautions

| # | Precaution | Reason | Status |
|---|---|---|---|
| 1 | **Never open or modify the only original `.pka`**; T3/T4 must run against a **separate disposable copy** whose identity is recorded | **D9**; T3, T14 and T20 can overwrite or reset | `DOCUMENTED` |
| 2 | **Re-verify Authenticode** on the Windows installer before running it | the recorded `Valid` is from a single inspection | `OBSERVED` |
| 3 | **Do not assume the macOS DMG is safe or signed** | signature and notarization are **unchecked** | `OBSERVED` |
| 4 | **Do not assume the `.deb` is verified** | `_gpgorigin` is unverified and is **not enforced by `dpkg`/`apt`** | `OBSERVED` |
| 5 | **Never run `preinst`/`postinst` outside a disposable environment** | `sudo` in `Depends` suggests elevation; the behaviour is unproven | `DOCUMENTED` |
| 6 | Use **disposable machines or snapshots** for installation tests | installer behaviour is unproven and the uninstall path is unknown | `INFERRED` |
| 7 | Treat every `.pka` as **untrusted input**; inspect read-only, never execute embedded content | T9 | `DOCUMENTED` |
| 8 | **Do not build on undocumented file internals** without marking the dependency version-fragile | R13 | `DOCUMENTED` |
| 9 | Record the **privacy** consequence before capturing CLI history | R4; Section 12 forbids becoming a surveillance tool | `DOCUMENTED` |
| 10 | Keep every artefact **off the TOPOS production host** | Phase 0 must not touch real student data | `DOCUMENTED` |
| 11 | Record the **time and identity of the operator** for every test result | evidence must be attributable | `INFERRED` |
| 12 | In Observation C, **do not use undocumented process-memory inspection, keystroke capture, or invasive monitoring** | `UNDETECTABLE` is an acceptable outcome; surveillance is not | `DOCUMENTED` |

---

## 8. Unresolved assumptions

1. A genuine Packet Tracer `.pka` test artifact exists — **teacher-authored or a controlled synthetic artifact created by the project team in Packet Tracer** — and a disposable copy can be made for each platform. `UNVERIFIED` — **required for T3/T4; the absence of a teacher-supplied file does not block Phase 0**
2. A second legal Packet Tracer version is available for T22. `UNVERIFIED`
3. Three native machines — Windows 11, macOS 12+ amd64, Ubuntu 22.04/24.04 amd64 — are available. `UNVERIFIED`
4. Packet Tracer can be launched with a specific `.pka` non-interactively, on any platform. `UNVERIFIED — requires experiment` (R1)
5. A stable **internal** file-identity field exists. `UNVERIFIED` (T19) — **its absence does not affect student/exam/attempt association, which is external**
6. A documented, non-invasive mechanism exists for the Agent to detect an in-memory modification. `UNVERIFIED — requires experiment` (T18 Observation C); `UNDETECTABLE` is a valid outcome
7. The macOS DMG is signed and notarized. `UNVERIFIED` — **not checked**
8. The Ubuntu `_gpgorigin` verifies against a Cisco key. `UNVERIFIED`
9. Per-platform build numbers exist for macOS and Ubuntu. `UNVERIFIED` — metadata incomplete
10. Installer elevation requirements are what `Depends` implies. `UNVERIFIED`
11. The provisional 5-minute grace is enough for a full artefact re-send. `UNVERIFIED` — T21 decides; A5 is **provisional**

---

## 9. Decisions requiring approval before execution

| # | Decision | Status | Why it is the user's |
|---|---|---|---|
| **D1** | Correct the "15 tests" wording to 22 in the architecture | **RESOLVED** — the architecture now states 22 tests (T1–T22) | was a factual defect in the architecture document |
| **D9** | T3 coverage through the native T4 launch workflow — Option A | **RESOLVED** — recorded in the architecture's decision register as `APPROVED — Option A` | design decision, now settled |
| **D2** | Confirm the platform assignment | **SUPERSEDED** — the architecture now carries the native validation matrix | previously `INFERRED` |
| **D3** | **Approve the elevation boundary** — may the Ubuntu install use `sudo`, and in which environment? | **OPEN** | a security decision; `Depends` implies elevation but proves nothing |
| **D4** | **Approve the macOS verification step** — running `codesign`/`spctl`/`stapler` on a macOS host | **OPEN** | resolves an `UNVERIFIED` the architecture explicitly flags |
| **D5** | **Provide the test `.pka` artifact set — in three distinct parts.** **(a) Phase 0 test artifact:** a controlled **synthetic `.pka` created by the project team in Packet Tracer**, plus a disposable copy per platform and one activity with a known score. **(b) Teacher production content:** real exam questions, instructions, time limit, assessment configuration, and the corresponding `.pka` that TOPOS must associate/provision for actual exams. **(c) Validation boundary:** a synthetic artifact proves only the technical behaviours exercised with it — it does **not** prove compatibility with every teacher-authored activity or production assessment design. | **OPEN — artifact not yet created; no longer a teacher-supplied prerequisite** | **A teacher-supplied `.pka` is no longer a prerequisite for starting the technical tests:** the project team may create the synthetic artifact itself. T3/T4 remain unevaluated until that artifact **exists and has been validated in Packet Tracer** — creating it is **work**, not an owner decision. **Also required to *evaluate* T10, T11, T19 and T22**, none of which is blocking. **Teacher production content (b) remains a later validation dependency** for real exam designs. **No test declares D5 in a `Depends on:` list** — D5 supplies artifacts, it does not order tests. |
| **D6** | **Confirm whether CLI capture (T12) is in scope at all** | **OPEN** | a privacy decision (R4), not a technical one |
| **D7** | **Confirm the grace-period budget** if T21 shows a full re-send exceeds five minutes | **OPEN** | A5 is provisional, and the answer changes Q6 |
| **D8** | Correct the architecture's Section 8.1 file-identity wording | **PENDING APPROVAL — not applied** (recorded in the architecture's register) | it conflates internal identity with external association; **this plan does not apply it** |
| **PLAN-1** | **Decide the `UNDETECTABLE` policy** for T18 — accept the last saved artefact, record "work state unknown", or refuse the submission | **OPEN** | the plan deliberately does not choose on the owner's behalf. **Plan-level label** — this decision has no counterpart in the architecture's decision register, which holds D8 and D9. |

---

## Final status

- Phase 0 execution: **NOT STARTED**
- Packet Tracer installation: **NOT PERFORMED**
- Implementation: **NOT STARTED**
- User approval for Phase 0 execution: **PENDING**

Nothing was installed, mounted, opened, executed or tested. **No test is marked passed
and no platform is marked supported.** No test result is simulated or claimed. No
application source, Prisma schema, migration, database, dependency, `.env`, CI/CD,
Docker or deployment file was touched.
**`packet_tracer_exam_integration_architecture.md` was not modified by this task.**
