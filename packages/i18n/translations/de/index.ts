import common from "./common/index";
import docs from "./docs/index";
import marketing from "./marketing/index";
import saas from "./saas/index";

export default {
	...common,
	...marketing,
	...saas,
	// Nested: docs `nav`/`home` would collide with marketing's.
	docs,
} as const;
