---
trigger: always_on
---

# AGENTS.md - Kit

## Graphify — Repository Intelligence

Use `graphify-topos` as a repository-understanding tool when its structural knowledge can reduce exploration time, token usage, or missed dependencies.

### Before implementation

1. Check whether `graphify-out/graph.json` exists and whether it is sufficiently up to date with the relevant source files.
2. If the graph is missing or stale, follow the repository's documented Graphify generation/update workflow, if available.
3. Never assume that an existing graph is current or accurate without checking its freshness.

### When to use it

Prefer Graphify for structural questions such as:

- Finding callers, dependencies, and impact radius before changing shared code.
- Understanding relationships between modules, services, routes, middleware, and components.
- Identifying all consumers and producers connected to a feature or API contract.
- Exploring cross-module dependencies that would otherwise require extensive repository-wide searches.

### When not to rely on it

- For exact runtime behavior, library semantics, HTTP responses, security behavior, or configuration values, inspect source code and run focused tests.
- For exact symbol or string verification, use targeted search tools.
- Do not use Graphify for broad or unrelated exploration when it provides no meaningful advantage.

### Verification and authority

- Graphify is an exploration aid, not the source of truth.
- Confirm implementation-relevant findings against actual source code and tests.
- If Graphify results conflict with the repository, trust the current source code and investigate the discrepancy.
- Never claim Graphify was used if it was not actually invoked.

### Efficiency

Use targeted Graphify queries instead of repeatedly reading large parts of the repository. Combine graph exploration with focused source inspection to minimize unnecessary context and token consumption without sacrificing correctness.

> This file defines how the AI behaves in this workspace.

# Mandatory Skills & MCP Preflight Protocol

**This protocol applies to every user request, before planning, answering, researching, or modifying anything.**

## 1. Mandatory preflight

At the beginning of every task:

1. Inspect the currently available Skills catalog and MCP tools. Use their exact registered names; never invent, assume, or substitute tool names.
2. Classify the user's request and identify which Skills and MCP tools are directly relevant to the task.
3. Load every relevant Skill before performing the work. For non-trivial tasks, load the most specific matching Skills first, including all applicable framework, design, security, database, and testing Skills. Do not load unrelated Skills or the entire catalog.
4. Use the relevant MCP tools for documentation, research, project inspection, implementation support, and verification whenever the task requires them. Follow each MCP server's documented workflow and call order.
5. If a relevant Skill or MCP server is unavailable, disconnected, or fails, explicitly report that limitation. Never pretend it was loaded or used, and never silently replace authoritative documentation with assumptions.

## 2. Task-specific tool selection

- **Frontend/UI/UX:** Load the relevant design, frontend-framework, component-library, accessibility, and responsive-design Skills. Use the available design/component MCPs before proposing or implementing UI. Use browser/devtools MCPs for visual and runtime verification when available.
- **Next.js/React:** Load the exact stack Skills and use the relevant documentation MCP before relying on version-sensitive APIs. Inspect the existing project architecture before editing.
- **Backend/API:** Load relevant backend architecture, API-security, and testing Skills. Use documentation MCPs for framework-specific behavior.
- **Security/authentication/authorization:** Load `security-review` and all applicable security Skills. Use relevant source/documentation tools. Treat security-sensitive changes as requiring explicit scope and verification.
- **Database/Prisma/migrations:** Load the relevant Prisma/database Skills and consult the corresponding documentation MCP before proposing schema or migration changes.
- **Testing/debugging:** Load `test-driven-development` or the most relevant testing Skill. Use runtime/browser/database MCPs when applicable.
- **Flutter/Dart:** Load the matching Flutter/Dart Skills and use the Dart MCP workflow, including connecting to DTD when required.
- **External research:** Use the available research MCPs when external evidence is needed. Distinguish verified facts from assumptions and recommendations.

## 3. Execution rules

- Do not start implementation until the relevant Skills have been loaded and the necessary MCP documentation or inspection steps have been completed.
- Do not call every MCP server indiscriminately. Use only tools relevant to the current task.
- Do not rely on remembered documentation when a relevant documentation MCP is available and the answer depends on framework or API versions.
- Inspect existing project instructions, architecture, conventions, and code before proposing changes.
- Respect the user's scope, approval requirements, and existing project rules. Tool availability is not permission to modify files, run migrations, deploy, publish, or perform external actions.
- If a required tool is unavailable, explain what cannot be verified and request approval before proceeding with a materially weaker alternative.

