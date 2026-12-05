import "server-only";

export function mapToNotificationDTO(notification) {
  if (!notification) return null;
  return {
    id: notification.id,
    userId: notification.userId,
    type: notification.type,
    title: notification.title,
    body: notification.body || "",
    metadata: notification.metadata || {},
    read: notification.read,
    createdAt: notification.createdAt,
  };
}

export function mapToNotificationListDTO(data) {
  if (!data)
    return { notifications: [], total: 0, page: 1, limit: 20, totalPages: 0 };
  return {
    notifications: (data.notifications || []).map(mapToNotificationDTO),
    total: data.total || 0,
    page: data.page || 1,
    limit: data.limit || 20,
    totalPages: data.totalPages || 0,
  };
}
