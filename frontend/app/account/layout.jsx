import { redirect } from "next/navigation";
import { fetchUser } from "@/actions/auth-queries";
import WorkspaceShell from "@/components/layout/WorkspaceShell";
import { ROLES, requireRole } from "@/lib/auth/roles";
import { getAvailableWorkspaces } from "@/lib/workspaces/workspaces";

/**
 * UI Phase 1: the trainee surface. There is no STUDENT role in the product
 * yet, so the existing USER account area is rendered through the student
 * workspace shell. When a STUDENT domain lands, only this mapping changes —
 * the shell and the guards stay the same.
 *
 * Horizontal navigation only: the console shell is never imported here.
 *
 * ## The first entry is called "Profile" because that is what it opens
 *
 * It used to say "Overview", and `/account` renders the profile editor — name,
 * avatar, and the delete-account panel. A nav entry that promises an overview
 * and delivers a settings form makes the reader hunt for the page they thought
 * they had opened. The label now matches the destination; the destination was
 * not invented, it already existed.
 */
export const STUDENT_NAV = [
  {
    group: "Trainee",
    items: [
      { label: "Assessments", href: "/account/assessments" },
      { label: "Profile", href: "/account" },
      { label: "Security", href: "/account/security" },
      { label: "Notifications", href: "/account/notifications" },
      { label: "Preferences", href: "/account/preferences" },
    ],
  },
];

export const STUDENT_ACCOUNT_MENU = [
  { label: "Profile", href: "/account" },
  { label: "Security", href: "/account/security" },
  { label: "Email preferences", href: "/account/preferences" },
  { label: "Notifications", href: "/account/notifications" },
  { label: "Data export", href: "/account/export" },
  { label: "Delete account", href: "/account/delete" },
];

export const metadata = {
  // "Identity Center" was the starter template's name for this area and it had
  // leaked into every student page title. The workspace is called what the
  // shell calls it.
  title: { template: "%s | Student Area", default: "Student Area" },
  description: "Your assessments, results and appeals.",
};

export default async function AccountLayout({ children }) {
  const user = await fetchUser();
  const gate = requireRole(user, [ROLES.USER]);
  if (gate) redirect(gate.redirect);

  return (
    <WorkspaceShell
      navItems={STUDENT_NAV}
      accountMenu={STUDENT_ACCOUNT_MENU}
      user={user}
      title="Student Area"
      notificationHref="/account/notifications"
      workspaces={getAvailableWorkspaces(user)}
      currentWorkspace="student"
    >
      {children}
    </WorkspaceShell>
  );
}
