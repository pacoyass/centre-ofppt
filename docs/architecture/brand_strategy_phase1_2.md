# Brand Strategy & Naming — Phase 1.2

**Status:** Draft for owner approval — **no implementation, no rename**
**Date:** 2026-11-03
**Product:** academic platform for a professor of **Réseaux Informatiques** and his students
**Constraints:** light/dark themes frozen; no source, identifier, palette or theme changed.

---

## A. Product context (evidence-based)

### A.1 What exists today

| Layer | Reality |
| --- | --- |
| Data model | 24 Prisma models, all identity/security/notification/integration: `User`, `Profile`, `UserDevice`, `Account`, `RefreshToken`, `BlacklistedToken`, `PasswordResetToken`, `VerificationToken`, `MfaRecoveryCode`, `Authenticator`, `PushSubscription`, `UserRole`, `UserRoleAssignment`, `Permission`, `RolePermission`, `AuditLog`, `ActivityLog`, `Webhook`, `WebhookLog`, `ApiKey`, `Subscription`, `TeamInvitation`, `Notification`, `SecurityBlacklist` |
| Routes | `/`, auth flows, `/account/**`, `/teacher/**`, `/admin/**`, `/superadmin/**`, notifications, preferences, export, delete. **No** `/course`, `/class`, `/assessment`, `/grade`, `/exam` route |
| Capabilities | role-based accounts (Superadmin/Admin/Teacher/User), TOTP MFA, WebAuthn passkeys, Google sign-in, session and device listing + revocation, audit log, activity log, invitations, webhooks, API keys, PASETO v4 tokens, hashed refresh tokens, notifications |
| Academic features | **none** — no course, class, assignment, grade, exam, attendance or learning-analytics model or route. The teacher page states this explicitly |

### A.2 Intended context

A professor teaching Computer Networks uses it to run his academic work; his students use it as part of their learning. The platform may later serve other technical subjects.

### A.3 Where the brand sits

The brand must be **academic and technical**, not authentication-software branding — even though authentication is what is built today. The honest position is: *a secure academic workspace, today for networks, built to carry more.* Academic ambition may be described **as planned**, never as shipped.

---

## B. Naming exploration (15 candidates)

Scores are 1–5 on the criteria in §C.1.

### Direction A — network-related

**1. Topos** — Greek *topos* (place); the root of "topology".
Network link: topology is the study of how a network is shaped; "topos" is the place where nodes sit.
Professor/student: a place of learning, shared by both.
Pronunciation: FR toh-POSS · EN TOH-poss · MA toh-POSS.
Strengths: academic, short, no telecom flavour, strong topology mark potential.
Drawbacks: also a literary term ("commonplace"); existing small apps.
Scalability: high — a "place" fits any subject.
Total: 38.

**2. Nodus** — Latin *nodus* (knot, node).
Network link: a node is a network's fundamental unit; a "knot" is where links meet.
Professor/student: a meeting point between professor and students.
Pronunciation: FR no-DUSS · EN NOH-dus · MA no-DOOS.
Strengths: precise, technical, short, distinctive mark (knot of two lines). Drawbacks: reads slightly medical/latin; an existing open-source research app and SDK use it. Scalability: medium-high. Total: 33.

**3. Arête** — French for "edge" (graph theory) and mountain ridge; Greek *aretē* = excellence.
Network link: an edge is what connects two nodes — literally a link.
Professor/student: the connection between them; also academic excellence.
Pronunciation: FR ah-RET · EN ah-RAY-tay · MA ah-RET.
Strengths: double meaning (edge + excellence), highly distinctive in this category.
Drawbacks: the accent is often dropped ("arete"), causing mispronunciation; several companies named Arete. Scalability: medium. Total: 32.

**4. Liaison** — French *liaison* (link, connection); also a network link.
Network link: "liaison" is the standard French networking word for a link.
Professor/student: the link between professor and student is the product's core relationship.
Pronunciation: FR lee-eh-ZON · EN lee-AY-zon · MA lee-ah-ZON.
Strengths: immediately meaningful in French; strong symbol (two anchors joined by a route).
Drawbacks: in English "liaison" also means an illicit relationship — unacceptable risk for a professor/student product; an established US education-admissions company is called Liaison. Scalability: medium. Total: 29.

