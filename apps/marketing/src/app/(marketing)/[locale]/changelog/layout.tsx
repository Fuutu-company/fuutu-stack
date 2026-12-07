import { notFound } from "next/navigation";
import type { PropsWithChildren } from "react";
import { isKitRouteEnabled } from "@/lib/kit-routes";

/** 404 while switched off in `appKitRoutes`. */
export default function Layout({ children }: PropsWithChildren) {
	if (!isKitRouteEnabled("changelog")) notFound();
	return children;
}
