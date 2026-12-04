import { MotionShowcase } from "@app/design-system/components/motion/motion-page";
import { config } from "@fuutu/config";
import { PageHeader, PageTransition } from "@fuutu/ui";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

export default async function DesignMotionPage() {
	if (!config.features.designSystem) notFound();
	const t = await getTranslations("designSystem.motion");

	return (
		<PageTransition>
			<div className="mx-auto max-w-6xl space-y-8">
				<div className="space-y-3">
					<Link
						href="/design"
						className="font-medium text-primary text-sm underline-offset-4 hover:underline"
					>
						{t("back")}
					</Link>
					<PageHeader title={t("title")} description={t("intro")} />
				</div>
				<MotionShowcase />
			</div>
		</PageTransition>
	);
}