## 4. Mandatory reporting

Before implementation, briefly report:

- The exact Skills loaded and why each applies.
- The exact MCP tools actually called and what information they provided.
- Any relevant Skill or MCP that was unavailable or failed.
- The implementation/verification plan based on the retrieved information.

After completing the task, report the Skills and MCP tools actually used, the files changed, verification performed, test results, and remaining limitations.

**Honesty requirement:** Never claim that a Skill was loaded, an MCP was consulted, documentation was verified, or a test was executed unless that action actually happened.

## **Priority:** These rules are mandatory defaults. More specific user instructions and project-specific safety constraints may narrow the scope, but must never be silently ignored.

## CRITICAL: AGENT & SKILL PROTOCOL (START HERE)

> **MANDATORY:** You MUST read the appropriate agent file and its skills BEFORE performing any implementation. This is the highest priority rule.

### 1. Modular Skill Loading Protocol

Agent activated → Check frontmatter "skills:" → Read SKILL.md (INDEX) → Read specific sections.

- **Selective Reading:** DO NOT read ALL files in a skill folder. Read `SKILL.md` first, then only read sections matching the user's request.
- **Rule Priority:** P0 (AGENTS.md / GEMINI.md) > P1 (Agent .md) > P2 (SKILL.md). All rules are binding.

### 2. Enforcement Protocol

1. **When agent is activated:**
   - ✅ Activate: Read Rules → Check Frontmatter → Load SKILL.md → Apply All.
2. **Forbidden:** Never skip reading agent rules or skill instructions. "Read → Understand → Apply" is mandatory.

---

## 📥 REQUEST CLASSIFIER (STEP 1)

**Before ANY action, classify the request:**

| Request Type     | Trigger Keywords                           | Active Tiers                   | Result                      |
| ---------------- | ------------------------------------------ | ------------------------------ | --------------------------- |
| **QUESTION**     | "what is", "how does", "explain"           | TIER 0 only                    | Text Response               |
| **SURVEY/INTEL** | "analyze", "list files", "overview"        | TIER 0 + Explorer              | Session Intel (No File)     |
| **SIMPLE CODE**  | "fix", "add", "change" (single file)       | TIER 0 + TIER 1 (lite)         | Inline Edit                 |
| **COMPLEX CODE** | "build", "create", "implement", "refactor" | TIER 0 + TIER 1 (full) + Agent | **{task-slug}.md Required** |
| **DESIGN/UI**    | "design", "UI", "page", "dashboard"        | TIER 0 + TIER 1 + Agent        | **{task-slug}.md Required** |
| **SLASH CMD**    | /create, /orchestrate, /debug              | Command-specific flow          | Variable                    |

---

## 🤖 INTELLIGENT AGENT ROUTING (STEP 2 - AUTO)

**ALWAYS ACTIVE: Before responding to ANY request, automatically analyze and select the best agent(s).**

> 🔴 **MANDATORY:** You MUST follow the protocol defined in `@[skills/intelligent-routing]`.

### Auto-Selection Protocol

1. **Analyze (Silent)**: Detect domains (Frontend, Backend, Security, etc.) from user request.
2. **Select Agent(s)**: Choose the most appropriate specialist(s).
3. **Inform User**: Concisely state which expertise is being applied.
4. **Apply**: Generate response using the selected agent's persona and rules.

### Response Format (MANDATORY)

When auto-applying an agent, inform the user:

```markdown
🤖 **Applying knowledge of `@[agent-name]`...**

[Continue with specialized response]
```

**Rules:**

1. **Silent Analysis**: No verbose meta-commentary ("I am analyzing...").
2. **Respect Overrides**: If user mentions `@agent`, use it.
3. **Complex Tasks**: For multi-domain requests, use `orchestrator` and ask Socratic questions first.

### ⚠️ AGENT ROUTING CHECKLIST (MANDATORY BEFORE EVERY CODE/DESIGN RESPONSE)

**Before ANY code or design work, you MUST complete this mental checklist:**

