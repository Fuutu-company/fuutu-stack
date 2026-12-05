"use client";

import { Button } from "@fuutu/ui";
import type { UIMessage } from "ai";
import { getToolName, isToolUIPart } from "ai";
import {
	CheckCircle2,
	CircleDashed,
	CircleDot,
	Code2,
	FileText,
	Globe,
	LoaderCircle,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useMemo } from "react";
import {
	Artifact,
	ArtifactDescription,
	ArtifactHeader,
	ArtifactTitle,
} from "@/components/ai-elements/artifact";
import {
	ChainOfThought,
	ChainOfThoughtContent,
	ChainOfThoughtHeader,
	ChainOfThoughtSearchResult,
	ChainOfThoughtSearchResults,
	ChainOfThoughtStep,
} from "@/components/ai-elements/chain-of-thought";
import {
	Confirmation,
	ConfirmationAccepted,
	ConfirmationAction,
	ConfirmationActions,
	ConfirmationRejected,
	ConfirmationRequest,
	ConfirmationTitle,
} from "@/components/ai-elements/confirmation";
import { Image } from "@/components/ai-elements/image";
import type { InlineCitationSource } from "@/components/ai-elements/inline-citation";
import { MessageResponse } from "@/components/ai-elements/message";
import { Plan, PlanContent, PlanHeader } from "@/components/ai-elements/plan";
import {
	Reasoning,
	ReasoningContent,
	ReasoningTrigger,
} from "@/components/ai-elements/reasoning";
import { Shimmer } from "@/components/ai-elements/shimmer";
import {
	hostOf,
	Source,
	Sources,
	SourcesContent,
	SourcesTrigger,
} from "@/components/ai-elements/sources";
import {
	Task,
	TaskContent,
	TaskItem,
	TaskTrigger,
} from "@/components/ai-elements/task";
import {
	Tool,
	ToolContent,
	ToolHeader,
	ToolInput,
	ToolOutput,
} from "@/components/ai-elements/tool";
import { extractHtmlArtifact, type HtmlArtifact } from "../lib/html-artifact";

type Part = UIMessage["parts"][number];

type PlanInput = {
	title?: string;
	description?: string;
	steps?: Array<{ title?: string; description?: string }>;
};

type ChatMessagePartsProps = {
	message: UIMessage;
	/** This message is the one currently streaming. */
	streaming: boolean;
	onApproval: (approvalId: string, approved: boolean) => void;
	onOpenArtifact: (artifact: HtmlArtifact) => void;
};

/** Reasoning with this many lines or more reads as a chain of thought. */
const CHAIN_MIN_STEPS = 3;

function PlanView({
	input,
	done,
	streaming,
}: {
	input: PlanInput;
	done: boolean;
	streaming: boolean;
}) {
	const t = useTranslations("chat.plan");
	const steps = input.steps ?? [];
	return (
		<Plan defaultOpen>
			<PlanHeader
				description={input.description}
				isStreaming={streaming && !done}
				title={input.title ?? t("title")}
				toggleLabel={t("toggle")}
			/>
			<PlanContent className="space-y-3">
				{steps.map((step, index) => (
					<Task defaultOpen={index === 0} key={`${index}-${step.title}`}>
						<TaskTrigger
							icon={
								done && index === 0 ? (
									<CircleDot className="size-4 shrink-0 text-primary" />
								) : (
									<CircleDashed className="size-4 shrink-0" />
								)
							}
							title={
								<span className="font-medium text-foreground">
									{t("step", { number: index + 1, title: step.title ?? "" })}
								</span>
							}
						/>
						{step.description ? (
							<TaskContent>
								<TaskItem>{step.description}</TaskItem>
							</TaskContent>
						) : null}
					</Task>
				))}
			</PlanContent>
		</Plan>
	);
}

