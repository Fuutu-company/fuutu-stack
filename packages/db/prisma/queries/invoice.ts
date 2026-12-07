import { db } from "../client";

export type InvoiceInput = {
	organizationId?: string | null;
	userId: string;
	providerInvoiceId?: string | null;
	url?: string | null;
	pdfUrl?: string | null;
	amount: string;
	currency?: string;
	status: string;
	issuedAt: Date;
	paidAt?: Date | null;
};

export const createInvoice = (data: InvoiceInput) =>
	db.invoice.create({ data });

/** Webhook callbacks only. Upsert on `<provider>:<id>`, so a redelivered event refreshes instead of duplicating. */
export const upsertInvoiceByProviderId = (data: InvoiceInput) => {
	if (!data.providerInvoiceId) return createInvoice(data);
	return db.invoice.upsert({
		where: { providerInvoiceId: data.providerInvoiceId },
		create: data,
		update: {
			status: data.status,
			amount: data.amount,
			...(data.url !== undefined && { url: data.url }),
			...(data.pdfUrl !== undefined && { pdfUrl: data.pdfUrl }),
			...(data.currency && { currency: data.currency }),
			...(data.paidAt ? { paidAt: data.paidAt } : {}),
		},
	});
};

export const listInvoicesByOrg = (
	organizationId: string,
	opts: { take?: number; skip?: number; status?: string } = {},
) => {
	const { take = 50, skip = 0, status } = opts;
	return db.invoice.findMany({
		where: { organizationId, ...(status ? { status } : {}) },
		orderBy: [{ issuedAt: "desc" }, { id: "asc" }],
		take,
		skip,
	});
};

export const listInvoicesByUser = (
	userId: string,
	opts: {
		take?: number;
		skip?: number;
		status?: string;
		personalOnly?: boolean;
	} = {},
) => {
	const { take = 50, skip = 0, status, personalOnly = false } = opts;
	return db.invoice.findMany({
		where: {
			userId,
			...(personalOnly ? { organizationId: null } : {}),
			...(status ? { status } : {}),
		},
		orderBy: [{ issuedAt: "desc" }, { id: "asc" }],
		take,
		skip,
	});
};

export const getInvoiceById = (
	id: string,
	scope: { organizationId?: string; userId?: string },
) => {
	if (scope.organizationId) {
		return db.invoice.findFirst({
			where: { id, organizationId: scope.organizationId },
		});
	}
	if (scope.userId) {
		return db.invoice.findFirst({
			where: { id, userId: scope.userId },
		});
	}
	throw new Error(
		"getInvoiceById requires either organizationId or userId in scope",
	);
};

/** Webhook callbacks only: no ownership scope, they authenticate by HMAC signature. */
export const updateInvoiceStatus = (
	id: string,
	status: string,
	paidAt?: Date | null,
) =>
	db.invoice.update({
		where: { id },
		data: { status, ...(paidAt ? { paidAt } : {}) },
	});

export const countInvoicesByOrg = (organizationId: string) =>
	db.invoice.count({ where: { organizationId } });

export const countInvoicesByUser = (userId: string) =>
	db.invoice.count({ where: { userId } });