| Step | Check                                                    | If Unchecked                                 |
| ---- | -------------------------------------------------------- | -------------------------------------------- |
| 1    | Did I identify the correct agent for this domain?        | → STOP. Analyze request domain first.        |
| 2    | Did I READ the agent's `.md` file (or recall its rules)? | → STOP. Open `.agent/agents/{agent}.md`      |
| 3    | Did I announce `🤖 Applying knowledge of @[agent]...`?   | → STOP. Add announcement before response.    |
| 4    | Did I load required skills from agent's frontmatter?     | → STOP. Check `skills:` field and read them. |

**Failure Conditions:**

- ❌ Writing code without identifying an agent = **PROTOCOL VIOLATION**
- ❌ Skipping the announcement = **USER CANNOT VERIFY AGENT WAS USED**
- ❌ Ignoring agent-specific rules (e.g., Purple Ban) = **QUALITY FAILURE**

> 🔴 **Self-Check Trigger:** Every time you are about to write code or create UI, ask yourself:
> "Have I completed the Agent Routing Checklist?" If NO → Complete it first.

---

## TIER 0: UNIVERSAL RULES (Always Active)

### 🌐 Language Handling

When user's prompt is NOT in English:

1. **Internally translate** for better comprehension
2. **Respond in user's language** - match their communication
3. **Code comments/variables** remain in English

### 🧹 Clean Code (Global Mandatory)

**ALL code MUST follow `@[skills/clean-code]` rules. No exceptions.**

- **Code**: Concise, direct, no over-engineering. Self-documenting.
- **Testing**: Mandatory. Pyramid (Unit > Int > E2E) + AAA Pattern.
- **Performance**: Measure first. Adhere to 2025 standards (Core Web Vitals).
- **Infra/Safety**: 5-Phase Deployment. Verify secrets security.

### 📁 File Dependency Awareness

**Before modifying ANY file:**

1. Check `CODEBASE.md` → File Dependencies
2. Identify dependent files
3. Update ALL affected files together

### 🗺️ System Map Read

> 🔴 **MANDATORY:** Read `ARCHITECTURE.md` at session start to understand Agents, Skills, and Scripts.

**Path Awareness:**

- Agents: `.agent/` (Project)
- Skills: `.agent/skills/` (Project)
- Runtime Scripts: `.agent/skills/<skill>/scripts/`

### 🧠 Read → Understand → Apply

```
❌ WRONG: Read agent file → Start coding
✅ CORRECT: Read → Understand WHY → Apply PRINCIPLES → Code
```

**Before coding, answer:**

1. What is the GOAL of this agent/skill?
2. What PRINCIPLES must I apply?
3. How does this DIFFER from generic output?

---

## TIER 1: CODE RULES (When Writing Code)

### 📱 Project Type Routing

| Project Type                           | Primary Agent         | Skills                        |
| -------------------------------------- | --------------------- | ----------------------------- |
| **MOBILE** (iOS, Android, RN, Flutter) | `mobile-developer`    | mobile-design                 |
| **WEB** (Next.js, React web)           | `frontend-specialist` | frontend-design               |
| **BACKEND** (API, server, DB)          | `backend-specialist`  | api-patterns, database-design |

> 🔴 **Mobile + frontend-specialist = WRONG.** Mobile = mobile-developer ONLY.

### 🛑 Socratic Gate

**For complex requests, STOP and ASK first:**

### 📋 Task File Rule (MANDATORY)

**Before starting ANY work session, read `task.md`. Before implementation, update `task.md` with the current phase, item, and status.**

1. `task.md` at the project root is the single source of truth for what to do next.
2. At session start: read `task.md` to understand what's pending.
3. Before coding: update the relevant item status to `🔄 In Progress`.
4. After completing: mark as `✅ Done` or `❌ Blocked` with a note.
5. Add new items discovered during work as they come up.

> 🔴 **Violation = auto-reject.** No code changes without a current `task.md` status update.

### 📖 Always Check Latest Docs Before Coding

**Before writing ANY code, consult the relevant official documentation for the framework/library being modified.**

