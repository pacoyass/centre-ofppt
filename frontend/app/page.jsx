import { getSession } from "@/actions/auth-queries";
import { CapabilityIndex } from "@/components/landing/CapabilityIndex";
import { ClosingBand } from "@/components/landing/ClosingBand";
import { Hero } from "@/components/landing/Hero";
import { HowItWorks } from "@/components/landing/HowItWorks";
import { RoleMap } from "@/components/landing/RoleMap";
import { SecuritySection } from "@/components/landing/SecuritySection";
import { SmoothScroll } from "@/components/landing/SmoothScroll";
import { WebsiteLayout } from "@/components/layout/WebsiteLayout";

export const metadata = {
  title: "TOPOS — Academic workspace for computer networks",
  description:
    "TOPOS is the academic workspace used by a professor of computer networks and his students: accounts, roles, secure sign-in, sessions and an audit trail.",
};

const WORKSPACE_BY_ROLE = {
  SUPERADMIN: "/superadmin",
  ADMIN: "/admin",
  TEACHER: "/teacher",
  USER: "/account",
};

export default async function Home() {
  const session = await getSession();
  const workspaceHref = WORKSPACE_BY_ROLE[session?.role] ?? "/account";

  return (
    <SmoothScroll>
      <WebsiteLayout
        session={session}
        workspaceHref={workspaceHref}
        homeAnchors
      >
        <Hero session={session} workspaceHref={workspaceHref} />
        <RoleMap />
        <CapabilityIndex />
        <HowItWorks />
        <SecuritySection />
        <ClosingBand session={session} workspaceHref={workspaceHref} />
      </WebsiteLayout>
    </SmoothScroll>
  );
}
