"use client";

import { createLogger } from "@fuutu/logs";
import {
	Button,
	Checkbox,
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
	Field,
	FieldGroup,
	FieldLabel,
	Input,
} from "@fuutu/ui";
import { WEBHOOK_EVENTS, type WebhookEventType } from "@fuutu/webhooks/events";
import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { planGateMessage } from "@/lib/api-error";
import { orpc } from "@/utils/orpc";

const log = createLogger({ scope: "webhook-create-dialog" });

type CreatedWebhook = {
	id: string;
	url: string;
	events: string[];
	secret: string;
	isActive: boolean;
	createdAt: Date;
};

export function WebhookCreateDialog({
	organizationId,
	onCreated,
}: {
	organizationId: string;
	onCreated: (webhook: CreatedWebhook) => void;
}) {
	const t = useTranslations("webhooks");
	const tRoot = useTranslations();
	const tCommon = useTranslations("common");
	const [open, setOpen] = useState(false);
	const [url, setUrl] = useState("");
	const [events, setEvents] = useState<WebhookEventType[]>([]);
	const [creating, setCreating] = useState(false);
	const [error, setError] = useState<string | null>(null);

	function toggleEvent(event: WebhookEventType) {
		setEvents((prev) =>
			prev.includes(event) ? prev.filter((e) => e !== event) : [...prev, event],
		);
	}

	async function submit(e: React.FormEvent) {
		e.preventDefault();
		setCreating(true);
		setError(null);
		try {
			const result = await orpc.webhooks.create.call({
				organizationId,
				url,
				events,
			});
			setOpen(false);
			setUrl("");
			setEvents([]);
			onCreated(result as CreatedWebhook);
		} catch (err) {
			log.error("create failed", { err });
			setError(planGateMessage(err, tRoot, "webhooks.failed"));
		} finally {
			setCreating(false);
		}
	}

	return (
		<Dialog open={open} onOpenChange={setOpen}>
			<DialogTrigger asChild>
				<Button>
					<Plus className="size-4" />
					{t("create")}
				</Button>
			</DialogTrigger>
			<DialogContent className="sm:max-w-md" closeLabel={tCommon("close")}>
				<form onSubmit={submit} className="space-y-4">
					<DialogHeader>
						<DialogTitle>{t("createDialog.title")}</DialogTitle>
						<DialogDescription>
							{t("createDialog.description")}
						</DialogDescription>
					</DialogHeader>
					<Field>
						<FieldLabel htmlFor="webhook-url">
							{t("createDialog.urlLabel")}
						</FieldLabel>
						<Input
							id="webhook-url"
							type="url"
							value={url}
							onChange={(e) => setUrl(e.target.value)}
							placeholder={t("createDialog.urlPlaceholder")}
							required
						/>
					</Field>
					<Field>
						<FieldLabel>{t("createDialog.eventsLabel")}</FieldLabel>
						<FieldGroup className="grid grid-cols-2 gap-2">
							{WEBHOOK_EVENTS.map((event) => (
								<div key={event} className="flex items-center gap-2 text-sm">
									<Checkbox
										id={`evt-${event}`}
										checked={events.includes(event)}
										onCheckedChange={() => toggleEvent(event)}
									/>
									<label htmlFor={`evt-${event}`}>{t(`events.${event}`)}</label>
								</div>
							))}
						</FieldGroup>
					</Field>
					{error && <p className="text-destructive text-sm">{error}</p>}
					<DialogFooter>
						<Button
							type="submit"
							status={creating ? "pending" : "idle"}
							pendingLabel={t("creating")}
							disabled={!creating && (!url.trim() || events.length === 0)}
						>
							{t("createDialog.submit")}
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