/** Renders one message's parts: text, reasoning, sources, files and tool calls. */
export function ChatMessageParts({
	message,
	streaming,
	onApproval,
	onOpenArtifact,
}: ChatMessagePartsProps) {
	const t = useTranslations("chat");
	const lastIndex = message.parts.length - 1;

	const sources = useMemo<InlineCitationSource[]>(
		() =>
			message.parts.flatMap((part) =>
				part.type === "source-url"
					? [{ url: part.url, title: part.title ?? undefined }]
					: [],
			),
		[message.parts],
	);

	const toolTitle = (name: string) =>
		t.has(`tool.names.${name}`) ? t(`tool.names.${name}`) : name;

	const rendered = message.parts.map((part: Part, index) => {
		const key = `${message.id}-${index}`;
		const partStreaming = streaming && index === lastIndex;
		if (part.type === "text") {
			if (message.role === "user") {
				return (
					<p className="whitespace-pre-wrap break-words" key={key}>
						{part.text}
					</p>
				);
			}
			const artifact = partStreaming ? null : extractHtmlArtifact(part.text);
			return (
				<div className="flex w-full flex-col gap-3" key={key}>
					<MessageResponse
						citations={sources.length > 0 ? sources : undefined}
						isAnimating={partStreaming}
					>
						{part.text}
					</MessageResponse>
					{artifact ? (
						<Artifact className="max-w-md">
							<ArtifactHeader className="border-b-0 bg-transparent">
								<div className="flex min-w-0 items-center gap-3">
									<Code2 className="size-5 shrink-0 text-muted-foreground" />
									<div className="min-w-0">
										<ArtifactTitle>{artifact.title}</ArtifactTitle>
										<ArtifactDescription>
											{t("artifact.kind")}
										</ArtifactDescription>
									</div>
								</div>
								<Button
									onClick={() => onOpenArtifact(artifact)}
									size="sm"
									variant="outline"
								>
									{t("artifact.open")}
								</Button>
							</ArtifactHeader>
						</Artifact>
					) : null}
				</div>
			);
		}
		if (part.type === "reasoning") {
			const steps = part.text
				.split("\n")
				.map((line) => line.trim())
				.filter(Boolean);
			if (steps.length >= CHAIN_MIN_STEPS) {
				return (
					<ChainOfThought
						className="mb-1"
						defaultOpen={partStreaming}
						key={key}
					>
						<ChainOfThoughtHeader>
							{partStreaming
								? t("chain.thinking")
								: t("chain.title", { count: steps.length })}
						</ChainOfThoughtHeader>
						<ChainOfThoughtContent>
							{steps.map((step, stepIndex) => {
								const lastStep = stepIndex === steps.length - 1;
								const active = partStreaming && lastStep;
								return (
									<ChainOfThoughtStep
										icon={
											active
												? LoaderCircle
												: stepIndex === 0 && sources.length > 0
													? Globe
													: CheckCircle2
										}
										key={`${stepIndex}-${step}`}
										label={step}
										last={lastStep}
										status={active ? "active" : "complete"}
									>
										{stepIndex === 0 && sources.length > 0 ? (
											<ChainOfThoughtSearchResults>
												{sources.map((source) => (
													<ChainOfThoughtSearchResult key={source.url}>
														{hostOf(source.url)}
													</ChainOfThoughtSearchResult>
												))}
											</ChainOfThoughtSearchResults>
										) : null}
									</ChainOfThoughtStep>
								);
							})}
						</ChainOfThoughtContent>
					</ChainOfThought>
				);
			}
			return (
				<Reasoning className="w-full" isStreaming={partStreaming} key={key}>
					<ReasoningTrigger />
					<ReasoningContent>{part.text}</ReasoningContent>
				</Reasoning>
			);
		}
		if (part.type === "file") {
			if (part.mediaType.startsWith("image/")) {
				return message.role === "assistant" ? (
					<figure className="flex flex-col gap-1.5" key={key}>
						<Image
							alt={t("message.generatedImage")}
							className="h-auto w-full max-w-xl border"
							url={part.url}
						/>
					</figure>
				) : (
					<Image
						alt={part.filename ?? t("message.attachment")}
						className="max-h-64 rounded-xl object-contain"
						key={key}
						url={part.url}
					/>
				);
			}
			return (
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
			if (name === "generateImage") {
				const output = part.state === "output-available" ? part.output : null;
				const url =
					output && typeof output === "object" && "url" in output
						? String(output.url)
						: "";
				return (
					<figure className="flex flex-col gap-1.5" key={key}>
						{url ? (
							<Image
								alt={t("message.generatedImage")}
								className="h-auto w-full max-w-xl border"
								url={url}
							/>
						) : part.state === "output-error" ||
							part.state === "output-denied" ? (
							<p className="text-muted-foreground text-sm">
								{t("message.imageFailed")}
							</p>
						) : (
							<div
								aria-busy
								className="flex aspect-[3/2] w-full max-w-xl items-center justify-center rounded-xl border bg-muted/40"
							>
								<Shimmer as="span" className="text-sm">
									{t("message.generatingImage")}
								</Shimmer>
							</div>
						)}
					</figure>
				);
			}
			if (name === "createPlan" && part.input) {
				return (
					<PlanView
						done={part.state === "output-available"}
						input={part.input as PlanInput}
						key={key}
						streaming={streaming}
					/>
				);
			}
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

	return (
		<>
			{rendered}
			{sources.length > 0 && !streaming ? (
				<Sources>
					<SourcesTrigger>
						{t("sources.used", { count: sources.length })}
					</SourcesTrigger>
					<SourcesContent>
						{sources.map((source, index) => (
							<Source
								href={source.url}
								index={index + 1}
								key={source.url}
								title={source.title ?? source.url}
							/>
						))}
					</SourcesContent>
				</Sources>
			) : null}
		</>
	);
}
