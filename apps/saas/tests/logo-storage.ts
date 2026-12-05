import { expect, type Locator, type Page } from "@playwright/test";

/**
 * Storage is not part of the E2E stack. This stands in for it on one
 * page: the presign answers with a local PUT URL, the PUT keeps the bytes
 * the app sent, and `/image-proxy/organization-logos/...` serves them back
 * with the content type the app presigned. Create and logo update stay
 * real, so the org's stored `logo` URL is what the UI renders.
 */
export async function fakeLogoStorage(page: Page, baseURL: string) {
	const objects = new Map<string, { type: string; body: Buffer }>();
	const presigns: { key: string; contentType: string }[] = [];

	await page.route("**/api/rpc/storage/upload/createPresigned", (route) => {
		const { json } = route.request().postDataJSON() as {
			json: { key: string; contentType: string };
		};
		presigns.push({ key: json.key, contentType: json.contentType });
		return route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify({
				json: {
					url: `${baseURL}/e2e-logo-put/${json.key}`,
					headers: { "content-type": json.contentType },
				},
			}),
		});
	});
	await page.route("**/e2e-logo-put/**", (route) => {
		const key = new URL(route.request().url()).pathname.split("/").pop() ?? "";
		const presign = presigns.find((p) => p.key === key);
		objects.set(key, {
			type: presign?.contentType ?? "application/octet-stream",
			body: route.request().postDataBuffer() ?? Buffer.alloc(0),
		});
		return route.fulfill({ status: 200 });
	});
	await page.route("**/image-proxy/organization-logos/**", (route) => {
		const key = new URL(route.request().url()).pathname.split("/").pop() ?? "";
		const object = objects.get(key);
		if (!object) return route.fulfill({ status: 404 });
		return route.fulfill({
			status: 200,
			contentType: object.type,
			body: object.body,
		});
	});

	return { presigns, objects };
}

/** A real 16×16 image of `type`, drawn by the browser. */
export async function makeImage(
	page: Page,
	type: "image/png" | "image/jpeg",
): Promise<Buffer> {
	const dataUrl = await page.evaluate((mime) => {
		const canvas = document.createElement("canvas");
		canvas.width = 16;
		canvas.height = 16;
		const ctx = canvas.getContext("2d");
		if (ctx) {
			ctx.fillStyle = "#d9502a";
			ctx.fillRect(0, 0, 16, 16);
		}
		return canvas.toDataURL(mime);
	}, type);
	return Buffer.from(dataUrl.split(",")[1] ?? "", "base64");
}

/** The image has loaded and decoded (a broken image has no width). */
export async function expectImageLoaded(img: Locator): Promise<void> {
	await expect(img).toBeVisible();
	await expect
		.poll(() => img.evaluate((el) => (el as HTMLImageElement).naturalWidth))
		.toBeGreaterThan(0);
}
