"use server";

import { getAdminStatsDAL } from "@/data-access/admin/dal";

export async function fetchAdminStats() {
  return getAdminStatsDAL();
}