**5. Passerelle** — French "gateway, footbridge".
Network link: a gateway is a network device; a bridge connects two networks.
Professor/student: a bridge between school and professional life.
Pronunciation: FR pass-REL · EN pass-er-ELL · MA pass-REL.
Strengths: warm, familiar, strong metaphor. Drawbacks: long; widely used in French education (admissions platforms). Scalability: medium. Total: 29.

**6. Sommet** — French "summit"; also a graph vertex.
Network link: a vertex is a node in a graph.
Professor/student: reaching the summit = academic achievement.
Pronunciation: FR so-MEH · EN so-MAY · MA so-MET.
Strengths: aspirational, short. Drawbacks: an established education group is called Sommet Education; generic in French. Scalability: high. Total: 27.

**7. Tracé** — French "route, line drawn".
Network link: routing/trace of packets; "traceroute".
Professor/student: the path a student follows.
Pronunciation: FR trah-SAY · EN trah-SAY · MA tra-SE.
Strengths: elegant, evokes paths and records. Drawbacks: accent handling; less distinctive. Scalability: medium. Total: 27.

**8. Maillon** — French "link in a chain".
Network link: a link in a chain; connectivity.
Professor/student: each student is a link in a cohort.
Pronunciation: FR mah-YON · EN my-YON · MA may-YON.
Strengths: warm, human. Drawbacks: small-scale connotation ("a link", not a platform); hard for non-French speakers. Scalability: medium. Total: 25.

### Direction B — independent academic/technical

**9. Studia** — Latin plural of *studium* (studies, eagerness).
Network link: indirect — a place of study rather than a network term.
Professor/student: scholarly, neutral to both.
Pronunciation: FR stoo-DYA · EN STOO-dee-ah · MA stu-DYA.
Strengths: academic, elegant, scalable, strong editorial mark. Drawbacks: existing education apps (Turkish exam prep, Japanese courses) use it. Scalability: high. Total: 31.

**10. Cursus** — Latin/French "course of study".
Network link: none (strength for scalability, weakness for the network brief).
Professor/student: the shared academic path.
Pronunciation: FR kur-SUSS · EN KUR-sus · MA kur-SOOS.
Strengths: immediately understood in Morocco, mature, professional. Drawbacks: generic; a company already uses it. Scalability: high. Total: 30.

**11. Qalam** — Arabic "pen".
Network link: none; the instrument of academic work.
Professor/student: the tool both use.
Pronunciation: FR ka-LAM · EN KAH-lam · MA qa-LAM.
Strengths: culturally rooted, distinctive, beautiful mark potential. Drawbacks: also a publisher; implies writing rather than a platform. Scalability: high. Total: 29.

**12. Praxis** — Greek "practice, application".
Network link: applied practice (labs, configurations).
Professor/student: vocational, applied learning.
Pronunciation: FR prak-SEESS · EN PRAK-sis · MA prak-SEES.
Strengths: professional, serious. Drawbacks: heavily used in consulting/edtech; implies practice not records. Scalability: high. Total: 28.

**13. Sanad** — Arabic "support, backing".
Network link: a supporting link.
Professor/student: support for the learner.
Pronunciation: FR sa-NAD · EN sah-NAD · MA sa-NAD.
Strengths: warm, local, human. Drawbacks: common word; may read as an NGO. Scalability: high. Total: 27.

**14. Repère** — French "landmark, reference point".
Network link: coordinate/reference in a topology.
Professor/student: points of reference in a course.
Pronunciation: FR ruh-PAIR · EN reh-PAIR · MA re-PER.
Strengths: structural, academic. Drawbacks: accent; less memorable. Scalability: high. Total: 27.

**15. Jalon** — French "milestone, marker".
Network link: a marker on a route.
Professor/student: milestones of progress.
Pronunciation: FR zhah-LON · EN JAY-lon · MA ja-LON.
Strengths: progression metaphor. Drawbacks: implies tracking features that do not exist. Scalability: high. Total: 26.

---

## C. Evaluation and shortlist

### C.1 Comparison matrix

