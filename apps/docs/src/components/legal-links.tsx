import { getTranslations } from "next-intl/server";
import { getLegalLinks } from "@/lib/legal-links";

/** § 5 DDG: imprint and privacy must be reachable from every page. */
export async function LegalLinks({
	locale,
	className,
}: {
	locale: string;
	className: string;
}) {
	const legal = getLegalLinks(locale);
	if (!legal) return null;
	const t = await getTranslations({ locale, namespace: "legal" });
	return (
		<>
			<a href={legal.imprint} className={className}>
				{t("imprint")}
			</a>
			<a href={legal.privacy} className={className}>
				{t("privacy")}
			</a>
		</>
	);
}
