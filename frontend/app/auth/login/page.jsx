import { SpaceSwitch, StudentModeSwitch } from "@/components/auth/SpaceSwitch";
import { WebsiteLayout } from "@/components/layout/WebsiteLayout";
import { normalizeSpace, normalizeStudentMode } from "@/lib/auth/spaces";
import StudentAccessClient from "../student/StudentAccessClient";
import UserLoginClient from "./UserLoginClient";

export async function generateMetadata() {
  return {
    title: `Sign in`,
    description: `Sign in to the Student Space or the Teacher Space.`,
  };
}

/**
 * The Student Space navigation, shared by both of its modes.
 *
 * The space row and the mode row belong together — a visitor who picked the
 * wrong space should be able to correct it, and a student in the wrong half of
 * their own lifecycle should be able to switch without leaving the page.
 */
function StudentNav({ mode }) {
  return (
    <div className="space-y-2">
      <SpaceSwitch active="student" />
      <StudentModeSwitch mode={mode} />
    </div>
  );
}

/**
 * Sign-in is a public website page (Turn 314): the navbar, the single `<main>`
 * and the footer come from `WebsiteLayout`, and the form sits in the normal
 * website content area.
 *
 * No session is read here because `proxy.js` sends an active session to its own
 * workspace before this route renders, so this page is always anonymous.
 *
 * ## `?space=` and `&mode=`
 *
 * One route, four surfaces, all reachable by URL:
 *
 * ```
 * /auth/login                          Teacher Space — email + password
 * /auth/login?space=teacher            same, explicit
 * /auth/login?space=student            Student Space — first-time setup
 * /auth/login?space=student&mode=password   Student Space — email + password
 * ```
 *
 * Both parameters are read on the server, so every one of those is shareable,
 * survives a refresh and is undone by the back button. The client never reads
 * the URL itself.
 *
 * ## Why the page chooses the surface
 *
 * It has both parameters in hand, so it can pick the component instead of nesting
 * one surface inside another — each token-specific client brings its own
 * `AuthShell`, and nesting would put two columns on the page.
 */
export default async function UserLoginPage({ searchParams } = {}) {
  const params = (await searchParams) ?? {};
  const space = normalizeSpace(params.space);
  const mode = normalizeStudentMode(params.mode);

  if (space === "student") {
    return (
      <WebsiteLayout>
        {mode === "password" ? (
          // The ordinary email/password form, reused whole so that MFA, the
          // remember-me cookie, CSRF and the rate-limited backend path behave
          // exactly as they do for a teacher. It is told which space it is in so
          // the backend can refuse a non-student account.
          <UserLoginClient
            space="student"
            lead={<StudentNav mode="password" />}
          />
        ) : (
          // The first-time flow: student number + temporary password, then the
          // mandatory setup. Unchanged; it already owns that entire sequence.
          <StudentAccessClient lead={<StudentNav mode="setup" />} />
        )}
      </WebsiteLayout>
    );
  }

  return (
    <WebsiteLayout>
      <UserLoginClient
        space="teacher"
        lead={<SpaceSwitch active="teacher" />}
      />
    </WebsiteLayout>
  );
}
