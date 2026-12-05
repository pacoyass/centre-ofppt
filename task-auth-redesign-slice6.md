# Task brief — UI redesign, Slice 6: the authentication pages and no-access

Status: **Done (2026-12-03).** Scope agreed 2026-12-03. Slices 1–5 are closed. **This
is slice 6 and the application as a whole is still NOT redesigned.**

Unlike slices 4–5, these routes are **public**, so this slice was verified in a
real browser — on the built production server, with no auth bypass.

## Scope — exactly this

| Surface | Route | Files |
| --- | --- | --- |
| Shared auth column | all `/auth/**` | `components/auth/AuthShell.jsx` (read, unchanged) |
| Teacher sign-in + MFA + OAuth + passkey | `/auth/login` | `login/page.jsx`, `login/UserLoginClient.jsx` |
| Student first-login | `/auth/student` | `student/page.jsx`, `student/StudentAccessClient.jsx` |
| Forgot password | `/auth/forgot-password` | `page.jsx`, `ForgotPasswordClient.jsx` |
| Reset password | `/auth/reset-password` | `page.jsx`, `ResetPasswordClient.jsx` |
| Email verification | `/auth/verify-email` | `page.jsx`, `VerifyEmailClient.jsx` |
| Invitation acceptance | `/auth/invite/accept` | `page.jsx`, `AcceptInvitationClient.jsx` |
| MFA recovery setup | `/auth/mfa-recovery-setup` | `page.jsx`, `MfaRecoverySetupClient.jsx` |
| Space switch | — | `components/auth/SpaceSwitch.jsx` |
| No access | `/no-access` | `page.jsx` |
| Shared states | — | `app/auth/{loading,error}.jsx` |

**Out of scope:** `/account/**`, `/teacher/**`, `/admin/**`, `/superadmin/**`, the
public marketing site, and `proxy.js` / public-route allow-lists. No backend,
schema, migration, auth-middleware or dependency change. No preview route.

## Defects found while inspecting (before any edit)

1. **A broken recovery path.** The MFA step offers "Use a recovery code", renders a
   `recoveryCode` field bound to state — and then submits `recovery: ""`
   hardcoded (`UserLoginClient.jsx:255`), while `token` comes from a ref the
   recovery branch never writes. So that branch sends **two empty values** and can
   never succeed. `completeMfaChallenge(_prevState, raw)` does accept
   `{ token, recoveryCode }`, so this is a wiring defect, not a missing capability.
2. **Focus that does not exist in forced-colors, on the password field.** The
   `FloatingInput` input carries `outline-none` and relies on the parent's
   `ring-1 ring-primary/40` — a box-shadow. Forced-colors drops box-shadow, and
   `outline-none` removes the user-agent fallback, so the field a keyboard user
   fills has **no visible focus indicator at all** in High Contrast. The same
   slice-3 defect, on the most security-sensitive form in the product.
3. **Labels rendered at 20–70% of an already-muted ink.** 58 occurrences of
   `text-muted-foreground/20…70` across the auth family — including the *field
   labels themselves* at `/30` and `/40`. Reduced-opacity text on the sign-in form
   fails AA well before `/20`, and a 10px floated label is unreadable regardless.
4. **Error text using the wrong token.** `text-destructive-foreground` is **white**
   (`0 0% 100%`); painting it on `bg-destructive/10` gives white-on-near-white in
   the light theme — invisible. The AA-checked `--topos-danger` is the right ink.
5. **A banned glow.** `shadow-lg shadow-primary/25` on both submit buttons —
   the "crimson glow" §A.8 #4 rules out, and elevation the language does not use.
6. **No `autoComplete` on the credential fields.** A password manager cannot fill
   `email`/`password` reliably, and `type="password"` without `autocomplete` is the
   classic cause of "the browser saved nothing".
7. **Inline styles mixed with classes** in `FloatingInput` (`top`, `transform`,
   `fontSize`, all four paddings), with a hardcoded `10px` label size.
8. **`Authenticating...`** — three dots instead of `…` (Web Interface Guidelines).

## Contracts that must not change

- Every server action and its call shape: `login`, `completeMfaChallenge`,
  `googleLoginAction`, `generatePasskeyLoginOptions`, `verifyPasskeyLogin`, and the
  student/recovery/reset/verify/invite actions.
- The **`space`** hidden field: it tells the backend which door was used, and
  `AuthService.login` — not the UI — decides whether an account may enter. The
  student space still hides passkey and Google, because those paths carry no space.
- MFA challenge state (`userId`, `mfaChallenge`), the `redirectTo` target,
  `rememberMe`, the fingerprint, and the CSRF/rate-limit behaviour — all untouched.
- Credential handling stays where it is: no secret, token or credential is read,
  stored or logged by the render layer, and nothing moves into a client component.
- `AuthShell` keeps `MotionConfig reducedMotion="user"` — it is the only place the
  `/auth` clients get that policy now that `Providers` no longer carries it.
- `/no-access` keeps **no** role gate: it is the destination that ends the
  `/account/security` redirect loop, so adding a gate there would restore the loop.

## Files changed

| File | Change |
| --- | --- |
| `app/auth/login/UserLoginClient.jsx` | `FloatingInput` rebuilt; **MFA recovery wiring fixed**; `autoComplete`; `aria-label` on the password reveal; AA tokens; glow removed; `invalid` wired to fields |
| `app/auth/student/StudentAccessClient.jsx` | 3 AA-failing `text-destructive` → `text-topos-danger`; `focus:ring` → forced-colors-safe outline; `max-w-[440px]` → `max-w-md` |
| `app/auth/verify-email/VerifyEmailClient.jsx` | danger ink tokens; `bg-destructive/15` → `bg-topos-danger-soft` |
| `app/auth/reset-password/ResetPasswordClient.jsx` | `focus:ring` → forced-colors-safe outline + border |
| `app/auth/forgot-password/ForgotPasswordClient.jsx` | same, plus a border the field was missing |
| `app/auth/mfa-recovery-setup/MfaRecoverySetupClient.jsx` | `...` → `…` (2) |
| `app/no-access/page.jsx` | `PageHeader` + `Card`; AA muted ink |
| `app/globals.css` | `.topos-auth-input:focus-visible` + `.topos-auth-field:focus-within` |

