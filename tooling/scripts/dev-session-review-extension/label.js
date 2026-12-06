// Loaded only into the review browsers of `pnpm dev:session review`.
// The review command marks each tab with window.name = "fuutu-review:[id label]";
// window.name survives same-site navigation, so the prefix stays on every page
// the reviewer clicks to. Tabs without the marker are left alone.
(() => {
	const PREFIX = "fuutu-review:";
	const name = window.name || "";
	if (!name.startsWith(PREFIX)) return;
	const tag = name.slice(PREFIX.length);
	const apply = () => {
		if (document.title.startsWith(`${tag} `) || document.title === tag) return;
		const rest = document.title.replace(/^\[[^\]]*\]\s*/, "");
		document.title = rest ? `${tag} ${rest}` : tag;
	};
	apply();
	// Client-side navigations change the title without a new document.
	setInterval(apply, 500);
})();
