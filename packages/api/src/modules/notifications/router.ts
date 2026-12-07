import { dismissNotificationProcedure } from "./procedures/dismiss";
import { listNotificationsProcedure } from "./procedures/list";
import { markAllNotificationsReadProcedure } from "./procedures/mark-all-read";
import { markNotificationReadProcedure } from "./procedures/mark-read";
import { markNotificationUnreadProcedure } from "./procedures/mark-unread";
import { getUnreadCountProcedure } from "./procedures/unread-count";

export const notificationsRouter = {
	list: listNotificationsProcedure,
	unreadCount: getUnreadCountProcedure,
	markRead: markNotificationReadProcedure,
	markUnread: markNotificationUnreadProcedure,
	markAllRead: markAllNotificationsReadProcedure,
	dismiss: dismissNotificationProcedure,
};
