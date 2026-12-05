"use client";

import { cn } from "@fuutu/ui";
import { Code2, Copy, Download, Eye } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import {
	Artifact,
	ArtifactAction,
	ArtifactActions,
	ArtifactClose,
	ArtifactContent,
	ArtifactDescription,
	ArtifactHeader,
	ArtifactTitle,
} from "@/components/ai-elements/artifact";
import { CodeBlock } from "@/components/ai-elements/code-block";
import {
	WebPreview,
	WebPreviewBody,
} from "@/components/ai-elements/web-preview";
import type { HtmlArtifact } from "../lib/html-artifact";

type ChatArtifactPanelProps = {
	artifact: HtmlArtifact;
	onClose: () => void;
	className?: string;
};

/**
 * The artifact a reply built: a live preview (sandboxed, no network) or
 * its code, with copy and download. Loaded lazily with the first one.
 */
export default function ChatArtifactPanel({
	artifact,
	onClose,
	className,
}: ChatArtifactPanelProps) {
	const t = useTranslations("chat.artifact");
	const [view, setView] = useState<"preview" | "code">("preview");

	const copy = async () => {
		try {
			await navigator.clipboard.writeText(artifact.html);
			toast.success(t("copied"));
		} catch {
			toast.error(t("copyError"));
		}
	};

	const download = () => {
		const url = URL.createObjectURL(
			new Blob([artifact.html], { type: "text/html" }),
		);
		const link = document.createElement("a");
		link.href = url;
		link.download = "index.html";
		link.click();
		URL.revokeObjectURL(url);
	};

	return (
		<Artifact
			aria-label={t("panel", { title: artifact.title })}
			className={cn("h-full rounded-none border-0 shadow-none", className)}
			role="region"
		>
			<ArtifactHeader>
				<div className="min-w-0">
					<ArtifactTitle>{artifact.title}</ArtifactTitle>
					<ArtifactDescription>{t("kind")}</ArtifactDescription>
				</div>
				<ArtifactActions>
					<ArtifactAction
						aria-pressed={view === "preview"}
						className={cn(view === "preview" && "bg-accent text-foreground")}
						label={t("preview")}
						onClick={() => setView("preview")}
					>
						<Eye className="size-4" />
					</ArtifactAction>
					<ArtifactAction
						aria-pressed={view === "code"}
						className={cn(view === "code" && "bg-accent text-foreground")}
						label={t("code")}
						onClick={() => setView("code")}
					>
						<Code2 className="size-4" />
					</ArtifactAction>
					<ArtifactAction label={t("copy")} onClick={() => void copy()}>
						<Copy className="size-4" />
					</ArtifactAction>
					<ArtifactAction label={t("download")} onClick={download}>
						<Download className="size-4" />
					</ArtifactAction>
					<ArtifactClose label={t("close")} onClick={onClose} />
				</ArtifactActions>
			</ArtifactHeader>
			<ArtifactContent className="flex">
				{view === "preview" ? (
					<WebPreview>
						<WebPreviewBody html={artifact.html} title={t("previewTitle")} />
					</WebPreview>
				) : (
					<CodeBlock
						className="w-full rounded-none border-0"
						code={artifact.html}
						language="html"
						showLineNumbers
					/>
				)}
			</ArtifactContent>
		</Artifact>
	);
}