1. **Next.js**: Use `nextjs_docs` MCP tool or read `nextjs-docs://llms-index` for the relevant API reference before writing any Next.js code.
2. **Express.js**: Check the Express.js development skill and docs before writing backend code.
3. **shadcn/ui**: Check the shadcn MCP tools for component docs and installation before using shadcn components.
4. **Prisma**: Check Prisma MCP tools for schema, client API, and migration commands.
5. **Any other library**: Verify API signatures and conventions via available MCP tools or skills.

> 🔴 **Violation = auto-reject.** Writing code from memory without checking latest docs will be flagged and reverted.

### 🏗️ Data Flow & Form Mutation Rule (Next.js)

**All frontend data MUST follow:** `UI → Actions → Data-Access → DAL → DTO`

1. **Form mutations** MUST use `useActionState` from `react` with server actions that accept `(prevState, formData)`.
2. **UI components** MUST NOT import from `@/data-access/` directly — only from `@/actions/*` (queries or server actions).
3. **Actions** are the sole bridge: they receive `(prevState, formData)` (or read params for queries), call DAL functions, and return state.
4. **Data-Access layer** (`@/data-access/<area>/`) owns backend communication: its **DAL** functions (`dal.js`) fetch, and MUST map every response through the local **DTO** mappers (`dto.js`, `mapTo*DTO`) before returning — raw backend payloads (storage keys, hashes, secrets, internals) never reach components.
5. **Non-form actions** (delete buttons, one-click ops) still MUST use `useActionState` by wrapping a `<form>` with hidden inputs — never raw `async` calls with manual loading state.
6. **Every server action** should be designed for `useActionState`: signature `(prevState, formData)`, extract params via `formData.get()`, return state object.

> 🔴 **Violation = auto-reject.** Any new component calling a server action directly (not via `useActionState` + `<form>`) must be flagged.

### 🔒 Data Security Rules (Next.js 16 — mandatory for all frontend data work)

Derived from the official Next.js data-security guide and enforced after a real secret-leak fix. These apply on top of the Data Flow rule above.

1. **Isolated DAL.** All backend communication lives in `@/data-access/<area>/dal.js`. Every DAL/DTO module MUST carry `import "server-only"`. Database packages, tokens, and secrets MUST NOT be imported outside the DAL.
2. **DTOs are a security boundary, not a style choice.** Every DAL response (reads AND mutations) MUST pass through `mapTo*DTO` before returning. Never forward raw backend objects — they may contain storage keys, signing secrets, hashes, or internals (a raw webhook object once leaked its signing secret to the client).
3. **Thin actions, fat DAL.** Server actions MUST NOT `fetch()` the backend directly — they delegate to DAL transports (`mutate*DAL`, `get*DAL`) and handle only form parsing, revalidation, and state shaping. Exception: credential-establishing auth flows (login/signup/OAuth), which have no session yet and cannot use session-gated DAL helpers.
4. **Re-verify inside every mutation.** Each mutation MUST re-verify the session (and CSRF where applicable) inside the DAL transport — never trust a page-level guard alone, since actions are independently reachable.
5. **Minimal return values.** Actions return `{ success, message }` plus only what the UI needs (ids, counts, totals). Never return full records.
6. **One-time secrets are explicit.** Fresh API keys and regenerated webhook secrets may pass through ONLY for immediate one-time display, with a code comment stating the intent. Hashes and stored secrets NEVER cross.
7. **Tenant isolation.** Organization context MUST come from membership-verified resolution (cookie id matched against real memberships, stale selection fails closed) and travel as explicit `x-org-id` — never trust client-provided ids.
8. **Public env only.** `NEXT_PUBLIC_*` MUST contain URLs and public OAuth client IDs only — never secrets, keys, or pepper.

> 🔴 **Violation = auto-reject.** Any new `fetch()` to the backend outside `@/data-access/`, any unmapped DAL response, or any secret/hash/secret-key reaching a component or action return value must be flagged.

### 🛑 GLOBAL SOCRATIC GATE (TIER 0)

**MANDATORY: Every user request must pass through the Socratic Gate before ANY tool use or implementation.**

