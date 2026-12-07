"use client";

import { authClient } from "@fuutu/auth/client";
import type { McpConsentRequest } from "@fuutu/auth/mcp-consent";
import { config } from "@fuutu/config";
import { createLogger } from "@fuutu/logs";
import { AreaIcon, AuthCard, Badge, Button } from "@fuutu/ui";
import { Check, KeyRound, ShieldAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

const log = createLogger({ scope: "auth-oauth-consent" });

const KNOWN_SCOPES = ["openid", "profile", "email", "offline_access"] as const;
type KnownScope = (typeof KNOWN_SCOPES)[number];

const isKnownScope = (scope: string): scope is KnownScope =>
	(KNOWN_SCOPES as readonly string[]).includes(scope);

/** Request details are resolved server-side; the client plugin forwards the signed query. */
export function OAuthConsent({
	request,
}: {
	request: McpConsentRequest | null;
}) {
	const t = useTranslations("auth.consent");
	const [submitting, setSubmitting] = useState(false);
	const [error, setError] = useState(false);
	const [unverifiedEmail, setUnverifiedEmail] = useState(false);

	async function respond(accept: boolean) {
		setSubmitting(true);
		try {
			// The session cookie cache can still say "unverified" for a minute after the email link.
			await authClient.getSession({ query: { disableCookieCache: true } });
			const res = await authClient.oauth2.consent({ accept });
			if (res.error?.code === "EMAIL_NOT_VERIFIED") {
				// Not final: the verification link brings the user back here to allow again.
				setUnverifiedEmail(true);
				setSubmitting(false);
			} else if (res.error) {
				setError(true);
				setSubmitting(false);
			}
		} catch (e) {
			log.error("oauth consent failed", { err: e });
			setError(true);
			setSubmitting(false);
		}
	}

	if (!request || error) {
		return (
			<AuthCard title={t("errorTitle")}>
				<p className="text-muted-foreground text-sm">{t("error")}</p>
			</AuthCard>
		);
	}

	const client = request.clientName ?? t("unknownClient");
	const appName = config.app.name;

	return (
		<AuthCard
			title={t("title", { client })}
			description={t("description", { client, appName })}
		>
			<div className="space-y-6">
				<AreaIcon area="api">
					<KeyRound />
				</AreaIcon>

				{request.unverified && (
					<div
						className="space-y-1 rounded-xl border border-warning/50 bg-warning/10 p-3"
						data-testid="consent-unverified"
					>
						<Badge
							variant="outline"
							className="gap-1 border-transparent bg-warning text-warning-foreground"
						>
							<ShieldAlert className="size-3" />
							{t("unverified")}
						</Badge>
						<p className="text-muted-foreground text-xs">
							{t("unverifiedHint")}
						</p>
					</div>
				)}

				<dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
					<dt className="text-muted-foreground">{t("redirectsTo")}</dt>
					<dd
						className="break-all font-medium font-mono"
						data-testid="consent-redirect-host"
					>
						{request.redirectHost}
					</dd>
					{request.clientHost && (
						<>
							<dt className="text-muted-foreground">{t("website")}</dt>
							<dd className="break-all font-mono">{request.clientHost}</dd>
						</>
					)}
				</dl>

				<div className="space-y-1 text-sm">
					<p className="font-medium">
						{request.organizationName
							? t("statementOrg", {
									client,
									appName,
									organization: request.organizationName,
								})
							: t("statement", { client, appName })}
					</p>
					{request.scopes.includes("offline_access") && (
						<p className="text-muted-foreground">{t("offlineAccess")}</p>
					)}
				</div>

				{request.scopes.length > 0 && (
					<div className="space-y-3">
						<p className="font-medium text-sm">{t("requestedAccess")}</p>
						<ul className="space-y-2">
							{request.scopes.map((scope) => (
								<li key={scope} className="flex items-start gap-2 text-sm">
									<Check className="mt-0.5 size-4 shrink-0 text-primary" />
									<span>
										{isKnownScope(scope) ? t(`scopes.${scope}`) : scope}
									</span>
								</li>
							))}
						</ul>
					</div>
				)}
				{unverifiedEmail && (
					<p
						role="alert"
						className="rounded-xl border border-warning/50 bg-warning/10 p-3 text-sm"
						data-testid="consent-verify-email"
					>
						{t("verifyEmail")}
					</p>
				)}
				<p className="text-muted-foreground text-xs">{t("notice")}</p>
				<div className="grid grid-cols-2 gap-3">
					<Button
						variant="outline"
						onClick={() => respond(false)}
						disabled={submitting}
					>
						{t("deny")}
					</Button>
					<Button onClick={() => respond(true)} disabled={submitting}>
						{submitting ? t("submitting") : t("allow")}
					</Button>
				</div>
			</div>
		</AuthCard>
	);
}
