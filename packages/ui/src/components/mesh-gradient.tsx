"use client";

import { Mesh, Program, Renderer, Triangle } from "ogl";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import { parseColorToVec3, resolveColorInput, type Vec3 } from "../lib/color";
import { cn } from "../lib/utils";

const VERTEX = /* glsl */ `#version 300 es
in vec2 position;
void main() {
  gl_Position = vec4(position, 0.0, 1.0);
}`;

const FRAGMENT = /* glsl */ `#version 300 es
precision highp float;

uniform vec2  iResolution;
uniform float iTime;
uniform float uSpeed;
uniform float uWarpStr;
uniform float uWarpFreq;
uniform float uWarpAmp;
uniform float uRotation;
uniform float uNoiseScale;
uniform float uGrain;
uniform float uContrast;
uniform float uSaturation;
uniform vec3  uColor1;
uniform vec3  uColor2;
uniform vec3  uColor3;

out vec4 fragColor;

mat2 rot(float a) {
  float s = sin(a), c = cos(a);
  return mat2(c, -s, s, c);
}

vec2 hash2(vec2 p) {
  p = vec2(dot(p, vec2(2127.1, 81.17)), dot(p, vec2(1269.5, 283.37)));
  return fract(sin(p) * 43758.5453);
}

float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(dot(-1.0 + 2.0 * hash2(i),             f),
        dot(-1.0 + 2.0 * hash2(i + vec2(1,0)), f - vec2(1,0)), u.x),
    mix(dot(-1.0 + 2.0 * hash2(i + vec2(0,1)), f - vec2(0,1)),
        dot(-1.0 + 2.0 * hash2(i + vec2(1,1)), f - vec2(1,1)), u.x),
    u.y) * 0.5 + 0.5;
}

void main() {
  float t    = iTime * uSpeed;
  vec2  uv   = gl_FragCoord.xy / iResolution;
  float ar   = iResolution.x / iResolution.y;
  vec2  tuv  = uv - 0.5;
  tuv.x     *= ar;

  float deg  = noise(tuv * uNoiseScale + t * 0.1);
  tuv       *= rot(radians((deg - 0.5) * uRotation + 180.0));
  tuv.x     /= ar;

  tuv.x += sin(tuv.y * uWarpFreq + t * 1.5) / (uWarpAmp / max(uWarpStr, 0.001));
  tuv.y += sin(tuv.x * uWarpFreq * 1.5 + t * 1.5) / (uWarpAmp * 0.5 / max(uWarpStr, 0.001));

  float bx   = tuv.x;
  vec3  layA = mix(uColor3, uColor2, smoothstep(-0.35, 0.25, bx));
  vec3  layB = mix(uColor2, uColor1, smoothstep(-0.35, 0.25, bx));
  vec3  col  = mix(layA, layB, smoothstep(0.55, -0.35, tuv.y));

  float grain = fract(sin(dot(uv * max(2.0, 1.0), vec2(12.9898, 78.233))) * 43758.5453);
  col += (grain - 0.5) * uGrain;

  col  = (col - 0.5) * uContrast + 0.5;
  float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col  = mix(vec3(luma), col, uSaturation);
  col  = clamp(col, 0.0, 1.0);

  fragColor = vec4(col, 1.0);
}`;

// Plain sRGB on purpose: used exactly where var()/oklch cannot resolve.
const FALLBACK_PRIMARY: Vec3 = [124 / 255, 58 / 255, 237 / 255]; // #7c3aed
const FALLBACK_SECONDARY: Vec3 = [236 / 255, 72 / 255, 153 / 255]; // #ec4899
const FALLBACK_BACKGROUND: Vec3 = [79 / 255, 70 / 255, 229 / 255]; // #4f46e5

function vec3ToCssColor([r, g, b]: Vec3): string {
	return `rgb(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(
		b * 255,
	)})`;
}

// Adds an sRGB fallback to a bare `var(--token)` so the CSS gradient renders without theme.css.
export function withCssFallback(color: string, fallback: Vec3): string {
	const trimmed = color.trim();
	if (trimmed.startsWith("var(") && !trimmed.includes(",")) {
		return `${trimmed.slice(0, -1)}, ${vec3ToCssColor(fallback)})`;
	}
	return trimmed;
}

// ogl silently falls back to WebGL1 or a null `gl`; the `#version 300 es` shaders need WebGL2.
export function supportsWebGL2Context(
	gl: unknown,
): gl is WebGL2RenderingContext {
	return (
		gl !== null &&
		typeof gl === "object" &&
		typeof WebGL2RenderingContext !== "undefined" &&
		gl instanceof WebGL2RenderingContext
	);
}

export interface MeshGradientProps {
	/** Any CSS color or `var(--token)`. Defaults to `--primary`. */
	color1?: string;
	/** Defaults to `--secondary`. */
	color2?: string;
	/** Defaults to `--background`. */
	color3?: string;
	/** @default 0.25 */
	speed?: number;
	/** @default 1 */
	warpStrength?: number;
	/** @default 5 */
	warpFrequency?: number;
	/** @default 50 */
	warpAmplitude?: number;
	/** @default 500 */
	rotation?: number;
	/** @default 2 */
	noiseScale?: number;
	/** 0–1. @default 0.08 */
	grain?: number;
	/** @default 1.4 */
	contrast?: number;
	/** @default 1 */
	saturation?: number;
	/** 0–1. @default 1 */
	opacity?: number;
	className?: string;
	/** Merged last; caller values win. */
	style?: CSSProperties;
}

/**
 * WebGL2 animated gradient with film grain; a static CSS gradient without WebGL2.
 * Tokens are resolved through a probe element because they hold relative `oklch(from …)` values.
 */
