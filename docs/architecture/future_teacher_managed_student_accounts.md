# Future Requirement — Teacher-Managed Student Accounts

**Status:** Documented requirement only. **Not implemented.** No schema, API or UI exists for it.
**Recorded:** 2026-11-03 (Phase 2.1) · **Owner approval required before any implementation.**

## Product decision

TOPOS is a dedicated academic platform for one professor and his students. **Public
self-registration is not part of the product.** Accounts are issued, not claimed.

## Required workflow (to be designed and approved later)

1. **No public self-registration.** A student never creates an account; the signup path is not part
   of the product experience. (Phase 2.1 removed every public entry point from the interface; the
   existing `/auth/register` endpoint and `/auth/signup` route are untouched and still technically
   reachable — closing them is a separate, approved authentication task.)
2. **The teacher adds a student to a class.** The teacher performs this inside their workspace, in
   the context of a specific class/group.
3. **The platform creates the student's credentials.** Account creation is a consequence of the
   teacher's action, not of student input.
4. **Credentials are delivered or made available securely.** The mechanism is **undecided** and must
   not be invented here. Open candidates to evaluate during the authentication design review:
   one-time invite link with a short expiry, platform-generated temporary password shown once to the
   teacher, or email invitation. Whichever is chosen must avoid plaintext storage, must be
   single-use or expiring, and must never be logged.
5. **The student signs in with those credentials.** The student's first session must lead them into
   the student workspace with the role the teacher assigned.
6. **First-login password change (conditional).** If a temporary-password approach is adopted, the
   student must be forced to set a new password (or a passkey) before reaching any workspace
   content. This depends on the existing session/MFA architecture and must be reviewed first.

## Explicitly out of scope until approved

Class and student data models, Prisma schema and migrations, teacher-side account management UI,
credential-delivery implementation, forced password-change enforcement, and any change to the
registration endpoint or existing authentication behaviour.

## Dependencies to resolve before implementation

- A class/group model and the teacher's authority over it (does not exist today — the teacher
  workspace currently covers account security only).
- A decision on credential delivery and its security properties.
- Confirmation that the existing session/role model can express "student of this class" without
  weakening the current account-isolation guarantees.

## Dependency after Phase 3 (2026-11-03)

Public registration is gone: `/auth/signup` permanently redirects and `POST /auth/register` returns 404.
That makes the teacher-managed workflow the **only** planned route to a student account, and it also
means no internal provisioning path exists today:

- invitations assign roles to accounts that already exist;
- the only current ways an account can appear are OAuth first sign-in (public — flagged for a decision)
  and the dev-only test routes.

Any future implementation must therefore add an authorised provisioning operation (teacher-scoped) plus
a secure credential hand-off, and must decide what happens to the OAuth auto-provisioning path so the
two policies do not contradict each other.
