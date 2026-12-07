import { updatePaymentsCustomerId } from "@fuutu/db";
import { createLogger } from "@fuutu/logs";
import { resolvePaymentProvider } from "./resolve";

const log = createLogger({ scope: "payments:customers" });

/**
 * Create the provider customer for a new user (`user.create.after` hook).
 * Best-effort: signup must not block on the provider; checkout creates one later.
 */
export async function createCustomerForUser(user: {
	id: string;
	email: string;
	name?: string;
}): Promise<void> {
	try {
		const provider = resolvePaymentProvider();
		const { customerId } = await provider.createCustomer({
			userId: user.id,
			email: user.email,
			name: user.name,
		});
		await updatePaymentsCustomerId(user.id, customerId);
		log.info("created provider customer on signup", {
			userId: user.id,
			provider: provider.id,
			customerId,
		});
	} catch (err) {
		log.warn(
			"createCustomerForUser failed — user created without provider customer",
			{
				userId: user.id,
				err: String(err),
			},
		);
	}
}
