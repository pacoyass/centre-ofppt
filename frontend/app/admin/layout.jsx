import { redirect } from "next/navigation";
import { fetchUser } from "@/actions/auth-queries";
import ConsoleShell from "@/components/layout/ConsoleShell";
import { requireRole } from "@/lib/auth/roles";
import { getAvailableWorkspaces } from "@/lib/workspaces/workspaces";

/**
 * The reduced administration panel's navigation.
 *
 * A plain data array: nothing here grants a permission, and the default export
 * below keeps the `requireRole(user, ["ADMIN"])` gate that authorises every
 * `/admin/**` route.
 */
const NAV = [
  {
    group: "Overview",
    items: [{ label: "Dashboard", href: "/admin", icon: "LayoutDashboard" }],
  },
  {
    group: "Administration",
    items: [
      { label: "Users", href: "/admin/users", icon: "Users" },
      { label: "Roles", href: "/admin/roles", icon: "Key" },
    ],
  },
  {
    group: "Account",
    items: [
      { label: "Profile", href: "/admin/profile", icon: "User" },
      { label: "Email Preferences", href: "/admin/preferences", icon: "Mail" },
      { label: "Security", href: "/admin/security", icon: "ShieldCheck" },
    ],
  },
  {
    group: "Notifications",
    items: [
      { label: "Notifications", href: "/admin/notifications", icon: "Bell" },
    ],
  },
];

export const metadata = {
  title: { template: "%s | Admin Panel", default: "Admin Panel" },
  description: "Admin management panel.",
};

export default async function AdminLayout({ children }) {
  const user = await fetchUser();
  const gate = requireRole(user, ["ADMIN"]);
  if (gate) redirect(gate.redirect);

  const workspaces = getAvailableWorkspaces(user);

  return (
    <ConsoleShell
      navItems={NAV}
      user={user}
      title="Admin Panel"
      notificationHref="/admin/notifications"
      workspaces={workspaces}
      currentWorkspace="console"
    >
      {children}
    </ConsoleShell>
  );
}
