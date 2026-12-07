import type { LookupAddress, LookupOptions } from "node:dns";
import { lookup } from "node:dns/promises";
import { isIP, type LookupFunction } from "node:net";
import { env } from "@fuutu/env/saas";

export type WebhookUrlValidation = {
	valid: boolean;
	reason?: string;
};

export type ResolveHost = (hostname: string) => Promise<string[]>;

const defaultResolveHost: ResolveHost = async (hostname) => {
	const results = await lookup(hostname, { all: true, verbatim: true });
	return results.map((r) => r.address);
};

type Hextets = [number, number, number, number, number, number, number, number];

/** Expand an IPv6 address into 8 hextets; null for non-IPv6 input. */
function expandIPv6(host: string): Hextets | null {
	if (!host.includes(":")) return null;
	const v4Suffix = host.match(/(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/);
	let hextets: number[] = [];
	let tailV4: number[] | null = null;
	let body = host;
	const v4Match = v4Suffix?.[1];
	if (v4Match) {
		tailV4 = v4Match.split(".").map(Number);
		body = host.slice(0, host.length - v4Match.length - 1);
	}
	const halves = body.split("::");
	if (halves.length > 2) return null;
	const parseHalf = (s: string) =>
		s === "" ? [] : s.split(":").map((h) => Number.parseInt(h, 16));
	const head = parseHalf(halves[0] ?? "");
	const tail = halves.length === 2 ? parseHalf(halves[1] ?? "") : [];
	if ([...head, ...tail].some((h) => Number.isNaN(h) || h < 0 || h > 0xffff)) {
		return null;
	}
	const tailLen = tail.length + (tailV4 ? 2 : 0);
	const fill = 8 - head.length - tailLen;
	if (fill < 0) return null;
	hextets = [...head, ...new Array<number>(fill).fill(0), ...tail];
	if (
		tailV4?.[0] !== undefined &&
		tailV4[1] !== undefined &&
		tailV4[2] !== undefined &&
		tailV4[3] !== undefined
	) {
		hextets.push((tailV4[0] << 8) | tailV4[1], (tailV4[2] << 8) | tailV4[3]);
	}
	if (hextets.length !== 8) return null;
	return hextets as Hextets;
}

/** The IPv4 an IPv4-mapped or NAT64 address really reaches, so the IPv4 blocklist applies. */
function embeddedIPv4(h: Hextets): string | null {
	// ::ffff:a.b.c.d — IPv4-mapped IPv6
	if (h[5] === 0xffff && h.slice(0, 5).every((x) => x === 0)) {
		return hextetPairToIPv4(h[6], h[7]);
	}
	// 64:ff9b::/96 — NAT64, embeds the IPv4 in the last 32 bits
	if (h[0] === 0x64 && h[1] === 0xff9b && h.slice(2, 6).every((x) => x === 0)) {
		return hextetPairToIPv4(h[6], h[7]);
	}
	return null;
}

function hextetPairToIPv4(hi: number, lo: number): string {
	return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
}

function isBlockedIPv4(host: string): boolean {
	const match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
	if (!match) return false;
	const [a, b, c] = [Number(match[1]), Number(match[2]), Number(match[3])];
	if (a === 0) return true; // 0.0.0.0/8 "this host"
	if (a === 10) return true; // 10.0.0.0/8 private
	if (a === 127) return true; // 127.0.0.0/8 loopback
	if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
	if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local
	if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 private
	if (a === 192 && b === 168) return true; // 192.168.0.0/16 private
	if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 IETF assignments
	if (a === 192 && b === 0 && c === 2) return true; // TEST-NET-1
	if (a === 192 && b === 88 && c === 99) return true; // 192.88.99.0/24 6to4 relay
	if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmark
	if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
	if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
	if (a >= 224 && a <= 239) return true; // 224.0.0.0/4 multicast
	if (a >= 240) return true; // 240.0.0.0/4 reserved
	return false;
}

/** Allowlist: only global unicast (2000::/3), minus ranges that tunnel or aren't globally routed. */
function isBlockedIPv6(host: string): boolean {
	const h = expandIPv6(host);
	if (!h) return false;
	const embedded = embeddedIPv4(h);
	if (embedded) return isBlockedIPv4(embedded);
	if ((h[0] & 0xe000) !== 0x2000) return true; // outside 2000::/3
	if (h[0] === 0x2001 && h[1] < 0x0200) return true; // 2001::/23 IETF protocol assignments (Teredo, ORCHID, benchmarking)
	if (h[0] === 0x2001 && h[1] === 0x0db8) return true; // 2001:db8::/32 documentation
	if (h[0] === 0x2002) return true; // 2002::/16 6to4 relays to any IPv4
	if (h[0] === 0x3fff && h[1] < 0x1000) return true; // 3fff::/20 documentation
	return false;
}

export function isBlockedAddress(address: string): boolean {
	const normalized = address.replace(/^\[|\]$/g, "").toLowerCase();
	return isBlockedIPv4(normalized) || isBlockedIPv6(normalized);
}

const BLOCKED_REASON = "private/reserved IP range blocked";

/** All resolved addresses must be public unless `WEBHOOK_ALLOW_PRIVATE_URLS` is set. */
async function resolvePublicAddresses(
	hostname: string,
	resolveHost: ResolveHost,
): Promise<string[]> {
	const addresses = await resolveHost(hostname);
	if (addresses.length === 0) {
		throw new Error("hostname could not be resolved");
	}
	if (
		env.WEBHOOK_ALLOW_PRIVATE_URLS !== true &&
		addresses.some(isBlockedAddress)
	) {
		throw new Error(BLOCKED_REASON);
	}
	return addresses;
}

/**
 * `lookup` for `http(s).request`: pins the socket to the checked IP, so a DNS
 * answer that flips to an internal address later (rebinding) fails the connect.
 */
export function createPinnedLookup(
	resolveHost: ResolveHost = defaultResolveHost,
): LookupFunction {
	return (hostname, options: LookupOptions, callback) => {
		resolvePublicAddresses(hostname, resolveHost).then(
			(resolved) => {
				const all: LookupAddress[] = resolved
					.map((address) => ({ address, family: isIP(address) }))
					.filter(
						(a) =>
							a.family !== 0 &&
							(!options.family || options.family === a.family),
					);
				const first = all[0];
				if (!first) {
					callback(new Error("hostname could not be resolved"), "", 0);
				} else if (options.all) {
					callback(null, all);
				} else {
					callback(null, first.address, first.family);
				}
			},
			(err: unknown) =>
				callback(err instanceof Error ? err : new Error(String(err)), "", 0),
		);
	};
}

/**
 * Validate a webhook URL against SSRF: HTTPS only, and every resolved IP must be
 * public. `WEBHOOK_ALLOW_PRIVATE_URLS=1` allows http and private targets for local
 * testing — an explicit flag, never NODE_ENV, so a missing NODE_ENV fails closed.
 * Docs: webhooks
 */
export async function validateWebhookUrl(
	url: string,
	resolveHost: ResolveHost = defaultResolveHost,
): Promise<WebhookUrlValidation> {
	let parsed: URL;
	try {
		parsed = new URL(url);
	} catch {
		return { valid: false, reason: "malformed URL" };
	}

	const allowPrivate = env.WEBHOOK_ALLOW_PRIVATE_URLS === true;
	if (!allowPrivate && parsed.protocol !== "https:") {
		return { valid: false, reason: "must use HTTPS" };
	}
	if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
		return { valid: false, reason: "must use HTTP or HTTPS" };
	}

	// Opt-in for local receivers (localhost, LAN, Docker).
	if (allowPrivate) {
		return { valid: true };
	}

	// Strip IPv6 brackets; Node's URL parser already canonicalizes IPv6.
	const host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();

	if (isBlockedAddress(host)) {
		return { valid: false, reason: BLOCKED_REASON };
	}
	const isIpLiteral = /^[\d.]+$/.test(host) || expandIPv6(host) !== null;
	if (isIpLiteral) {
		return { valid: true };
	}

	// Every address must be public: covers wildcard DNS (nip.io) and multi-record rebinding.
	let addresses: string[];
	try {
		addresses = await resolveHost(host);
	} catch {
		return { valid: false, reason: "hostname could not be resolved" };
	}
	if (addresses.some(isBlockedAddress)) {
		return { valid: false, reason: BLOCKED_REASON };
	}

	return { valid: true };
}
