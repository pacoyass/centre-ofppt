import { redirect } from "next/navigation";
import { fetchUser } from "@/actions/auth-queries";
import { fetchAcademicOverview } from "@/actions/superadmin";
import { requireRole } from "@/lib/auth/roles";
import AcademicOverviewClient from "./AcademicOverviewClient";

export const metadata = { title: "Academic Overview" };

/**
 * `GET /api/superadmin/academic-overview` is the only source for this page, and
 * the only aggregate it exposes is the platform-wide academic count set. The
 * route is protected twice over: the console layout and the middleware both gate
 * `/superadmin/*`, and this page repeats the SUPERADMIN check so a future change
 * to either of those cannot silently expose it.
 */
export default async function SuperadminAcademicOverviewPage() {
  const user = await fetchUser();
  const gate = requireRole(user, ["SUPERADMIN"]);
  if (gate) redirect(gate.redirect);

  // The DAL never throws: a retrieval failure comes back as `available: false`,
  // which the client renders as unavailable rather than as a zero, so it can
  // neither take the page down nor invent a count.
  const academicOverview = await fetchAcademicOverview();

  return <AcademicOverviewClient academicOverview={academicOverview} />;
}
