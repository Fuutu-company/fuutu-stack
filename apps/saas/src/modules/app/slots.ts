import {
	type ComponentType,
	createElement,
	type ReactElement,
	type ReactNode,
} from "react";

/** Render slots in the kit's SaaS pages; fill them in `app-slots.tsx`. Unset renders nothing. */
export interface AppSlots {
	/** `/settings`: rendered below the active section, for every tab. */
	userSettings?: ComponentType<{ tab: string }>;
	/** Org billing page: above the plans. */
	orgBillingTop?: ComponentType<{ slug: string }>;
	/** Org billing page: below the plans and invoices. */
	orgBillingBottom?: ComponentType<{ slug: string }>;
	/** Dashboards: below the kit widgets; `orgSlug` is null on the personal dashboard. */
	dashboard?: ComponentType<{ orgSlug: string | null }>;
	/** REPLACES the kit's demo widgets when set; `dashboard` still renders below. */
	dashboardMain?: ComponentType<{
		orgSlug: string | null;
		userId: string;
		firstName: string | null;
	}>;
	/** Desktop top bar, before the bell; may be a server component. Not on mobile. */
	headerActions?: ComponentType;
}

/** A replacing slot passes the kit content as `fallback`. */
export function renderSlot<P extends object>(
	Slot: ComponentType<P> | undefined,
	props: P,
	fallback: ReactNode = null,
): ReactElement<P> | ReactNode {
	return Slot ? createElement(Slot, props) : fallback;
}
