import { readFileSync } from "node:fs";
import { resolve } from "node:path";

type FontRole = "heading" | "sans" | "mono";

const read = (relative: string): string =>
	readFileSync(resolve(__dirname, relative), "utf8");

/** Follows `--font-<role>` in brand.css to its `next/font` constructor in fonts.ts. */
export function expectedFontFamily(role: FontRole): RegExp {
	const brand = read("../../../packages/config/brand.css");
	const declaration = new RegExp(`--font-${role}:\\s*var\\((--[\\w-]+)`).exec(
		brand,
	);
	const variable = declaration?.[1];
	if (!variable) throw new Error(`brand.css has no --font-${role} var()`);

	const fonts = read("../src/app/fonts.ts");
	const binding = new RegExp(
		`(\\w+)\\(\\{[^}]*variable:\\s*"${variable}"`,
	).exec(fonts);
	const name = binding?.[1];
	if (!name) throw new Error(`fonts.ts binds no font to ${variable}`);

	return new RegExp(name.split("_").join("[_ ]"), "i");
}
