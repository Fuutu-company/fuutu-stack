import { canReadStorageObject } from "@fuutu/api/storage-read-access";
import { createLogger } from "@fuutu/logs";
import { createEvlog } from "@fuutu/logs/next";
import { getObjectStream, resolveBucketAlias } from "@fuutu/storage";
import type { NextRequest } from "next/server";
import { getSession } from "@/lib/auth-server";

const { withEvlog } = createEvlog({ service: "saas" });

const log = createLogger({ scope: "image-proxy" });

/**
 * Image proxy for private buckets: the browser never gets a signed URL.
 * Aliases (`STORAGE_BUCKET_ALIASES`), not bucket names, so clients can't
 * probe buckets. 401 without a session (no redirect, so <img> just breaks);
 * each object is authorized by `canReadStorageObject`, denied → 404.
 * Docs: storage/upload-files
 */

export const GET = withEvlog(async function GET(
	_req: NextRequest,
	{ params }: { params: Promise<{ path: string[] }> },
) {
	const session = await getSession();
	if (!session) {
		return new Response("unauthorized", { status: 401 });
	}

	const { path } = await params;
	if (!path || path.length < 2) {
		return new Response("bad request", { status: 400 });
	}
	const [alias, ...rest] = path;
	let bucket: string;
	try {
		bucket = resolveBucketAlias(alias);
	} catch {
		return new Response("not found", { status: 404 });
	}

	const key = rest.join("/");
	if (!key || key.includes("..")) {
		return new Response("bad request", { status: 400 });
	}
	if (!(await canReadStorageObject({ alias, key, user: session.user }))) {
		return new Response("not found", { status: 404 });
	}

	let obj: Awaited<ReturnType<typeof getObjectStream>>;
	try {
		obj = await getObjectStream(bucket, key);
	} catch (err) {
		log.error("image-proxy upstream failed", { err });
		return new Response("bad gateway", { status: 502 });
	}
	if (!obj) return new Response("not found", { status: 404 });

	// Only raster images inline: an SVG opened directly runs script (stored XSS).
	// Everything else downloads.
	const contentType = obj.contentType ?? "application/octet-stream";
	// "image/svg+xml; charset=…" must match too.
	const mime = contentType.split(";")[0]?.trim().toLowerCase() ?? "";
	const serveInline = mime.startsWith("image/") && mime !== "image/svg+xml";

	return new Response(obj.body, {
		status: 200,
		headers: {
			"content-type": serveInline ? contentType : "application/octet-stream",
			...(serveInline ? {} : { "content-disposition": "attachment" }),
			...(obj.contentLength
				? { "content-length": String(obj.contentLength) }
				: {}),
			// Session-gated: never cache in shared CDNs.
			"cache-control": "private, max-age=300",
		},
	});
});
