import { config } from "@fuutu/config";
import type { BrowserContext, Page, Response } from "@playwright/test";
import { featureOff } from "./features";
import { expect, test } from "./fixtures";
import { createFreshUser } from "./fresh-user";

/**
 * A member removed from an organization while they are inside it.
 *
 * QA N10: a soft navigation to another org page (sidebar click) kept
 * rendering it — the `[slug]` layout that checks the membership is shared
 * by every org page and stays cached on the client, so the server rendered
 * only the new page, which did not check. Every org page now checks the
 * membership itself, on every render.
 *
 * QA N11: a hard reload answered 200 with a meta refresh — the
 * `/organizations` skeleton (`loading.tsx`) sat above the `[slug]` layout,
 * so its redirect ran inside a stream that had already begun. It answers a
 * real 307 now.
 */

const MEMBER = "member@fuutu.local";

interface RemovedMember {
	slug: string;
	orgName: string;
	ownerEmail: string;
	member: Page;
	memberContext: BrowserContext;
	/** Removes the member while their page stays open. */
	remove: () => Promise<void>;
	cleanup: () => Promise<void>;
}

async function memberOfFreshOrg(input: {
	browser: Parameters<typeof createFreshUser>[0]["browser"];
	baseURL: string;
	admin: Parameters<typeof createFreshUser>[0]["admin"];
	/** Their org role; settings links exist for admins only. */
	role?: "member" | "admin";
}): Promise<RemovedMember> {
	const origin = new URL(input.baseURL).origin;
	const headers = { origin };
	const owner = await createFreshUser(input);
	const memberContext = await input.browser.newContext({
		baseURL: input.baseURL,
		storageState: { cookies: [], origins: [] },
	});
	const cleanup = async () => {
		await memberContext.close();
		await owner.cleanup();
	};
	try {
		const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
		const slug = `e2e-lost-${suffix}`;
		// A name that appears nowhere but in the org's own data.
		const orgName = `Lostorg ${suffix}`;
		const created = await owner.context.request.post("/api/organizations", {
			data: { name: orgName, slug },
			headers,
		});
		expect(created.ok(), await created.text()).toBe(true);
		const orgId = ((await created.json()) as { id: string }).id;
		const invited = await owner.context.request.post(
			`/api/organizations/${orgId}/members/invite`,
			{ data: { email: MEMBER, role: input.role ?? "member" }, headers },
		);
		expect(invited.ok(), await invited.text()).toBe(true);
		const invitationId = ((await invited.json()) as { id: string }).id;

		await memberContext.addCookies([
			{ name: "fuutu.consent.v1", value: "granted", url: origin },
		]);
		const signIn = await memberContext.request.post("/api/auth/sign-in/email", {
			data: { email: MEMBER, password: "DevPassword!2345" },
			headers,
		});
		expect(signIn.ok()).toBe(true);
		const accepted = await memberContext.request.post(
			"/api/auth/organization/accept-invitation",
			{ data: { invitationId }, headers },
		);
		expect(accepted.ok(), await accepted.text()).toBe(true);
		const member = await memberContext.newPage();
		await member.goto(`/organizations/${slug}/dashboard`);
		await expect(member).toHaveURL(
			new RegExp(`/organizations/${slug}/dashboard$`),
		);
		await expect(member.getByText(orgName).first()).toBeVisible();

		return {
			slug,
			orgName,
			ownerEmail: owner.email,
			member,
			memberContext,
			cleanup,
			remove: async () => {
				const removed = await owner.context.request.delete(
					`/api/organizations/${orgId}/members/${encodeURIComponent(MEMBER)}`,
					{ headers },
				);
				expect(removed.ok(), await removed.text()).toBe(true);
			},
		};
	} catch (error) {
		await cleanup();
		throw error;
	}
}

/** Bodies of the org's RSC responses the page receives from now on. */
function orgRscBodies(page: Page, slug: string): Promise<string>[] {
	const bodies: Promise<string>[] = [];
	page.on("response", (response: Response) => {
		const url = new URL(response.url());
		if (
			url.pathname.startsWith(`/organizations/${slug}/`) &&
			url.searchParams.has("_rsc")
		) {
			bodies.push(response.text().catch(() => ""));
		}
	});
	return bodies;
}

const SOFT_TARGETS: {
	path: string;
	skip: () => [boolean, string];
	/** A plain member has no settings link (members never configure the org). */
	role?: "admin";
}[] = [
	{ path: "chat", skip: () => featureOff("aiChat") },
	{ path: "crm", skip: () => featureOff("crm") },
	{ path: "settings/general", skip: () => [false, ""], role: "admin" },
];

test.describe("removed from an organization while inside it", () => {
	test.skip(
		config.features.organizationsMode === "off",
		"Organizations are off",
	);

	for (const target of SOFT_TARGETS) {
		test(`a soft navigation to ${target.path} sends them home with a notice and no org data (QA N10)`, async ({
			browser,
			baseURL,
			request,
			isMobile,
		}) => {
			test.skip(isMobile, "the sidebar is a sheet on mobile");
			test.skip(...target.skip());
			const org = await memberOfFreshOrg({
				browser,
				baseURL: baseURL ?? "",
				admin: request,
				role: target.role,
			});
			try {
				const { member, slug } = org;
				const href = `/organizations/${slug}/${target.path}`;
				const link = member.locator(`a[href="${href}"]`).first();
				await expect(link).toBeAttached();
				await member.waitForLoadState("networkidle");
				const bodies = orgRscBodies(member, slug);

				await org.remove();
				// A client-side navigation: the `[slug]` layout stays cached.
				await link.evaluate((anchor: HTMLAnchorElement) => anchor.click());

				await expect
					.soft(member)
					.toHaveURL(/\/dashboard\?error=org-access-lost$/, {
						timeout: 15_000,
					});
				await expect
					.soft(member.getByText(/no longer have access to that organization/i))
					.toBeVisible();
				expect(bodies.length, "the navigation's RSC responses").toBeGreaterThan(
					0,
				);
				const leaked = (await Promise.all(bodies)).filter(
					(body) => body.includes(org.orgName) || body.includes(org.ownerEmail),
				);
				expect(leaked, "org data in an RSC response after removal").toEqual([]);
			} finally {
				await org.cleanup();
			}
		});
	}

	test("a hard reload answers a real 307 home with the notice, not a meta refresh (QA N11)", async ({
		browser,
		baseURL,
		request,
	}) => {
		const org = await memberOfFreshOrg({
			browser,
			baseURL: baseURL ?? "",
			admin: request,
		});
		try {
			await org.remove();
			const response = await org.memberContext.request.get(
				`/organizations/${org.slug}/dashboard`,
				{ maxRedirects: 0 },
			);
			const body = await response.text();
			expect(/http-equiv="refresh"/i.test(body), "meta refresh").toBe(false);
			expect(response.status()).toBe(307);
			expect(response.headers().location ?? "").toMatch(
				/^(https?:\/\/[^/]+)?\/dashboard\?error=org-access-lost$/,
			);
			expect(body).not.toContain(org.orgName);
		} finally {
			await org.cleanup();
		}
	});
});
