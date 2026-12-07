import { randomBytes } from "node:crypto";
import { sha256 } from "@fuutu/utils/hash";
import { db } from "../client";
import { withSerializationRetry } from "./transaction";

export const API_KEY_PREFIX = "futu_sk_";
const PREFIX_VISIBLE_LEN = 12;

function generateKey(): string {
	const random = randomBytes(24).toString("base64url");
	return `${API_KEY_PREFIX}${random}`;
}

function buildPrefix(key: string): string {
	const visible = key.slice(0, PREFIX_VISIBLE_LEN);
	return `${visible}...`;
}

// Plan limits count only unexpired keys, so an expired key never blocks a new one.
const unexpired = () => ({
	OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
});

export type CreatedApiKey = {
	id: string;
	/** Plaintext key, returned only once at creation. */
	key: string;
	prefix: string;
};

export const createApiKey = async (
	userId: string,
	name: string,
	organizationId?: string | null,
	expiresAt?: Date | null,
	scopes: string[] = [],
): Promise<CreatedApiKey> => {
	const key = generateKey();
	const hashed = await sha256(key);
	const record = await db.apiKey.create({
		data: {
			key: hashed,
			prefix: buildPrefix(key),
			name,
			userId,
			organizationId: organizationId ?? null,
			expiresAt: expiresAt ?? null,
			scopes,
		},
	});
	return { id: record.id, key, prefix: record.prefix };
};

/**
 * Count check and insert in one Serializable transaction (no TOCTOU), matching the authorize
 * middleware's `limit` pre-check. Returns `null` when the limit is reached.
 */
export const createApiKeyWithinLimit = (params: {
	userId: string;
	name: string;
	organizationId?: string | null;
	expiresAt?: Date | null;
	scopes?: string[];
	max: number | null;
}): Promise<CreatedApiKey | null> => {
	const { userId, name, organizationId, expiresAt, scopes = [], max } = params;
	return withSerializationRetry(() =>
		db.$transaction(
			async (tx) => {
				const count = await tx.apiKey.count({
					where: {
						...(organizationId
							? { organizationId }
							: { userId, organizationId: null }),
						revokedAt: null,
						...unexpired(),
					},
				});
				if (max !== null && count >= max) return null;
				const key = generateKey();
				const hashed = await sha256(key);
				const record = await tx.apiKey.create({
					data: {
						key: hashed,
						prefix: buildPrefix(key),
						name,
						userId,
						organizationId: organizationId ?? null,
						expiresAt: expiresAt ?? null,
						scopes,
					},
				});
				return { id: record.id, key, prefix: record.prefix };
			},
			{ isolationLevel: "Serializable" },
		),
	);
};

const scopeFilter = (scope?: string) =>
	scope ? { scopes: { has: scope } } : {};

export const listApiKeys = (
	userId: string,
	opts: {
		take?: number;
		skip?: number;
		/** Exclude org keys the user created. */
		personalOnly?: boolean;
		scope?: string;
	} = {},
) => {
	const { take = 50, skip = 0, personalOnly = false, scope } = opts;
	return db.apiKey.findMany({
		where: {
			userId,
			revokedAt: null,
			...(personalOnly ? { organizationId: null } : {}),
			...scopeFilter(scope),
		},
		orderBy: [{ createdAt: "desc" }, { id: "asc" }],
		take,
		skip,
		omit: { key: true },
	});
};

export const countApiKeys = (
	userId: string,
	opts: {
		personalOnly?: boolean;
		scope?: string;
		/** Leave out expired keys (what a plan limit counts). */
		live?: boolean;
	} = {},
) =>
	db.apiKey.count({
		where: {
			userId,
			revokedAt: null,
			...(opts.personalOnly ? { organizationId: null } : {}),
			...scopeFilter(opts.scope),
			...(opts.live ? unexpired() : {}),
		},
	});

export const listOrgApiKeys = (
	organizationId: string,
	opts: { take?: number; skip?: number; scope?: string; userId?: string } = {},
) => {
	const { take = 50, skip = 0, scope, userId } = opts;
	return db.apiKey.findMany({
		where: {
			organizationId,
			revokedAt: null,
			...scopeFilter(scope),
			...(userId ? { userId } : {}),
		},
		orderBy: [{ createdAt: "desc" }, { id: "asc" }],
		take,
		skip,
		omit: { key: true },
	});
};

export const countOrgApiKeys = (
	organizationId: string,
	opts: {
		scope?: string;
		/** Leave out expired keys (what a plan limit counts). */
		live?: boolean;
		/** Only the keys this member created. */
		userId?: string;
	} = {},
) =>
	db.apiKey.count({
		where: {
			organizationId,
			revokedAt: null,
			...scopeFilter(opts.scope),
			...(opts.live ? unexpired() : {}),
			...(opts.userId ? { userId: opts.userId } : {}),
		},
	});

const LAST_USED_WRITE_INTERVAL_MS = 60 * 1000;

/** Returns the record of a valid (not revoked, not expired) key, else `null`; throttles `lastUsedAt` writes. */
export const verifyApiKey = async (plaintextKey: string) => {
	const hashedKey = await sha256(plaintextKey);
	const record = await db.apiKey.findUnique({ where: { key: hashedKey } });
	if (!record) return null;
	if (record.revokedAt) return null;
	const now = new Date();
	if (record.expiresAt && record.expiresAt < now) return null;

	if (
		!record.lastUsedAt ||
		now.getTime() - record.lastUsedAt.getTime() >= LAST_USED_WRITE_INTERVAL_MS
	) {
		await db.apiKey.update({
			where: { id: record.id },
			data: { lastUsedAt: now },
		});
	}
	return record;
};

/** Verifies a key and resolves its owner, whose permissions the key acts with. */
export const verifyApiKeyWithOwner = async (plaintextKey: string) => {
	const apiKey = await verifyApiKey(plaintextKey);
	if (!apiKey) return null;
	const user = await db.user.findUnique({ where: { id: apiKey.userId } });
	if (!user) return null;
	return { apiKey, user };
};

export type ApiKeyOwner = { userId: string } | { organizationId: string };

export const getApiKey = (id: string) =>
	db.apiKey.findUnique({ where: { id }, omit: { key: true } });

export const revokeApiKey = async (id: string, owner: ApiKeyOwner) => {
	const owned = await db.apiKey.findFirst({ where: { id, ...owner } });
	if (!owned) return null;
	return db.apiKey.update({
		where: { id },
		data: { revokedAt: new Date() },
	});
};

export const deleteApiKey = async (id: string, owner: ApiKeyOwner) => {
	const owned = await db.apiKey.findFirst({ where: { id, ...owner } });
	if (!owned) return null;
	return db.apiKey.delete({ where: { id } });
};

/** Revokes a user's org keys when they leave, so the keys cannot come back on a rejoin. */
export const revokeOrgApiKeysForUser = async (
	organizationId: string,
	userId: string,
) => {
	const { count } = await db.apiKey.updateMany({
		where: { organizationId, userId, revokedAt: null },
		data: { revokedAt: new Date() },
	});
	return count;
};

/** Revokes all of a user's keys on account recovery, so a key minted with a stolen session dies too. */
export const revokeApiKeysForUser = async (userId: string) => {
	const { count } = await db.apiKey.updateMany({
		where: { userId, revokedAt: null },
		data: { revokedAt: new Date() },
	});
	return count;
};
