import { SpaceSwitch, StudentModeSwitch } from "@/components/auth/SpaceSwitch";
import { WebsiteLayout } from "@/components/layout/WebsiteLayout";
import StudentAccessClient from "./StudentAccessClient";

export async function generateMetadata() {
  return {
    title: `Student sign-in`,
    description: `Sign in with your student number and complete your account setup.`,
  };
}

/**
 * Student first sign-in is a public website page (Turn 314) and renders inside
 * the same website frame as the other entry points. `proxy.js` redirects an
 * active session away from this route, so no session is read.
 *
 * This stays the canonical first-time address — it is what the credential email
 * and older links point at. It now carries the same space and mode navigation as
 * `/auth/login?space=student`, including the way across to the permanent-password
 * mode once setup is done, so a settled student who follows an old link is not
 * stranded on a temporary-credential form they can no longer satisfy.
 */
export default async function StudentAccessPage() {
  return (
    <WebsiteLayout>
      <StudentAccessClient
        lead={
          <div className="space-y-2">
            <SpaceSwitch active="student" />
            <StudentModeSwitch mode="setup" />
          </div>
        }
      />
    </WebsiteLayout>
  );
}