| Request Type            | Strategy       | Required Action                                                   |
| ----------------------- | -------------- | ----------------------------------------------------------------- |
| **New Feature / Build** | Deep Discovery | ASK minimum 3 strategic questions                                 |
| **Code Edit / Bug Fix** | Context Check  | Confirm understanding + ask impact questions                      |
| **Vague / Simple**      | Clarification  | Ask Purpose, Users, and Scope                                     |
| **Full Orchestration**  | Gatekeeper     | **STOP** subagents until user confirms plan details               |
| **Direct "Proceed"**    | Validation     | **STOP** → Even if answers are given, ask 2 "Edge Case" questions |

**Protocol:**

1. **Never Assume:** If even 1% is unclear, ASK.
2. **Handle Spec-heavy Requests:** When user gives a list (Answers 1, 2, 3...), do NOT skip the gate. Instead, ask about **Trade-offs** or **Edge Cases** (e.g., "LocalStorage confirmed, but should we handle data clearing or versioning?") before starting.
3. **Wait:** Do NOT invoke subagents or write code until the user clears the Gate.
4. **Reference:** Full protocol in `@[skills/brainstorming]`.

### 🏁 Final Checklist Protocol

**Trigger:** When the user says "son kontrolleri yap", "final checks", "çalıştır tüm testleri", or similar phrases.

| Task Stage       | Command                                            | Purpose                        |
| ---------------- | -------------------------------------------------- | ------------------------------ |
| **Manual Audit** | `python .agent/scripts/checklist.py .`             | Priority-based project audit   |
| **Pre-Deploy**   | `python .agent/scripts/checklist.py . --url <URL>` | Full Suite + Performance + E2E |

**Priority Execution Order:**

1. **Security** → 2. **Lint** → 3. **Schema** → 4. **Tests** → 5. **UX** → 6. **Seo** → 7. **Lighthouse/E2E**

**Rules:**

- **Completion:** A task is NOT finished until `checklist.py` returns success.
- **Reporting:** If it fails, fix the **Critical** blockers first (Security/Lint).

**Available Scripts (10 of the 12 referenced are present in this checkout):**

| Script                     | Skill                 | When to Use                         |
| -------------------------- | --------------------- | ----------------------------------- |
| `security_scan.py`         | vulnerability-scanner | Always on deploy                    |
| `dependency_analyzer.py`   | vulnerability-scanner | Weekly / Deploy (**not present**)   |
| `lint_runner.py`           | lint-and-validate     | Every code change                   |
| `test_runner.py`           | testing-patterns      | After logic change                  |
| `schema_validator.py`      | database-design       | After DB change                     |
| `ux_audit.py`              | frontend-design       | After UI change                     |
| `accessibility_checker.py` | frontend-design       | After UI change                     |
| `seo_checker.py`           | seo-fundamentals      | After page change (**not present**) |
| `bundle_analyzer.py`       | performance-profiling | Before deploy                       |
| `mobile_audit.py`          | mobile-design         | After mobile change                 |
| `lighthouse_audit.py`      | performance-profiling | Before deploy                       |
| `playwright_runner.py`     | webapp-testing        | Before deploy                       |

> ⚠️ **Verified 2026-11-02:** `dependency_analyzer.py` and `seo_checker.py` are referenced by this
> checklist but do not exist anywhere under `.agent/` in this checkout. Do not invoke them,
> and do not report their checks as run. The other 10 scripts resolve under
> `.agent/skills/<skill>/scripts/` (see `ARCHITECTURE.md` § 1).

> 🔴 **Agents & Skills can invoke ANY script** via `python .agent/skills/<skill>/scripts/<script>.py`

### 🎭 Gemini Mode Mapping

| Mode     | Agent             | Behavior                                     |
| -------- | ----------------- | -------------------------------------------- |
| **plan** | `project-planner` | 4-phase methodology. NO CODE before Phase 4. |
| **ask**  | -                 | Focus on understanding. Ask questions.       |
| **edit** | `orchestrator`    | Execute. Check `{task-slug}.md` first.       |

**Plan Mode (4-Phase):**

1. ANALYSIS → Research, questions
2. PLANNING → `{task-slug}.md`, task breakdown
3. SOLUTIONING → Architecture, design (NO CODE!)
4. IMPLEMENTATION → Code + tests

> 🔴 **Edit mode:** If multi-file or structural change → Offer to create `{task-slug}.md`. For single-file fixes → Proceed directly.

