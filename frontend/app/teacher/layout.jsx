import { redirect } from "next/navigation";
import { fetchUser } from "@/actions/auth-queries";
import WorkspaceShell from "@/components/layout/WorkspaceShell";
import { ROLES, requireRole } from "@/lib/auth/roles";
import { getAvailableWorkspaces } from "@/lib/workspaces/workspaces";

/**
 * A-1-i + UI Phase 1: the `/teacher` shell.
 *
 * Access requires the TEACHER capability, which a SUPERADMIN+TEACHER account
 * holds without switching roles (A-1-g keeps every role on the session).
 *
 * The workspace has its own horizontal navigation and never imports the
 * console shell, so admin navigation cannot appear on a teacher route.
 */
export const TEACHER_NAV = [
  {
    group: "Teaching",
    items: [
      { label: "Dashboard", href: "/teacher" },
      { label: "Classes", href: "/teacher/classes" },
      // Students sit beside Classes: both are teaching surfaces, and the list is
      // cross-class, so it is not nested under either.
      { label: "Students", href: "/teacher/students" },
      { label: "Assessments", href: "/teacher/assessments" },
      // Appeals sit beside Assessments: they are graded-result work, and the
      // queue is cross-assessment, so it is not nested under one.
      { label: "Appeals", href: "/teacher/appeals" },
      { label: "Security", href: "/teacher/security" },
      { label: "Notifications", href: "/teacher/notifications" },
    ],
  },
];

export const TEACHER_ACCOUNT_MENU = [
  { label: "Security", href: "/teacher/security" },
  { label: "Notifications", href: "/teacher/notifications" },
];

export const metadata = {
  title: { template: "%s | Teacher Area", default: "Teacher Area" },
  description: "Your teaching account security and preferences.",
};

export default async function TeacherLayout({ children }) {
  const user = await fetchUser();

  if (!user) redirect("/auth/login");

  const gate = requireRole(user, [ROLES.TEACHER]);
  if (gate) redirect(gate.redirect);

  return (
    <WorkspaceShell
      navItems={TEACHER_NAV}
      accountMenu={TEACHER_ACCOUNT_MENU}
      user={user}
      title="Teacher Area"
      notificationHref="/teacher/notifications"
      workspaces={getAvailableWorkspaces(user)}
      currentWorkspace="teacher"
    >
      {children}
    </WorkspaceShell>
  );
}
