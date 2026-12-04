import { OrgConceptPrototype } from "@app/org-concept";
import { config } from "@fuutu/config";
import { PageHeader } from "@fuutu/ui";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

/**
 * Concept prototype (org flows + personal vs org home). Lives behind the
 * design-system flag like `/design`, so it never ships to production.
 */
export default async function OrgConceptPage() {
	if (!config.features.designSystem) notFound();
	const t = await getTranslations("orgConcept");

	return (
		<div className="mx-auto max-w-7xl space-y-6">
			<PageHeader title={t("title")} description={t("description")} />
			<OrgConceptPrototype />
		</div>
	);
}
