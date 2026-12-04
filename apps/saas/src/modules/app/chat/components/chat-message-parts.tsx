"use client";

import type { UIMessage } from "ai";
import { getToolName, isToolUIPart } from "ai";
import { FileText } from "lucide-react";
import { useTranslations } from "next-intl";
import {
	Confirmation,
	ConfirmationAccepted,
	ConfirmationAction,
	ConfirmationActions,
	ConfirmationRejected,
	ConfirmationRequest,
	ConfirmationTitle,
} from "@/components/ai-elements/confirmation";
import { MessageResponse } from "@/components/ai-elements/message";
import {
	Reasoning,
	ReasoningContent,
	ReasoningTrigger,
} from "@/components/ai-elements/reasoning";
import {
	Tool,
	ToolContent,
	ToolHeader,
	ToolInput,
	ToolOutput,
} from "@/components/ai-elements/tool";

type Part = UIMessage["parts"][number];

type ChatMessagePartsProps = {
	message: UIMessage;
	/** This message is the one currently streaming. */
	streaming: boolean;
	onApproval: (approvalId: string, approved: boolean) => void;
};

/** Renders one message's parts: text, reasoning, files and tool calls. */
export function ChatMessageParts({
	message,
	streaming,
	onApproval,
}: ChatMessagePartsProps) {
	const t = useTranslations("chat");
	const lastIndex = message.parts.length - 1;

	const toolTitle = (name: string) =>
		t.has(`tool.names.${name}`) ? t(`tool.names.${name}`) : name;

	return message.parts.map((part: Part, index) => {
		const key = `${message.id}-${index}`;
		if (part.type === "text") {
			if (message.role === "user") {
				return (
					<p className="whitespace-pre-wrap break-words" key={key}>
						{part.text}
					</p>
				);
			}
			return (
				<MessageResponse
					isAnimating={streaming && index === lastIndex}
					key={key}
				>
					{part.text}
				</MessageResponse>
			);
		}
		if (part.type === "reasoning") {
			return (
				<Reasoning
					className="w-full"
					isStreaming={streaming && index === lastIndex}
					key={key}
				>
					<ReasoningTrigger />
					<ReasoningContent>{part.text}</ReasoningContent>
				</Reasoning>
			);
		}
		if (part.type === "file") {
			return part.mediaType.startsWith("image/") ? (
				<img
					alt={part.filename ?? t("message.attachment")}
					className="max-h-64 max-w-full rounded-xl object-contain"
					key={key}
					src={part.url}
				/>
			) : (
				<span
					className="inline-flex items-center gap-2 rounded-full bg-background/60 px-3 py-1 text-xs"
					key={key}
				>
					<FileText className="size-3.5" />
					{part.filename ?? t("message.attachment")}
				</span>
			);
		}
		if (isToolUIPart(part)) {
			const name = getToolName(part);
			const approval = part.approval;
			return (
				<div className="flex w-full flex-col gap-2" key={key}>
					<Tool defaultOpen={part.state === "output-error"}>
						<ToolHeader
							state={part.state}
							title={toolTitle(name)}
							type={part.type as `tool-${string}`}
						/>
						<ToolContent>
							<ToolInput input={part.input} />
							<ToolOutput errorText={part.errorText} output={part.output} />
						</ToolContent>
					</Tool>
					{approval && !approval.isAutomatic ? (
						<Confirmation approval={approval} state={part.state}>
							<ConfirmationTitle>
								<ConfirmationRequest>
									{t("tool.approvalTitle", { tool: toolTitle(name) })}
								</ConfirmationRequest>
								<ConfirmationAccepted>
									{t("tool.approved")}
								</ConfirmationAccepted>
								<ConfirmationRejected>{t("tool.denied")}</ConfirmationRejected>
							</ConfirmationTitle>
							<ConfirmationActions>
								<ConfirmationAction
									onClick={() => onApproval(approval.id, false)}
									variant="outline"
								>
									{t("tool.deny")}
								</ConfirmationAction>
								<ConfirmationAction
									onClick={() => onApproval(approval.id, true)}
								>
									{t("tool.approve")}
								</ConfirmationAction>
							</ConfirmationActions>
						</Confirmation>
					) : null}
				</div>
			);
		}
		return null;
	});
}
