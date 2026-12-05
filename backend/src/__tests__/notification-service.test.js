import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Prisma ORM 7 stand-in for NotificationService. Every argument the service
 * builds is recorded, so the assertions check the real filters (including the
 * tenant/user guards that keep one user from touching another user's rows)
 * rather than call counts.
 */
const dbMock = vi.hoisted(() => ({
  findMany: vi.fn(),
  count: vi.fn(),
  create: vi.fn(),
  updateMany: vi.fn(),
  deleteMany: vi.fn(),
}));

vi.mock('../core/config/prisma.js', () => ({
  default: {
    notification: {
      findMany: dbMock.findMany,
      count: dbMock.count,
      create: dbMock.create,
      updateMany: dbMock.updateMany,
      deleteMany: dbMock.deleteMany,
    },
  },
}));

let NotificationService;

const USER_ID = 'user-1';

beforeEach(async () => {
  vi.clearAllMocks();
  ({ NotificationService } = await import(
    '../modules/auth/services/notification.service.js'
  ));
  dbMock.findMany.mockResolvedValue([]);
  dbMock.count.mockResolvedValue(0);
  dbMock.create.mockResolvedValue({ id: 'notif-1' });
  dbMock.updateMany.mockResolvedValue({ count: 1 });
  dbMock.deleteMany.mockResolvedValue({ count: 1 });
});

describe('NotificationService.create', () => {
  it('writes the notification with the caller metadata', async () => {
    const result = await NotificationService.create(USER_ID, {
      type: 'INFO',
      title: 'Title',
      body: 'Body',
      metadata: { a: 1 },
    });

    expect(dbMock.create).toHaveBeenCalledWith({
      data: {
        userId: USER_ID,
        type: 'INFO',
        title: 'Title',
        body: 'Body',
        metadata: { a: 1 },
      },
    });
    expect(result).toEqual({ id: 'notif-1' });
  });

  it('omits metadata instead of sending undefined, as v7 did', async () => {
    await NotificationService.create(USER_ID, {
      type: 'INFO',
      title: 'Title',
      body: 'Body',
    });

    const payload = dbMock.create.mock.calls[0][0];
    expect(Object.hasOwn(payload.data, 'metadata')).toBe(false);
  });
});

describe('NotificationService.list', () => {
  it('scopes to the user, orders newest first, and paginates', async () => {
    dbMock.findMany.mockResolvedValue([{ id: 'n1' }]);
    dbMock.count.mockResolvedValue(45);

    const result = await NotificationService.list(USER_ID, {
      page: 3,
      limit: 20,
    });

    expect(dbMock.findMany).toHaveBeenCalledWith({
      where: { userId: USER_ID },
      orderBy: { createdAt: 'desc' },
      skip: 40,
      take: 20,
    });
    expect(dbMock.count).toHaveBeenCalledWith({ where: { userId: USER_ID } });
    expect(result).toEqual({
      notifications: [{ id: 'n1' }],
      total: 45,
      page: 3,
      limit: 20,
      totalPages: 3,
    });
  });

  it('defaults to page 1 with a 20 row window', async () => {
    await NotificationService.list(USER_ID);

    expect(dbMock.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 0, take: 20 }),
    );
  });

  it('rounds totalPages up so a partial page still counts', async () => {
    dbMock.count.mockResolvedValue(41);

    const result = await NotificationService.list(USER_ID, {
      page: 1,
      limit: 20,
    });

    expect(result.totalPages).toBe(3);
  });
});

describe('NotificationService.getUnreadCount', () => {
  it('counts only the unread rows of that user', async () => {
    dbMock.count.mockResolvedValue(7);

    const result = await NotificationService.getUnreadCount(USER_ID);

    expect(dbMock.count).toHaveBeenCalledWith({
      where: { userId: USER_ID, read: false },
    });
    expect(result).toBe(7);
  });
});

describe('NotificationService.markRead', () => {
  it('scopes the update by id AND userId so another user cannot be touched', async () => {
    await NotificationService.markRead(USER_ID, 'notif-9');

    expect(dbMock.updateMany).toHaveBeenCalledWith({
      where: { id: 'notif-9', userId: USER_ID },
      data: { read: true },
    });
  });
});

describe('NotificationService.markAllRead', () => {
  it('updates every unread row of that user', async () => {
    await NotificationService.markAllRead(USER_ID);

    expect(dbMock.updateMany).toHaveBeenCalledWith({
      where: { userId: USER_ID, read: false },
      data: { read: true },
    });
  });
});

describe('NotificationService.delete', () => {
  it('scopes the delete by id AND userId', async () => {
    await NotificationService.delete(USER_ID, 'notif-9');

    expect(dbMock.deleteMany).toHaveBeenCalledWith({
      where: { id: 'notif-9', userId: USER_ID },
    });
  });
});
