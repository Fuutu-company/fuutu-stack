import type { db } from "./client";

/** What the kit seed hands the app seed hook. */
export interface AppSeedContext {
	db: typeof db;
	/** Seeded users (`admin@fuutu.local`, `member@fuutu.local`). */
	users: { admin: { id: string }; member: { id: string } };
	/** Seeded organizations (slug `acme`, both users are members). */
	orgs: { acme: { id: string } };
	/** Seed start time in ms, base for deterministic `createdAt` values. */
	now: number;
}

/** App seed options; unset fields keep the kit data. */
export interface AppSeedConfig {
	/** Must equal `BILLING_CURRENCY` (checked by `seed-currency-guard`). */
	invoiceCurrency?: string;
}

/** Demo invoice currency of the kit catalog (`BILLING_CURRENCY = "usd"`). */
export const KIT_SEED_INVOICE_CURRENCY = "USD";

export function seedInvoiceCurrency(config: AppSeedConfig): string {
	return (config.invoiceCurrency ?? KIT_SEED_INVOICE_CURRENCY).toUpperCase();
}