| # | Name | Academic credibility | Network relation | Memorability | Pronunciation | Distinctiveness | Platform fit | Scalability | Visual potential | **Total** |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | **Topos** | 5 | 5 | 4 | 4 | 5 | 5 | 5 | 5 | **38** |
| 2 | Nodus | 4 | 5 | 4 | 4 | 4 | 4 | 4 | 4 | 33 |
| 3 | Arête | 5 | 4 | 4 | 3 | 5 | 3 | 4 | 4 | 32 |
| 4 | Studia | 5 | 1 | 4 | 4 | 4 | 4 | 5 | 4 | 31 |
| 5 | Cursus | 5 | 1 | 4 | 5 | 2 | 4 | 5 | 4 | 30 |
| 6 | Liaison | 4 | 5 | 3 | 4 | 2 | 4 | 4 | 3 | 29 |
| 7 | Passerelle | 4 | 5 | 3 | 3 | 3 | 4 | 4 | 3 | 29 |
| 8 | Qalam | 4 | 1 | 4 | 3 | 5 | 3 | 4 | 5 | 29 |
| 9 | Praxis | 4 | 2 | 4 | 4 | 3 | 4 | 4 | 3 | 28 |
| 10 | Sommet | 4 | 3 | 3 | 4 | 2 | 4 | 4 | 3 | 27 |
| 11 | Tracé | 4 | 3 | 3 | 3 | 3 | 3 | 4 | 4 | 27 |
| 12 | Sanad | 4 | 1 | 4 | 4 | 4 | 3 | 4 | 3 | 27 |
| 13 | Repère | 4 | 2 | 3 | 4 | 3 | 4 | 4 | 3 | 27 |
| 14 | Jalon | 4 | 2 | 3 | 4 | 3 | 3 | 4 | 3 | 26 |
| 15 | Maillon | 4 | 3 | 3 | 3 | 3 | 3 | 3 | 3 | 25 |

### C.2 Shortlist (five)

**Topos · Nodus · Arête · Studia · Cursus**

### C.3 Top three, with full brand treatment

#### 1. TOPOS — recommended

- **Spelling:** `Topos` (sentence case in prose); wordmark set in uppercase as `TOPOS`. Never "Topos." with a full stop, never "TOPOs".
- **Rationale:** topology is the branch of knowledge that defines the professor's subject, and *topos* is the place where learning happens. One word, no telecom or vendor flavour, works in French, English and Moroccan speech, and carries a real visual idea: nodes placed in a bounded space.
- **Positioning statement:** *Topos is the secure academic workspace where a professor and his students manage their accounts, access and record of work — beginning with computer networks.*
- **Taglines:**
  1. *Networks, on the record.*
  2. *Where a network is taught.*
  3. *Structure for teaching, proof for learning.*
- **Homepage hero headline:** **"The place where networks are taught."**
  Supporting line: "A secure academic workspace for a professor and his students — accounts, roles, sign-in and an audit trail."
- **Brand description:** Topos is an academic workspace for technical education. It gives a professor and his students their own accounts and roles, passkey or authenticator sign-in, and a clear record of every sensitive action — built for computer-networks teaching, and structured to carry other subjects.

#### 2. NODUS

- **Spelling:** `Nodus` (uppercase `NODUS` in the wordmark).
- **Rationale:** the node is the atomic unit of a network, and a knot is where two things meet — professor and student.
- **Positioning statement:** *Nodus connects a professor's teaching and a student's learning through one secure account.*
- **Taglines:** *Every node counts.* · *Knowledge, connected.* · *The node where learning connects.*
- **Hero headline:** **"Every student is a node. Every course, a network."**
- **Brand description:** Nodus is an academic workspace for technical subjects — accounts, roles and a traceable record of access for a professor and his students.

#### 3. STUDIA

- **Spelling:** `Studia` (uppercase `STUDIA`).
- **Rationale:** Latin for studies; broad, academic and calm — deliberately not network-specific, so it can carry future subjects without renaming.
- **Positioning statement:** *Studia is the academic workspace where a professor and his students keep their access and their record in order.*
- **Taglines:** *Study, in order.* · *A place for serious study.* · *The academic workspace.*
- **Hero headline:** **"A serious place to study."**
- **Brand description:** Studia gives a professor and his students one secure academic account: roles, sign-in, sessions and an audit trail.

