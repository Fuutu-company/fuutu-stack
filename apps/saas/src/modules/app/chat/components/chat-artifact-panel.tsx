"use client";

import { Button, cn } from "@fuutu/ui";
import { Code2, Copy, Download, Eye, Play, TriangleAlert } from "lucide-react";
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
 * The artifact a reply built: its code (the default) or a sandboxed
 * preview, with copy and download. The preview is static — scripts run
 * only after "Run scripts", per artifact and never remembered, because
 * model-written code can send data to other websites. Loaded lazily.
 */
export default function ChatArtifactPanel({
	artifact,
	onClose,
	className,
}: ChatArtifactPanelProps) {
	const t = useTranslations("chat.artifact");
	// Both are tied to this artifact object: another artifact starts again
	// in the code view with scripts off.
	const [previewOf, setPreviewOf] = useState<HtmlArtifact | null>(null);
	const [scriptsOf, setScriptsOf] = useState<HtmlArtifact | null>(null);
	const view = previewOf === artifact ? "preview" : "code";
	const scripts = scriptsOf === artifact;
	const setView = (next: "preview" | "code") =>
		setPreviewOf(next === "preview" ? artifact : null);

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
						<div className="flex items-center gap-3 border-b bg-muted/50 px-4 py-2 text-xs">
							{scripts ? (
								<TriangleAlert className="size-4 shrink-0 text-muted-foreground" />
							) : null}
							<span className="min-w-0 flex-1 text-muted-foreground">
								{scripts ? t("scriptsRunning") : t("scriptsWarning")}
							</span>
							{scripts ? (
								<Button
									onClick={() => setScriptsOf(null)}
									size="sm"
									variant="ghost"
								>
									{t("stopScripts")}
								</Button>
							) : (
								<Button
									onClick={() => setScriptsOf(artifact)}
									size="sm"
									variant="outline"
								>
									<Play className="size-3.5" />
									{t("runScripts")}
								</Button>
							)}
						</div>
						<WebPreviewBody
							allowScripts={scripts}
							html={artifact.html}
							// A new frame: the sandbox only applies on load.
							key={scripts ? "scripts" : "static"}
							title={t("previewTitle")}
						/>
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
