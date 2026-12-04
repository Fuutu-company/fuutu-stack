"use client";

import type { AuthMethods } from "@fuutu/auth/methods";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@fuutu/ui";
import { PreviewFrame } from "@shared/components/preview-frame";
import { useTranslations } from "next-intl";
import { AuthForgotPassword } from "@/modules/auth/components/auth-forgot-password";
import { AuthSignIn } from "@/modules/auth/components/auth-sign-in";
import { AuthSignUp } from "@/modules/auth/components/auth-sign-up";

/**
 * The real sign-in, sign-up and forgot-password forms with the methods the
 * server serves. One form at a time (tabs unmount the others, so field ids
 * stay unique); the frame keeps every form and button inert.
 */
export function AuthPreview({ methods }: { methods: AuthMethods }) {
	const t = useTranslations("designSystem.patterns.auth");

	return (
		<Tabs defaultValue="sign-in" className="gap-6">
			<TabsList aria-label={t("tabsLabel")}>
				<TabsTrigger value="sign-in">{t("signIn")}</TabsTrigger>
				<TabsTrigger value="sign-up">{t("signUp")}</TabsTrigger>
				<TabsTrigger value="forgot-password">{t("forgotPassword")}</TabsTrigger>
			</TabsList>
			<PreviewFrame
				role="group"
				aria-label={t("frameLabel")}
				className="flex justify-center rounded-xl border bg-background px-4 py-10 sm:p-10"
			>
				<div className="w-full max-w-md">
					<TabsContent value="sign-in">
						<AuthSignIn methods={methods} titleAs="h4" />
					</TabsContent>
					<TabsContent value="sign-up">
						<AuthSignUp methods={methods} titleAs="h4" />
					</TabsContent>
					<TabsContent value="forgot-password">
						<AuthForgotPassword titleAs="h4" />
					</TabsContent>
				</div>
			</PreviewFrame>
		</Tabs>
	);
}