> **No final name is selected here.** The recommendation is Topos, subject to the owner's approval and a proper availability check.

---

## D. Visual identity exploration (Stitch)

**Project:** `projects/5697813007060002662` — "Brand Exploration — Réseaux Academic Platform"
No homepage was redesigned; two identity specimens were generated and **visually inspected**.

| Board | Screen | Inspected |
| --- | --- | --- |
| TOPOS — light editorial manual | `screens/b07eb2f1806b4033aac99c7b52229d5e` | ✅ slices 1–2 (wordmark, construction, symbol states) |
| LIAISON — dark technical spec sheet | `screens/a04c74135fd04f439af6db6d0fd26bd2` | ✅ slice 2 (symbol states, topology glyph legend) |

Retrieval method (same as Phase 1.1): `stitch.download_file` → base64 → local PNG decode → sliced crops → opened as images. Crops live in `default-workspace/stitch_screens/BRAND_*.png` (outside the repo).

### D.1 Concept 1 — "Topology sheet" (TOPOS)

Paper-manual aesthetic. A large grotesque wordmark on warm paper with mono annotations; a construction
zone where the letter **O** is drawn as an acyclic graph (3 nodes, 2 orthogonal edges, one crimson
destination node) with kerning and cap-height annotations; a symbol built from **three square nodes and
two Manhattan-routed lines inside a thin square frame**, shown at 72/40/16 px on paper, ink and crimson;
a bottom strip with type specimen, a routing/forwarding table and four flat swatches (paper, ink,
hairline, crimson). It is precise and academic, and it uses the existing crimson as a *signal* rather
than a brand colour.

### D.2 Concept 2 — "Link states" (LIAISON)

Dark graphite operations manual. Wordmark in a wide, letter-spaced grotesque; a symbol of two thin
vertical anchors (professor / student) joined by one 4px routed path with a right-angle bend and a
square meeting node, shown in three states — *idle* (grey), *active* (crimson), *resolved* (off-white);
a legend of six topology glyphs — node, edge, hop, convergence, loop, path — each with a mono label and
French caption; a four-swatch bar; and a single-colour knockout of the mark on solid crimson.

### D.3 What the two concepts establish

- Neither uses a Wi-Fi arc, globe, circuit trace, random dot cloud or stock hardware photo.
- Both express **topology** — placed nodes and routed links — as the brand's geometric language.
- Both make **crimson a signal**, which is how it should coexist with the existing theme: one accent
  node among an otherwise ink-and-paper system.
- The TypeScript pairing is consistent: a tight grotesque for names and headings, a mono for data,
  addresses, timestamps and annotations.

### D.4 Limitations

- Stitch produced *specimen sheets*, not final logo files; the marks are illustrative and would need
  vector redrawing by a designer before any use.
- Only two boards were generated; no test of the mark at favicon/application-icon scale in a real UI.
- No dark-mode UI application was explored (the dark board is a print specimen, not the app theme).

---

## E. Positioning and messaging

**Category line:** academic workspace for technical education.

**Positioning statement (recommended):**
> Topos is the secure academic workspace where a professor and his students manage their accounts,
> access and record of work — beginning with computer networks.

**Tagline options:** *Networks, on the record.* · *Where a network is taught.* · *Structure for teaching, proof for learning.*

**Homepage hero (truthful):**
> **The place where networks are taught.**
> A secure academic workspace for a professor and his students: role-based accounts, passkey or
> authenticator sign-in, sessions you can see and revoke, and an audit trail of every sensitive action.

**Vision line (must be labelled as planned if used at all):** "Built for the way a networks course is
assessed — extended later to other technical subjects." *No assessment feature exists today; this
sentence may only appear in a clearly marked "planned" context.*

**What the brand must not say:** courses, assignments, grading, exams, class management, learning
analytics, certifications, accreditation, institutional affiliation, uptime, customer numbers.

---

## F. Availability research (preliminary, non-legal)