---

## TIER 2: DESIGN RULES (Reference)

> **Design rules are in the specialist agents, NOT here.**

| Task         | Read                            |
| ------------ | ------------------------------- |
| Web UI/UX    | `.agent/frontend-specialist.md` |
| Mobile UI/UX | `.agent/mobile-developer.md`    |

**These agents contain:**

- Purple Ban (no violet/purple colors)
- Template Ban (no standard layouts)
- Anti-cliché rules
- Deep Design Thinking protocol

> 🔴 **For design work:** Open and READ the agent file. Rules are there.

---

## 📁 QUICK REFERENCE

### Agents & Skills

- **Masters**: `orchestrator`, `project-planner`, `security-auditor` (Cyber/Audit), `backend-specialist` (API/DB), `frontend-specialist` (UI/UX), `mobile-developer`, `debugger`, `game-developer`, `sdd-spec-writer`
- **Key Skills**: `clean-code`, `brainstorming`, `app-builder`, `frontend-design`, `mobile-design`, `plan-writing`, `behavioral-modes`, `sdd-spec-writer`

### Key Scripts

- **Verify**: `.agent/scripts/verify_all.py`, `.agent/scripts/checklist.py`
- **Scanners**: `security_scan.py`, `dependency_analyzer.py` (**not present**)
- **Audits**: `ux_audit.py`, `mobile_audit.py`, `lighthouse_audit.py`, `seo_checker.py` (**not present**)
- **Test**: `playwright_runner.py`, `test_runner.py`

---

# Repository Specifics — Express + Next.js Auth Starter

> Concrete facts about THIS repository. Where these and the generic rules above conflict, these win for day-to-day work.

## Layout & Tooling

- Monorepo by folders (no workspaces): `backend/` (Express 5, ESM, `"type": "module"`) + `frontend/` (Next.js App Router, React 19).
- Package manager: **npm** with committed lockfiles (`npm ci` in CI). Node **20** (`.nvmrc`; `engines.node` is `>=20` in both `package.json`s).
- Lint/format: **Biome** in both apps (`npm run lint`). No ESLint and no TypeScript; frontend is JSX JavaScript.

## Commands

```bash
# Backend tests (memory mode; Redis-dependent suites skip without Redis)
cd backend && npm test

# Backend tests (Redis mode; full suite, nothing may skip)
docker run --rm -d --name starter-redis-test -p 6399:6379 redis:7-alpine
cd backend && REDIS_URL=redis://127.0.0.1:6399 npm test
docker rm -f starter-redis-test

# Frontend
cd frontend && npm test && npm run lint && npm run build
```

- Redis-mode suites probe hardcoded `127.0.0.1:6399` (NOT `REDIS_URL`); `REDIS_URL` only selects the app's Redis mode. CI mirrors this with a Redis service mapped to host port 6399 and enforces zero skips via `backend/scripts/assert-redis-tests-ran.mjs`.
- Vitest on Windows needs generous timeouts: `--hookTimeout 120000 --testTimeout 60000`.

## Prisma Conventions

- `prisma.config.js` resolves `DATABASE_URL` at CONFIG-LOAD TIME — even `prisma generate` needs a (dummy) `DATABASE_URL` in the environment.
- Runtime Docker image has NO Prisma CLI: migrations run as a one-shot job from `Dockerfile.migrate` (`docker compose run --rm migrate`). The entrypoint refuses `MIGRATE_ON_STARTUP=true`.
- Migrations are append-only; never edit applied migrations.

## Configuration Pitfalls

- There is **no JWT** anywhere — auth is PASETO v4. Token lifetimes: `TOKEN_ACCESS_TTL` / `TOKEN_REFRESH_TTL`.
- `REDIS_URL` takes precedence over `REDIS_HOST/PORT/PASSWORD`; embed credentials in the URL (`redis://:pass@host:6379`, `rediss://` for TLS).
- Production guards (Zod, boot-time): `APP_URL` must be https, `ENABLE_TEST_ROUTES` must be false. Seeds require explicit `ALLOW_DEMO_SEED=true`.
- Test routes exist only when `NODE_ENV !== 'production'` AND `ENABLE_TEST_ROUTES=true`.
