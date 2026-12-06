import { db, type JsonValue } from "../client";

export type NotificationInput = {
	id?: string;
	userId: string;
	type: string;
	title: string;
	body: string;
	data?: JsonValue;
};

export const createNotification = (input: NotificationInput) =>
	db.notification.create({ data: input });

export const findNotificationById = (id: string) =>
	db.notification.findUnique({ where: { id } });

export const notificationExists = async (id: string): Promise<boolean> => {
	const found = await db.notification.findUnique({
		where: { id },
		select: { id: true },
	});
	return found !== null;
};

export const listNotifications = (
	userId: string,
	opts: { take?: number; skip?: number } = {},
) => {
	const { take = 50, skip = 0 } = opts;
	return db.notification.findMany({
		where: { userId },
		orderBy: [{ createdAt: "desc" }, { id: "asc" }],
		take,
		skip,
	});
};

export const getUnreadCount = (userId: string) =>
	db.notification.count({ where: { userId, readAt: null } });

export const countNotifications = (userId: string) =>
	db.notification.count({ where: { userId } });

export const markRead = async (id: string, userId: string) => {
	const owned = await db.notification.findFirst({ where: { id, userId } });
	if (!owned) return null;
	return db.notification.update({
		where: { id },
		data: { readAt: new Date() },
	});
};

/** Clears `readAt` on the owner's row; false when missing or not owned. */
export const markUnread = async (
	id: string,
	userId: string,
): Promise<boolean> => {
	const result = await db.notification.updateMany({
		where: { id, userId },
		data: { readAt: null },
	});
	return result.count > 0;
};

/** Deletes the owner's row (dismiss); false when missing or not owned. */
export const deleteNotification = async (
	id: string,
	userId: string,
): Promise<boolean> => {
	const result = await db.notification.deleteMany({ where: { id, userId } });
	return result.count > 0;
};

export const markAllRead = (userId: string) =>
	db.notification.updateMany({
		where: { userId, readAt: null },
		data: { readAt: new Date() },
	});

/**
 * Full-text search over a user's notifications.
 * `scope` is required — notifications are per-user rows and must never be
 * searched across tenants.
 */
export const searchNotifications = (
	text: string,
	scope: { userId: string },
	opts: { type?: string; take?: number; skip?: number } = {},
) => {
	const { type, take = 50, skip = 0 } = opts;
	return db.notification.findMany({
		where: {
			userId: scope.userId,
			...(type ? { type } : {}),
			OR: [
				{ title: { contains: text, mode: "insensitive" } },
				{ body: { contains: text, mode: "insensitive" } },
			],
		},
		take,
		skip,
		orderBy: [{ createdAt: "desc" }, { id: "asc" }],
	});
};
