import type { PostFrontmatter } from "../index";

export const frontmatter: PostFrontmatter = {
	title: "Welcome to Fuutu",
	description:
		"A short introduction to the Fuutu Stack — what's inside, what isn't, and how to ship in days instead of months.",
	publishedAt: "2026-04-26",
	authors: ["Fuutu Team"],
	tags: ["announcements"],
	translations: {
		de: {
			title: "Willkommen bei Fuutu",
			description:
				"Eine kurze Einführung in den Fuutu Stack — was drin ist, was nicht, und wie du in Tagen statt Monaten live gehst.",
		},
	},
	cover: {
		// Kit-made illustration (source: `welcome-cover.svg` next to it).
		src: "/blog/welcome-cover.png",
		alt: {
			en: "Illustration: four stacked layers in blue, green, lilac and yellow — the building blocks of the Fuutu Stack.",
			de: "Illustration: vier gestapelte Ebenen in Blau, Grün, Flieder und Gelb — die Bausteine des Fuutu Stack.",
		},
		credit: "Fuutu Team",
		blurDataUrl:
			"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAJCAYAAAA7KqwyAAAACXBIWXMAAAsTAAALEwEAmpwYAAABaElEQVQokY2SS0sCcRTF52Pk2xkfM5pvR9MsTZM0iSgIat0HKDft2tgmiBB6mIuIwhYFaWVEQSsNsQjLjIywoDa66UOcmH8Lx0JoceAu7j3nx72X6lFZ8FsStRVS2gGZhodM64Zc20ck1DKNC1LGCQltJ71Ux7AwyDhJs0LfDyU3CJUhADMfgS80Tmol54eS9UGu8xAzSpwqJMp1XrB8FGpjEBZ3DImlBbzebeCjuom97UUEIlNgTGEYnTEoWF/bQMo4iKuQqjaGwJhHcJlbRutlB83nNJpPW3ivJHF9sQp+YAy0KUyIqLbBT7qK84PuHYbGGkVmt4jGQwFfb2do1rOoFU9xfHADu3eaBAiUlJhAofd2ECTy+ziv1VF5bKFcaiBbvMfKVQ5m/8RfAvEOdJYhsLYw5teOkCpXcfhZQ6Z+i2ShhHjqBAbPJDhXtHMH3a5gDc5gbj2HeDoPfnS2+xXEktK2f//BN9oDBpsleBWAAAAAAElFTkSuQmCC",
	},
};

export default function WelcomePost() {
	return (
		<>
			<p>
				Welcome — and thanks for taking Fuutu for a spin. This first post is
				deliberately short: it exists so the blog route, sitemap, and OG-image
				generator have something real to render before you write your own
				content.
			</p>
			<h2>What's inside</h2>
			<p>
				The kit ships with auth, payments, mail, storage, audit logging,
				rate-limiting, RBAC, i18n, file-based content collections and Playwright
				E2E tests — all wired against provider interfaces so you can swap any
				external service with a single config change. Background jobs run on the
				built-in cron runner (<code>@fuutu/cron</code>, triggered through{" "}
				<code>/api/cron</code>), and errors can drain to Sentry or Axiom through{" "}
				<code>@fuutu/logs</code>.
			</p>
			<h2>What's not inside</h2>
			<p>
				Real-time sockets and a feature-flag service are not part of the kit —
				add them behind your own provider interface when your product needs
				them.
			</p>
			<h2>Replace this post</h2>
			<p>
				Drop your own <code>.tsx</code> module into{" "}
				<code>packages/content/src/posts/</code>, register it in{" "}
				<code>src/index.tsx</code>, and add locale companions as{" "}
				<code>&lt;slug&gt;.&lt;locale&gt;.tsx</code>. The typed frontmatter
				contract lives in <code>@fuutu/content</code>.
			</p>
		</>
	);
}
