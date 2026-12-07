// Review browsers only: keeps the `window.name` "fuutu-review:[id label]" prefix in the title on every page.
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
