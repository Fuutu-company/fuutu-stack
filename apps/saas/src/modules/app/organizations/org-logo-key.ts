import { slugify } from "@fuutu/utils";

/** Random suffix, so a logo key can't be guessed or claimed in advance. */
export function orgLogoKey(fileName: string): string {
	return `${slugify(fileName) || "logo"}-${crypto.randomUUID()}`;
}
