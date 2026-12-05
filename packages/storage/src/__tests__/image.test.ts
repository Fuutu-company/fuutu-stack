import { describe, expect, it, vi } from "vitest";
import { IMAGE_UPLOAD_TYPES, readImageUpload, sniffImageType } from "../image";

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0];
const JPEG = [0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1];
const GIF = [...Buffer.from("GIF89a"), 1, 0, 1, 0, 0, 0];
const WEBP = [...Buffer.from("RIFF"), 0, 0, 0, 0, ...Buffer.from("WEBPVP8 ")];
const AVIF = [0, 0, 0, 0x20, ...Buffer.from("ftypavif"), 0, 0, 0, 0];
const SVG = [...Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')];

function file(bytes: number[], type = "image/png", name = "logo.png"): File {
	return new File([new Uint8Array(bytes)], name, { type });
}

describe("sniffImageType", () => {
	it.each([
		["image/png", PNG],
		["image/jpeg", JPEG],
		["image/gif", GIF],
		["image/webp", WEBP],
		["image/avif", AVIF],
	])("recognises %s by its signature", (type, bytes) => {
		expect(sniffImageType(new Uint8Array(bytes))).toBe(type);
	});

	it("refuses SVG, text and truncated input", () => {
		expect(sniffImageType(new Uint8Array(SVG))).toBeNull();
		expect(sniffImageType(new Uint8Array(Buffer.from("hello world!")))).toBe(
			null,
		);
		expect(sniffImageType(new Uint8Array([0x89, 0x50]))).toBeNull();
	});

	it("never lists SVG as an upload type", () => {
		expect(IMAGE_UPLOAD_TYPES).not.toContain("image/svg+xml");
	});
});

describe("readImageUpload", () => {
	it("returns an in-memory copy typed by its bytes, not by the file label", async () => {
		const result = await readImageUpload(file(JPEG, "image/png"), {
			maxBytes: 1024,
		});
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.type).toBe("image/jpeg");
		expect(result.image.type).toBe("image/jpeg");
		expect(result.image.size).toBe(JPEG.length);
	});

	it.each([
		["PNG", PNG],
		["GIF", GIF],
		["WebP", WEBP],
		["AVIF", AVIF],
	])("accepts %s", async (_label, bytes) => {
		const result = await readImageUpload(file(bytes, ""), { maxBytes: 1024 });
		expect(result.ok).toBe(true);
	});

	it("refuses a file over the size cap without reading it", async () => {
		const big = file(PNG);
		const read = vi.spyOn(big, "arrayBuffer");
		const result = await readImageUpload(big, { maxBytes: 4 });
		expect(result).toEqual({ ok: false, error: "tooLarge" });
		expect(read).not.toHaveBeenCalled();
	});

	it("refuses SVG and non-images as unsupported", async () => {
		expect(
			await readImageUpload(file(SVG, "image/svg+xml", "logo.svg"), {
				maxBytes: 1024,
			}),
		).toEqual({ ok: false, error: "unsupported" });
		expect(
			await readImageUpload(
				file([...Buffer.from("not an image")], "text/plain"),
				{
					maxBytes: 1024,
				},
			),
		).toEqual({ ok: false, error: "unsupported" });
	});

	it("refuses a type the caller does not allow", async () => {
		const result = await readImageUpload(file(GIF, "image/gif"), {
			maxBytes: 1024,
			allowed: ["image/png", "image/jpeg"],
		});
		expect(result).toEqual({ ok: false, error: "unsupported" });
	});

	// Regression: an online-only cloud file (OneDrive/iCloud placeholder)
	// was accepted by the picker, showed "Remove" without a preview, and
	// its upload failed after the org was created.
	it("reports a file the browser cannot read as unreadable", async () => {
		const placeholder = file(PNG);
		vi.spyOn(placeholder, "arrayBuffer").mockRejectedValue(
			new DOMException("could not be read", "NotReadableError"),
		);
		const result = await readImageUpload(placeholder, { maxBytes: 1024 });
		expect(result).toEqual({ ok: false, error: "unreadable" });
	});

	it("gives up on a read that never finishes", async () => {
		vi.useFakeTimers();
		try {
			const stuck = file(PNG);
			vi.spyOn(stuck, "arrayBuffer").mockReturnValue(new Promise(() => {}));
			const pending = readImageUpload(stuck, { maxBytes: 1024, timeoutMs: 50 });
			await vi.advanceTimersByTimeAsync(60);
			expect(await pending).toEqual({ ok: false, error: "unreadable" });
		} finally {
			vi.useRealTimers();
		}
	});

	it("treats an empty file as unreadable", async () => {
		expect(await readImageUpload(file([]), { maxBytes: 1024 })).toEqual({
			ok: false,
			error: "unreadable",
		});
	});
});