export function MeshGradient({
	color1,
	color2,
	color3,
	speed = 0.25,
	warpStrength = 1,
	warpFrequency = 5,
	warpAmplitude = 50,
	rotation = 500,
	noiseScale = 2,
	grain = 0.08,
	contrast = 1.4,
	saturation = 1,
	opacity = 1,
	className,
	style,
}: MeshGradientProps) {
	const containerRef = useRef<HTMLDivElement>(null);
	const [webglFailed, setWebglFailed] = useState(false);

	useEffect(() => {
		const container = containerRef.current;
		if (!container) return;

		let appendedCanvas: HTMLCanvasElement | undefined;

		try {
			const renderer = new Renderer({
				webgl: 2,
				alpha: true,
				antialias: false,
				dpr: Math.min(window.devicePixelRatio || 1, 2),
			});

			const gl = renderer.gl;
			if (!supportsWebGL2Context(gl)) {
				gl?.getExtension("WEBGL_lose_context")?.loseContext();
				setWebglFailed(true);
				return;
			}

			const canvas = gl.canvas as HTMLCanvasElement;
			canvas.style.display = "block";
			container.appendChild(canvas);
			appendedCanvas = canvas;

			const geometry = new Triangle(gl);

			type Uniforms = {
				iTime: { value: number };
				iResolution: { value: Float32Array };
				uSpeed: { value: number };
				uWarpStr: { value: number };
				uWarpFreq: { value: number };
				uWarpAmp: { value: number };
				uRotation: { value: number };
				uNoiseScale: { value: number };
				uGrain: { value: number };
				uContrast: { value: number };
				uSaturation: { value: number };
				uColor1: { value: Float32Array };
				uColor2: { value: Float32Array };
				uColor3: { value: Float32Array };
			};

			const uniforms: Uniforms = {
				iTime: { value: 0 },
				iResolution: { value: new Float32Array([1, 1]) },
				uSpeed: { value: speed },
				uWarpStr: { value: warpStrength },
				uWarpFreq: { value: warpFrequency },
				uWarpAmp: { value: warpAmplitude },
				uRotation: { value: rotation },
				uNoiseScale: { value: noiseScale },
				uGrain: { value: grain },
				uContrast: { value: contrast },
				uSaturation: { value: saturation },
				uColor1: {
					value: new Float32Array(
						parseColorToVec3(
							resolveColorInput(color1 ?? "var(--primary)"),
							FALLBACK_PRIMARY,
						),
					),
				},
				uColor2: {
					value: new Float32Array(
						parseColorToVec3(
							resolveColorInput(color2 ?? "var(--secondary)"),
							FALLBACK_SECONDARY,
						),
					),
				},
				uColor3: {
					value: new Float32Array(
						parseColorToVec3(
							resolveColorInput(color3 ?? "var(--background)"),
							FALLBACK_BACKGROUND,
						),
					),
				},
			};

			const program = new Program(gl, {
				vertex: VERTEX,
				fragment: FRAGMENT,
				uniforms,
			});

			const mesh = new Mesh(gl, { geometry, program });

			const setSize = () => {
				const rect = container.getBoundingClientRect();
				const w = Math.max(1, Math.floor(rect.width));
				const h = Math.max(1, Math.floor(rect.height));
				renderer.setSize(w, h);
				// ogl overwrites the canvas CSS size on setSize.
				canvas.style.width = "100%";
				canvas.style.height = "100%";
				uniforms.iResolution.value[0] = gl.drawingBufferWidth;
				uniforms.iResolution.value[1] = gl.drawingBufferHeight;
			};

			const ro = new ResizeObserver(setSize);
			ro.observe(container);
			setSize();
			const measureRaf = requestAnimationFrame(setSize);

			let raf = 0;
			const t0 = performance.now();

			const loop = (t: number) => {
				uniforms.iTime.value = (t - t0) * 0.001;
				renderer.render({ scene: mesh });
				raf = requestAnimationFrame(loop);
			};

			raf = requestAnimationFrame(loop);

			// No preventDefault(): the context stays lost and the CSS fallback takes over.
			const onContextLost = () => {
				cancelAnimationFrame(raf);
				setWebglFailed(true);
			};
			canvas.addEventListener("webglcontextlost", onContextLost);

			setWebglFailed(false);

			return () => {
				cancelAnimationFrame(raf);
				cancelAnimationFrame(measureRaf);
				ro.disconnect();
				canvas.removeEventListener("webglcontextlost", onContextLost);
				try {
					container.removeChild(canvas);
				} catch {
					// already removed
				}
				gl.getExtension("WEBGL_lose_context")?.loseContext();
			};
		} catch {
			// Silent: @fuutu/ui has no logger and the CSS fallback is visible.
			appendedCanvas?.remove();
			setWebglFailed(true);
		}
	}, [
		speed,
		warpStrength,
		warpFrequency,
		warpAmplitude,
		rotation,
		noiseScale,
		grain,
		contrast,
		saturation,
		color3,
		color2,
		color1,
	]);

	return (
		<div
			ref={containerRef}
			aria-hidden
			className={cn(
				"pointer-events-none select-none overflow-hidden",
				className,
			)}
			style={{
				opacity,
				position: "absolute",
				inset: 0,
				...style,
			}}
		>
			{webglFailed ? (
				<div
					className="absolute inset-0"
					style={{
						background: `linear-gradient(135deg, ${withCssFallback(color1 ?? "var(--primary)", FALLBACK_PRIMARY)}, ${withCssFallback(color2 ?? "var(--secondary)", FALLBACK_SECONDARY)}, ${withCssFallback(color3 ?? "var(--background)", FALLBACK_BACKGROUND)})`,
					}}
				/>
			) : null}
		</div>
	);
}
