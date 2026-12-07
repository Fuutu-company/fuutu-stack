import { expectNonEmptyString } from "@fuutu/test-utils";
import { describe, expect, it } from "vitest";
import type {
	CheckoutInput,
	CustomerInput,
	PaymentProvider,
	PortalInput,
} from "../types";

export interface PaymentProviderContractOptions {
	/** "shape": structural only, for real providers covered by their own SDK mocks. */
	readonly behavior: "resolves" | "throws" | "shape";
	readonly throwsContains?: string;
}

/** Shared contract every PaymentProvider must satisfy. */
export function testPaymentProviderContract(
	id: string,
	createProvider: () => PaymentProvider,
	options: PaymentProviderContractOptions,
): void {
	const checkoutInput: CheckoutInput = {
		priceId: "price_test",
		userId: "user_test",
	};
	const portalInput: PortalInput = {
		customerId: "cust_test",
	};
	const customerInput: CustomerInput = {
		userId: "user_test",
		email: "test@test.com",
	};

	describe(`PaymentProvider contract — ${id}`, () => {
		it("exposes a non-empty id", () => {
			const provider = createProvider();
			expectNonEmptyString(provider.id);
		});

		it("parseWebhook is a function", () => {
			const provider = createProvider();
			expect(typeof provider.parseWebhook).toBe("function");
		});

		it("createCustomer is a function", () => {
			const provider = createProvider();
			expect(typeof provider.createCustomer).toBe("function");
		});

		it("implements every PaymentProvider method", () => {
			const provider = createProvider();
			for (const method of [
				"createCheckoutLink",
				"createCustomerPortalLink",
				"createCustomer",
				"cancelSubscription",
				"parseWebhook",
			] as const) {
				expect(typeof provider[method]).toBe("function");
			}
		});

		if (options.behavior === "resolves") {
			it("createCheckoutLink() returns { url }", async () => {
				const provider = createProvider();
				const result = await provider.createCheckoutLink(checkoutInput);
				expect(typeof result.url).toBe("string");
				expect(result.url.length).toBeGreaterThan(0);
			});

			it("createCustomerPortalLink() returns { url }", async () => {
				const provider = createProvider();
				const result = await provider.createCustomerPortalLink(portalInput);
				expect(typeof result.url).toBe("string");
				expect(result.url.length).toBeGreaterThan(0);
			});

			it("createCustomer() returns { customerId }", async () => {
				const provider = createProvider();
				const result = await provider.createCustomer(customerInput);
				expect(typeof result.customerId).toBe("string");
				expect(result.customerId.length).toBeGreaterThan(0);
			});

			it("cancelSubscription() resolves", async () => {
				const provider = createProvider();
				await expect(
					provider.cancelSubscription("sub_test"),
				).resolves.toBeUndefined();
			});
		} else if (options.behavior === "throws") {
			it("createCheckoutLink() throws", async () => {
				const provider = createProvider();
				await expect(
					provider.createCheckoutLink(checkoutInput),
				).rejects.toThrow(options.throwsContains ?? "not implemented");
			});

			it("createCustomerPortalLink() throws", async () => {
				const provider = createProvider();
				await expect(
					provider.createCustomerPortalLink(portalInput),
				).rejects.toThrow(options.throwsContains ?? "not implemented");
			});

			it("createCustomer() throws", async () => {
				const provider = createProvider();
				await expect(provider.createCustomer(customerInput)).rejects.toThrow(
					options.throwsContains ?? "not implemented",
				);
			});

			it("cancelSubscription() throws", async () => {
				const provider = createProvider();
				await expect(provider.cancelSubscription("sub_test")).rejects.toThrow(
					options.throwsContains ?? "not implemented",
				);
			});

			it("parseWebhook() throws", async () => {
				const provider = createProvider();
				const request = new Request("https://app.test/api/webhooks/payments", {
					method: "POST",
					body: "{}",
				});
				await expect(provider.parseWebhook(request)).rejects.toThrow(
					options.throwsContains ?? "not implemented",
				);
			});
		}
	});
}
