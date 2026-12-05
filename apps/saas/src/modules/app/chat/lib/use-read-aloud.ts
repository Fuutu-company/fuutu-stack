"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export type ReadAloud = {
	/** The browser can speak (speechSynthesis); otherwise read aloud is a demo. */
	supported: boolean;
	/** The message being read, or null. */
	speakingId: string | null;
	paused: boolean;
	/** 0–1 of the text read so far. */
	progress: number;
	speak: (id: string, text: string, lang: string) => void;
	pause: () => void;
	resume: () => void;
	stop: () => void;
};

/** Words per second of the demo "player" when the browser cannot speak. */
const DEMO_WORDS_PER_SECOND = 3;

function synthesis(): SpeechSynthesis | null {
	return typeof window !== "undefined" && "speechSynthesis" in window
		? window.speechSynthesis
		: null;
}

/** Strips markdown so the voice does not read symbols and code. */
function speakable(markdown: string): string {
	return markdown
		.replace(/```[\s\S]*?```/g, " ")
		.replace(/`([^`]*)`/g, "$1")
		.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/[*_#>|~-]+/g, " ")
		.replace(/\s+/g, " ")
		.trim();
}

/**
 * Reads a reply aloud with the browser's speech synthesis (no server,
 * no cost). Without it, a demo timer plays the same controls silently.
 */
export function useReadAloud(): ReadAloud {
	const [supported, setSupported] = useState(true);
	const [speakingId, setSpeakingId] = useState<string | null>(null);
	const [paused, setPaused] = useState(false);
	const [progress, setProgress] = useState(0);
	const demo = useRef<{ timer: number; total: number; read: number } | null>(
		null,
	);

	useEffect(() => {
		setSupported(synthesis() !== null);
		return () => {
			synthesis()?.cancel();
			if (demo.current) window.clearInterval(demo.current.timer);
		};
	}, []);

	const finish = useCallback(() => {
		if (demo.current) window.clearInterval(demo.current.timer);
		demo.current = null;
		setSpeakingId(null);
		setPaused(false);
		setProgress(0);
	}, []);

	const stop = useCallback(() => {
		synthesis()?.cancel();
		finish();
	}, [finish]);

	const tickDemo = useCallback(() => {
		const state = demo.current;
		if (!state) return;
		state.read += DEMO_WORDS_PER_SECOND / 4;
		setProgress(Math.min(1, state.read / state.total));
		if (state.read >= state.total) finish();
	}, [finish]);

	const speak = useCallback(
		(id: string, text: string, lang: string) => {
			stop();
			const plain = speakable(text);
			if (!plain) return;
			setSpeakingId(id);
			setPaused(false);
			setProgress(0);
			const synth = synthesis();
			if (!synth) {
				demo.current = {
					timer: window.setInterval(tickDemo, 250),
					total: plain.split(" ").length,
					read: 0,
				};
				return;
			}
			const utterance = new SpeechSynthesisUtterance(plain);
			utterance.lang = lang;
			utterance.onboundary = (event) =>
				setProgress(Math.min(1, event.charIndex / plain.length));
			utterance.onend = finish;
			utterance.onerror = finish;
			synth.speak(utterance);
		},
		[stop, finish, tickDemo],
	);

	const pause = useCallback(() => {
		if (demo.current) window.clearInterval(demo.current.timer);
		else synthesis()?.pause();
		setPaused(true);
	}, []);

	const resume = useCallback(() => {
		if (demo.current) {
			demo.current.timer = window.setInterval(tickDemo, 250);
		} else {
			synthesis()?.resume();
		}
		setPaused(false);
	}, [tickDemo]);

	return {
		supported,
		speakingId,
		paused,
		progress,
		speak,
		pause,
		resume,
		stop,
	};
}