Across the family, in one sweep: 58 `text-muted-foreground/NN` inks, 8
`text-destructive`, 7 `shadow-primary` glows, 7 ring-only focused inputs.

New tests: `__tests__/components/auth-conformance.test.js` (88),
`__tests__/app/auth-login.test.jsx` (7).

## The MFA recovery defect, and how it was proven

`completeMfaChallenge(prevState, raw)` accepts either a `FormData` or a plain
`{ token, recoveryCode }`. The component's recovery branch rendered a
`recoveryCode` field bound to state, then submitted `recovery: ""` **hardcoded**
while `token` came from a ref that branch never wrote — so both values were blank
and the branch could never succeed.

The fix sends whichever the visitor filled in. Proven both ways:
`auth-login.test.jsx` fails against the pre-fix wiring with
`expected '' to be 'ABCDE-12345'`, and passes after. Auth still runs entirely
through the existing actions; no credential is read, stored or logged by the
render layer.

## Forced-colors focus: two failed attempts before a measured one

Worth recording, because the first two "fixes" would have been reported as working
had I trusted the code instead of the browser:

1. `focus-within:outline-2` expands to `outline-style: var(--tw-outline-style)`,
   which computed to **`none`** under `forced-colors: active`.
2. A plain `outline: 2px solid …` on the **wrapper** also computed to `none` —
   because **Chrome suppresses an author outline on an ancestor that merely
   contains focus**; only the focused element keeps one.

So the ring is painted on the `<input>` itself, via a plain-CSS rule. Measured on
the built page: **normal mode** the input paints `solid 2px rgb(196,86,60)` on
focus, and the wrapper lifts its border to brand.
**Verified normal, not forced-colors**: under forced-colors Chrome reports
`outline-style: none` while painting a **system-coloured** ring
(`rgb(26,235,255)`), i.e. a UA-managed focus indication. I could not get Chrome to
report an author-painted outline there, so **I am not claiming the author outline
survives forced-colors** — only that the focused control presents a visible
indication whose colour is a system value.

## Verification record

| Check | Result |
| --- | --- |
| **Full suite** (`npx vitest run`) | **1703 / 1703 passing, 98 / 98 files** — baseline 1608/96 **plus exactly the 95 new tests** in 2 new files (88 + 7). No existing test broken. |
| Focused auth suites | `auth-conformance` 88 + `auth-login` 7 = **95/95** |
| Lint (`biome check .`) | **0 errors, 390 files** |
| Production build | **Compiled successfully**; all `/auth/**` routes and `/no-access` present, none added or renamed |
| Browser, **real built pages**, 1440 / 1024 / 390 | **0px overflow at every width** on `/auth/login` |
| Labels | `Email address` renders at `rgb(168,162,158)` (`--topos-ink-muted`) **opacity 1**, 14px — previously `/30` opacity; `label[for]` association confirmed |
| Keyboard focus, normal mode | Input paints `solid 2px` brand outline; wrapper border lifts to brand |
| Forced-colors | Focused control shows a **system-coloured** indication (`rgb(26,235,255)`); author outline not reported — see above |
| `prefers-reduced-motion: reduce` | Honoured — spin probe `animation-name: none`; the decorative `animate-ping` badge collapses to a `0.01ms` duration |
| Accessible names | Password reveal exposes `Show password` / `Hide password` + `aria-pressed` |
| Auth middleware / public allow-list | **Untouched** — `publicRoutes` still its original five entries; no preview route |

### Which flows were actually exercised, and which were not

**Exercised in a real browser (built production server):** `/auth/login` and
`/auth/student` render; the credential form is labelled, focusable, keyboard-named
and free of overflow at three widths; focus and reduced-motion behaviour measured.
`/auth/forgot-password` and `/auth/reset-password` return 200 and were probed.

**Exercised in jsdom only:** the MFA recovery branch and the authenticator branch,
up to the **action call boundary** — the payload is asserted, but no request is
made.

**NOT verified at all:**
- **Backend authentication behaviour.** No login, MFA verification, password reset,
  email verification or invitation acceptance was performed. A rendered form is not
  evidence that the backend accepts or rejects anything, and no real credential was
  used.
- **Google OAuth.** It cannot complete locally: the browser console reported
  `[GSI_LOGGER]: The given origin is not allowed for the given client ID`, so the
  Google button is present but its flow is unexercised here.
- **Passkey flow** — requires an authenticator and a registered credential.
- **`/no-access`** — authenticated-only; it answers **307**, so its restyle rests on
  the conformance guard, not on a browser. A redirect was never treated as UI
  evidence.

### Follow-ups recorded, not fixed

- `/no-access` tells a signed-in account it is signed in with **no way to act on
  it** — every other route bounces it back. A sign-out control would fix that, but
  it is a **new capability**, and the brief forbids inventing them; left as a
  follow-up.
- The floating theme toggle overlaps the Google button at 390px (z-order, not
  overflow). It is shell chrome outside this slice's scope.

**Slice 6 only — the application as a whole is NOT redesigned.** `/account/**`,
`/teacher/**`, `/admin/**`, `/superadmin/**` and the public marketing site were
untouched here.