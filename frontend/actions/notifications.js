"use server";

import { revalidatePath } from "next/cache";
import { verifySession } from "@/data-access/auth/dal";
import { getCsrfConfig } from "@/lib/actions";
import { config } from "@/lib/config";

async function apiMutate(url, method) {
  const session = await verifySession();
  if (!session.isAuth) return { error: "Unauthorized" };
  const csrfConfig = await getCsrfConfig();
  if (csrfConfig.message) return csrfConfig;
  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${session.accessToken}`,
      "X-CSRF-Token": csrfConfig.csrfToken,
      Cookie: csrfConfig.cookieHeader,
    },
  });
  if (!res.ok) return { error: "Request failed" };
  return { success: true };
}

export async function markNotificationRead(notificationId) {
  const result = await apiMutate(
    `${config.API_BASE_URL}/notifications/${notificationId}/read`,
    "PATCH",
  );
  if (result.success) {
    revalidatePath("/api/notifications");
    revalidatePath("/api/notifications/unread-count");
    revalidatePath("/account/notifications");
    revalidatePath("/admin/notifications");
    revalidatePath("/superadmin/notifications");
  }
  return result;
}

export async function markAllNotificationsRead() {
  const result = await apiMutate(
    `${config.API_BASE_URL}/notifications/read-all`,
    "PATCH",
  );
  if (result.success) {
    revalidatePath("/api/notifications");
    revalidatePath("/api/notifications/unread-count");
    revalidatePath("/account/notifications");
    revalidatePath("/admin/notifications");
    revalidatePath("/superadmin/notifications");
  }
  return result;
}

export async function deleteNotification(notificationId) {
  const result = await apiMutate(
    `${config.API_BASE_URL}/notifications/${notificationId}`,
    "DELETE",
  );
  if (result.success) {
    revalidatePath("/api/notifications");
    revalidatePath("/api/notifications/unread-count");
    revalidatePath("/account/notifications");
    revalidatePath("/admin/notifications");
    revalidatePath("/superadmin/notifications");
  }
  return result;
}
