import type { CSSProperties } from "react";

export function enterStyle(index: number): CSSProperties {
	return { "--enter-index": index } as CSSProperties;
}
