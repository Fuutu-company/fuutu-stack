import { type PaymentProvider, PaymentsDisabledError } from "../types";

// Inactive skeletons: every method rejects with `PaymentsDisabledError`
// ("payments off", distinct from "misconfigured"). Docs: payments/providers
function makeSkeleton(id: string): PaymentProvider {
	const reject = (fn: string): Promise<never> =>
		Promise.reject(
			new PaymentsDisabledError(
				`[payments:${id}] ${fn}() not implemented — this provider is a skeleton. Activate it via paymentsConfig.provider and wire the SDK.`,
			),
		);
	return {
		id,
		ownsSeatSync: false,
		createCheckoutLink: () => reject("createCheckoutLink"),
		createCustomerPortalLink: () => reject("createCustomerPortalLink"),
		createCustomer: () => reject("createCustomer"),
		cancelSubscription: () => reject("cancelSubscription"),
		parseWebhook: () => reject("parseWebhook"),
	};
}

export const noopPaymentProvider = makeSkeleton("noop");
