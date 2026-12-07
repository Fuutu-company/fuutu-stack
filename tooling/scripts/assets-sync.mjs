#!/usr/bin/env node
/**
 * Brand asset pipeline: generates favicons and icons from packages/config/assets/logo.svg
 * and copies them into every app's public/. `--skip=a.svg,b.png` leaves files untouched.
 * Docs: ui/branding
 */

import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, "../..");
const assets = join(root, "packages/config/assets");

const SOURCE_SVG = "logo.svg";
const SOURCE_OG = "og-image.png";

const GENERATED_PNGS = [
	{ file: "favicon-96x96.png", size: 96 },
	{ file: "apple-touch-icon.png", size: 180 },
	{ file: "web-app-manifest-192x192.png", size: 192 },
	{ file: "web-app-manifest-512x512.png", size: 512 },
];

const GENERATED_SVGS = ["favicon.svg"];

const APPS = ["saas", "marketing", "docs", "mail-preview"];

function destDir(file) {
	if (file === "logo.svg" || file === "og-image.png") return "";
	return "favicon";
}

const skipArg = process.argv.find((a) => a.startsWith("--skip="));
const skipSet = new Set(
	skipArg
		? skipArg
				.slice("--skip=".length)
				.split(",")
				.map((s) => s.trim())
				.filter(Boolean)
		: [],
);

function log(action, msg) {
	console.log(`  ${action.padEnd(6)} ${msg}`);
}

function isSkipped(file) {
	return skipSet.has(file);
}

function copyToApps(file) {
	if (isSkipped(file)) {
		log("SKIP", `${file} (--skip)`);
		return;
	}
	const src = join(assets, file);
	if (!existsSync(src)) {
		log("WARN", `${file} (source missing)`);
		return;
	}
	const sub = destDir(file);
	for (const app of APPS) {
		const dest = join(root, "apps", app, "public", sub, file);
		mkdirSync(dirname(dest), { recursive: true });
		copyFileSync(src, dest);
		const relPath = sub
			? `${app}/public/${sub}/${file}`
			: `${app}/public/${file}`;
		log("COPY", relPath);
	}
}

async function generate() {
	console.log("\n\u{1F3A8}  Generating derived assets from logo.svg\n");

	const logoSrc = join(assets, SOURCE_SVG);
	if (!existsSync(logoSrc)) {
		log("WARN", `${SOURCE_SVG} not found — skipping generation`);
		return;
	}

	for (const file of GENERATED_SVGS) {
		if (isSkipped(file)) {
			log("SKIP", `${file} (--skip)`);
			continue;
		}
		const dest = join(assets, file);
		copyFileSync(logoSrc, dest);
		log("GEN", `${file}  (= ${SOURCE_SVG})`);
	}

	const sharp = (await import("sharp")).default;
	for (const { file, size } of GENERATED_PNGS) {
		if (isSkipped(file)) {
			log("SKIP", `${file} (--skip)`);
			continue;
		}
		const dest = join(assets, file);
		const svgBuf = readFileSync(logoSrc);
		await sharp(svgBuf, { density: 384 })
			.resize(size, size, {
				fit: "contain",
				background: { r: 0, g: 0, b: 0, alpha: 0 },
			})
			.png()
			.toFile(dest);
		log("GEN", `${file}  (${size}×${size})`);
	}
}

function sync() {
	console.log("\n\u{1F4E4}  Syncing to apps\n");

	for (const file of [...GENERATED_SVGS, SOURCE_SVG]) {
		copyToApps(file);
	}

	for (const { file } of GENERATED_PNGS) {
		copyToApps(file);
	}

	copyToApps(SOURCE_OG);
}

const skipNote =
	skipSet.size > 0 ? `\n  Skipping: ${[...skipSet].join(", ")}\n` : "";

console.log(
	`\n\u2500\u2500 Fuutu Stack — asset pipeline \u2500\u2500${skipNote}`,
);

await generate();
sync();

console.log("\nDone.\n");
