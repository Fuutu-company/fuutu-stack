import { redirect } from "next/navigation";

/**
 * Notifications live in the bell dropdown; there is no notifications page.
 * Old links land on the dashboard with the bell opened
 * (`?notifications=open`, read by `NotificationBell`).
 */
export default function NotificationsPage(): never {
	redirect("/dashboard?notifications=open");
}
