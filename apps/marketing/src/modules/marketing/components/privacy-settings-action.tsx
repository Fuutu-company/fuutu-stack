"use client";

import { openConsentBanner } from "@fuutu/analytics/consent";
import { Slot } from "@radix-ui/react-slot";
import type { ReactElement } from "react";

export function PrivacySettingsAction({ trigger }: { trigger: ReactElement }) {
	// Slot, not cloneElement: a lazy server-component trigger becomes `undefined` in dev.
	return <Slot onClick={openConsentBanner}>{trigger}</Slot>;
}