Public web search only; **no trademark, domain or company register was queried; nothing was registered
or contacted.** Findings are indications, not clearance.

| Candidate | Public findings | Risk |
| --- | --- | --- |
| **Topos** | "Topos" listed on Product Hunt; "Topos: AI Memory Palace" mobile app; "ToposText" classics app | Moderate — small apps, one learning-adjacent; no institutional assessment platform found |
| Nodus | "Nodus App / nodus research" and `nodus-sdk` on PyPI | Moderate — developer tools namespace |
| Arête | "Arete Healthcare Services", "West Arete" consultancy, French company ARETE | Moderate — generic in several sectors |
| Studia | Turkish exam-prep app "Studia"; Japanese online-course app "Studia" | **High** — direct education-app conflicts |
| Cursus | Company page "Cursus" | Moderate — generic word, weak distinctiveness |

Sources: [Product Hunt — Topos](https://www.producthunt.com/p/topos/topos) ·
[Topos: AI Memory Palace](https://foxdata.cn/app-marketing-analytics/6758406420/as/US/topos-ai-memory-palace/) ·
[Nodus research app](https://nodusresearch.com/app/) · [nodus-sdk](https://pypi.org/project/nodus-sdk/) ·
[Arete Healthcare](https://aretehs.com/) · [West Arete](https://uknowledge.uky.edu/cgi/viewcontent.cgi?article=1015&context=research_events2) ·
[Studia (Google Play)](https://play.google.com/store/apps/details?id=cozgonder.com) ·
[Studia (App Store)](https://apps.apple.com/jp/app/studia/id6794709681) ·
[Cursus (LinkedIn)](https://www.linkedin.com/company/cursus-ae) ·
[Liaison Edu](https://help.liaisonedu.com/Liaison_Release_Notes/2025_Release_Notes/Release_08) ·
[Passerelle admission](https://grande-ecole.passerelle-esc.com/) ·
[Sommet Education](https://www.sommet-education.com/news/detail/article/sommet-education-unveils-new-step-in-strategic-digital-expansion-with-online-executive-certificates)

**Interpretation:** every short Latin/French word in this space has some prior use. Topos has the
least *direct* collision in institutional assessment software; Studia has the most. A qualified form
("Topos Academic", "Topos Réseaux", a domain such as `topos.school`) is a realistic mitigation.

---

## G. Open decisions

1. **Name** — approve Topos, or choose Nodus / Studia / another candidate. Nothing is final until you say so.
2. **Qualification** — plain "Topos", or a qualified form ("Topos Academic", "Topos Réseaux") to reduce collision risk.
3. **Positioning** — approve the professor-and-his-students framing over "learning institutions".
4. **Tagline** — pick one of the three, or request others.
5. **Network specificity** — should the brand lean explicitly on *Réseaux* (distinctive now, narrowing later) or stay subject-neutral (Studia/Cursus logic)?
6. **Vision language** — may "built for assessment" appear as a clearly labelled planned statement, or must the brand stay strictly on shipped capability?
7. **Visual direction** — Topology sheet (light, editorial) or Link states (dark, technical), or a hybrid.
8. **Crimson role** — confirm crimson remains a signal accent inside the identity (not the brand's main colour).
9. **Logo production** — the Stitch marks are references; a vector redraw is needed before any use.
10. **Clearance** — do you want a professional trademark/domain search before the name is committed?

---

## H. Integrity statement

**Files created/modified in this phase**

| File | State |
| --- | --- |
| `docs/architecture/brand_strategy_phase1_2.md` | created (this report) |
| `task.md` | phase status only |
| `task-homepage-phase1.md` | phase note appended |

**Confirmed unchanged**

- **Application source:** no file under `frontend/` or `backend/` was modified. No rename of
  `AuthSystem`, no metadata, package or identifier change.
- **Themes:** `app/globals.css`, `theme-provider.jsx`, `theme-toggle.jsx`, `app/layout.js` are
  byte-identical to the recorded baseline (SHA-256 `SAME`).
- **No installs, no migration, no commit, no deploy, no domain/trademark registration, no external
  contact.** Stitch was used to generate two brand specimen boards only; no application asset was
  created or modified.
