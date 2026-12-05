import { personalCreditsEnabled } from "@fuutu/payments/config";
import { notFound } from "next/navigation";
import { CreditBalanceView } from "@/modules/app/credits/credit-balance-view";

export default function CreditsPage() {
	// Off with credits, and in forced organizations mode (QA N4).
	if (!personalCreditsEnabled()) notFound();
	return (
		<div className="mx-auto max-w-4xl space-y-6">
			<CreditBalanceView />
		</div>
	);
}
