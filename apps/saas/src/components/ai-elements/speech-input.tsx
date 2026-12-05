"use client";

import { cn } from "@fuutu/ui";
import { MicIcon, SquareIcon } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { PromptInputButton } from "./prompt-input";

/*
 * Adapted from AI Elements `speech-input` (vercel/ai-elements, Apache-2.0).
 * Kit changes: a prompt-input button with translated labels; the Web
 * Speech API where the browser has it (Chrome, Edge, Safari), otherwise
 * a demo that types a sample sentence (no MediaRecorder upload — that
 * needs a transcription model, see the build-ai-chat skill).
 */

type RecognitionResultList = ArrayLike<
	ArrayLike<{ transcript: string }> & { isFinal: boolean }
>;

type Recognition = {
	continuous: boolean;
	interimResults: boolean;
	lang: string;
	start(): void;
	stop(): void;
	onresult: ((event: { results: RecognitionResultList }) => void) | null;
	onend: (() => void) | null;
	onerror: (() => void) | null;
};

type RecognitionConstructor = new () => Recognition;

function recognitionConstructor(): RecognitionConstructor | null {
	if (typeof window === "undefined") return null;
	const w = window as unknown as {
		SpeechRecognition?: RecognitionConstructor;
		webkitSpeechRecognition?: RecognitionConstructor;
	};
	return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export type SpeechInputProps = {
	/** BCP 47 language, e.g. "de-DE". */
	lang: string;
	/** The transcript so far (replaces the previous call's text). */
	onTranscript: (text: string) => void;
	/** Typed in demo mode, word by word. */
	demoText: string;
	labels: { start: string; stop: string; demo: string };
	disabled?: boolean;
	className?: string;
};

/** Dictation into the composer: speech recognition, or a demo without it. */
export const SpeechInput = ({
	lang,
	onTranscript,
	demoText,
	labels,
	disabled,
	className,
}: SpeechInputProps) => {
	const [listening, setListening] = useState(false);
	const [supported, setSupported] = useState(true);
	const recognition = useRef<Recognition | null>(null);
	const demoTimer = useRef<number | null>(null);
	const onTranscriptRef = useRef(onTranscript);
	onTranscriptRef.current = onTranscript;

	useEffect(() => {
		setSupported(recognitionConstructor() !== null);
		return () => {
			recognition.current?.stop();
			if (demoTimer.current) window.clearInterval(demoTimer.current);
		};
	}, []);

	const stop = useCallback(() => {
		recognition.current?.stop();
		if (demoTimer.current) window.clearInterval(demoTimer.current);
		demoTimer.current = null;
		setListening(false);
	}, []);

	const start = useCallback(() => {
		const Constructor = recognitionConstructor();
		if (!Constructor) {
			// Demo: "hear" the sample sentence word by word.
			const words = demoText.split(" ");
			let count = 0;
			setListening(true);
			demoTimer.current = window.setInterval(() => {
				count += 1;
				onTranscriptRef.current(words.slice(0, count).join(" "));
				if (count >= words.length) stop();
			}, 120);
			return;
		}
		const instance = new Constructor();
		instance.continuous = true;
		instance.interimResults = true;
		instance.lang = lang;
		instance.onresult = (event) => {
			let text = "";
			for (let i = 0; i < event.results.length; i++) {
				text += event.results[i]?.[0]?.transcript ?? "";
			}
			onTranscriptRef.current(text.trim());
		};
		instance.onend = () => setListening(false);
		instance.onerror = () => setListening(false);
		recognition.current = instance;
		try {
			instance.start();
			setListening(true);
		} catch {
			setListening(false);
		}
	}, [demoText, lang, stop]);

	const label = listening
		? labels.stop
		: supported
			? labels.start
			: `${labels.start} · ${labels.demo}`;

	return (
		<PromptInputButton
			aria-label={label}
			aria-pressed={listening}
			className={cn(
				listening &&
					"bg-destructive/10 text-destructive hover:bg-destructive/15 hover:text-destructive",
				className,
			)}
			data-demo={supported ? undefined : ""}
			disabled={disabled}
			onClick={listening ? stop : start}
			tooltip={label}
		>
			{listening ? (
				<SquareIcon className="size-3.5 fill-current" />
			) : (
				<MicIcon className="size-4" />
			)}
		</PromptInputButton>
	);
};
