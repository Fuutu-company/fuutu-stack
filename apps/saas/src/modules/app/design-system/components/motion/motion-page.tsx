"use client";

import { Card, Switch, useMotionPreference } from "@fuutu/ui";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useId } from "react";
import { richCode } from "../design-section";
import { Compare } from "./compare";
import {
	ButtonDemo,
	ButtonDemoBefore,
	CounterDemo,
	ListDemo,
	RevealDemo,
	RouteDemo,
	SuccessCheckDemo,
	SwitchDemo,
	TabsDemo,
} from "./demos";
import { MotionTokens } from "./tokens";

/** /design/motion — tokens and every micro-interaction, without and with. */
export function MotionShowcase() {
	const t = useTranslations("designSystem.motion");
	const [on, setOn] = useMotionPreference();
	const switchId = useId();

	return (
		<div className="space-y-6">
			<Card className="flex-row flex-wrap items-center justify-between gap-4 p-6">
				<div className="min-w-0 max-w-xl space-y-1">
					<label htmlFor={switchId} className="font-bold text-sm">
						{t("toggle.label")}
					</label>
					<p className="text-muted-foreground text-xs leading-5">
						{t.rich("toggleHint", richCode)}
					</p>
				</div>
				<div className="flex items-center gap-3">
					<span className="font-semibold text-sm" aria-hidden="true">
						{on ? t("toggle.on") : t("toggle.off")}
					</span>
					<Switch
						id={switchId}
						checked={on}
						onCheckedChange={setOn}
						data-testid="motion-toggle"
					/>
				</div>
			</Card>

			<MotionTokens description={t.rich("tokens.description", richCode)} />

			<div className="grid gap-6 2xl:grid-cols-2">
				<Compare
					title={t("demos.button.title")}
					description={t("demos.button.description")}
					before={<ButtonDemoBefore />}
					render={() => <ButtonDemo />}
				/>
				<Compare
					title={t("demos.list.title")}
					description={t("demos.list.description")}
					render={(scope, motion) => (
						<ListDemo scope={scope} optimistic={motion} />
					)}
				/>
				<Compare
					title={t("demos.counter.title")}
					description={t("demos.counter.description")}
					before={<CounterDemo animated={false} />}
					render={() => <CounterDemo animated />}
				/>
				<Compare
					title={t("demos.tabs.title")}
					description={t("demos.tabs.description")}
					render={() => <TabsDemo />}
				/>
				<Compare
					title={t("demos.switch.title")}
					description={t("demos.switch.description")}
					render={() => <SwitchDemo />}
				/>
				<Compare
					title={t("demos.reveal.title")}
					description={t("demos.reveal.description")}
					before={<RevealDemo animated={false} />}
					render={() => <RevealDemo animated />}
				/>
				<Compare
					title={t("demos.check.title")}
					description={t("demos.check.description")}
					render={() => <SuccessCheckDemo />}
				/>
				<Compare
					title={t("demos.route.title")}
					description={
						<>
							{t.rich("demos.route.description", richCode)}{" "}
							{t("demos.route.hint")}{" "}
							<Link
								href="/dashboard"
								className="font-semibold text-primary underline-offset-4 hover:underline"
							>
								{t("demos.route.dashboard")}
							</Link>
						</>
					}
					render={() => <RouteDemo />}
				/>
			</div>
		</div>
	);
}
