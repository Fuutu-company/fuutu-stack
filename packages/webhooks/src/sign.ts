import { createHmac, timingSafeEqual } from "node:crypto";

/** HMAC-SHA256, hex-encoded. */
export function signPayload(secret: string, payload: unknown): string {
	const body = typeof payload === "string" ? payload : JSON.stringify(payload);
	return createHmac("sha256", secret).update(body).digest("hex");
}

/** `t=<timestamp>,v1=<hmac>` over `<timestamp>.<body>` for replay protection. */
export function signPayloadWithTimestamp(
	secret: string,
	payload: unknown,
	timestamp: number,
): string {
	const body = typeof payload === "string" ? payload : JSON.stringify(payload);
	const signedPayload = `${timestamp}.${body}`;
	const hmac = createHmac("sha256", secret).update(signedPayload).digest("hex");
	return `t=${timestamp},v1=${hmac}`;
}

/** Constant-time check; rejects malformed headers and timestamps older than `maxAgeSec` (default 300s). */
export function verifyPayloadWithTimestamp(
	secret: string,
	body: string,
	signatureHeader: string,
	maxAgeSec = 300,
): boolean {
	const parts = signatureHeader.split(",");
	const tsPart = parts.find((p) => p.startsWith("t="));
	const v1Part = parts.find((p) => p.startsWith("v1="));
	if (!tsPart || !v1Part) return false;

	const timestamp = Number(tsPart.slice(2));
	const providedHmac = v1Part.slice(3);
	if (!Number.isFinite(timestamp) || !providedHmac) return false;

	const now = Math.floor(Date.now() / 1000);
	if (Math.abs(now - timestamp) > maxAgeSec) return false;

	const signedPayload = `${timestamp}.${body}`;
	const expectedHmac = createHmac("sha256", secret)
		.update(signedPayload)
		.digest("hex");

	const provided = Buffer.from(providedHmac, "hex");
	const expected = Buffer.from(expectedHmac, "hex");
	if (provided.length !== expected.length) return false;
	return timingSafeEqual(provided, expected);
}
