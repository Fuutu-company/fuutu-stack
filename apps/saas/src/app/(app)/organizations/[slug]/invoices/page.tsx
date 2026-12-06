import {
	requireOrgMembership,
	requireOrgSettingsSection,
} from "@/lib/auth-server";
import { InvoiceList } from "@/modules/app/invoices/components/invoice-list";

interface Props {
	params: Promise<{ slug: string }>;
}

export default async function OrgInvoicesPage({ params }: Props) {
	const { slug } = await params;
	// The [slug] layout stays cached on a soft navigation (QA N10).
	await requireOrgMembership(slug);
	await requireOrgSettingsSection(slug, "billing");
	return (
		<div className="mx-auto max-w-4xl">
			<InvoiceList slug={slug} />
		</div>
	);
}
