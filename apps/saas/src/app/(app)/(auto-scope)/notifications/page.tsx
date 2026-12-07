import { redirect } from "next/navigation";

/** No notifications page: old links open the bell on the dashboard. */
export default function NotificationsPage(): never {
	redirect("/dashboard?notifications=open");
}
