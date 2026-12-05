import { redirect } from "next/navigation";
import { fetchUser } from "@/actions/auth-queries";
import { fetchAuditLogs } from "@/actions/superadmin";
import { requireRole } from "@/lib/auth/roles";
import AuditLogsClient from "./AuditLogsClient";

export const metadata = { title: "Audit Logs" };

export default async function SuperadminAuditLogsPage({ searchParams }) {
  const user = await fetchUser();
  const gate = requireRole(user, ["SUPERADMIN"]);
  if (gate) redirect(gate.redirect);
  const params = await searchParams;
  const page = parseInt(params.page || "1", 10);
  const limit = parseInt(params.limit || "20", 10);

  const result = await fetchAuditLogs(page, limit);

  return <AuditLogsClient logs={result.logs} pagination={result.pagination} />;
}
