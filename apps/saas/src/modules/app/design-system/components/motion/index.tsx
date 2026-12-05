import { getTranslations } from "next-intl/server";
import { richCode } from "../design-section";
import { DesignSubsection } from "../design-subsection";
import {
	ButtonStatusDemo,
	MotionCurves,
	MotionDurations,
	RevealDemo,
	SuccessCheckDemo,
	TabsSwitchDemo,
} from "./motion-demos";

/** /design → Motion: the tokens and every animated component, live. */
export async function MotionShowcase() {
	const t = await getTranslations("designSystem.motion");
	return (
		<div className="space-y-10">
			<div className="grid gap-10 lg:grid-cols-2">
				<DesignSubsection
					title={t("tokens.durations")}
					description={t.rich("tokens.description", richCode)}
				>
					<MotionDurations />
				</DesignSubsection>
				<DesignSubsection
					title={t("tokens.curves")}
					description={t.rich("tokens.curvesDescription", richCode)}
				>
					<MotionCurves />
				</DesignSubsection>
			</div>
			<div className="grid gap-10 lg:grid-cols-2">
				<DesignSubsection
					title={t("button.title")}
					description={t.rich("button.description", richCode)}
				>
					<ButtonStatusDemo />
				</DesignSubsection>
				<DesignSubsection
					title={t("check.title")}
					description={t.rich("check.description", richCode)}
				>
					<SuccessCheckDemo />
				</DesignSubsection>
				<DesignSubsection
					title={t("tabs.title")}
					description={t.rich("tabs.description", richCode)}
				>
					<TabsSwitchDemo />
				</DesignSubsection>
				<DesignSubsection
					title={t("reveal.title")}
					description={t.rich("reveal.description", richCode)}
				>
					<RevealDemo />
				</DesignSubsection>
			</div>
		</div>
	);
}
