import { readFileSync } from "node:fs";

// Building blocks for the comic-trailer look. Everything moves by CSS animation only:
// the video core pauses document.getAnimations() and steps currentTime frame by frame,
// so no JS timers, requestAnimationFrame or transitions.

export const SHORT_COLORS = {
  ink: "#1f1b16",
  amber: "#d97706",
  honey: "#e8b866",
  cream: "#faf7f0",
} as const;

const HEADLINE_FONT = 'Impact, "Arial Black", "Helvetica Neue", sans-serif';
const BODY_FONT =
  'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
export const STAGE_WIDTH = 1920;
export const STAGE_HEIGHT = 1080;
export const STAGE_VIEWPORT = { width: STAGE_WIDTH, height: STAGE_HEIGHT } as const;
const FLASH_MS = 100;

export const imageDataUrl = (path: string): string =>
  `data:image/jpeg;base64,${readFileSync(path).toString("base64")}`;

const BASE_CSS = `
html, body { margin: 0; width: ${STAGE_WIDTH}px; height: ${STAGE_HEIGHT}px; overflow: hidden; background: #000; font-family: ${BODY_FONT}; }
.stage { position: absolute; inset: 0; width: ${STAGE_WIDTH}px; height: ${STAGE_HEIGHT}px; overflow: hidden; }
.fill { position: absolute; inset: 0; }
.headline { position: absolute; font-family: ${HEADLINE_FONT}; text-transform: uppercase; font-weight: 900; line-height: 0.95; white-space: nowrap; letter-spacing: 0.01em; }
@keyframes kb-in { from { transform: scale(1) translate(0, 0); } to { transform: scale(1.16) translate(-1.5%, -1%); } }
@keyframes kb-out { from { transform: scale(1.2) translate(1%, 0); } to { transform: scale(1) translate(0, 0); } }
@keyframes shake {
  0% { transform: translate(0, 0); } 12% { transform: translate(-22px, 14px) rotate(-0.6deg); }
  25% { transform: translate(18px, -16px) rotate(0.5deg); } 40% { transform: translate(-14px, 10px); }
  55% { transform: translate(10px, -8px); } 75% { transform: translate(-5px, 4px); } 100% { transform: translate(0, 0); }
}
@keyframes flash { 0% { opacity: 0; } 10% { opacity: 1; } 100% { opacity: 0; } }
@keyframes stamp {
  0% { opacity: 0; transform: scale(2.4) rotate(calc(var(--rot) - 8deg)); }
  50% { opacity: 1; transform: scale(0.93) rotate(var(--rot)); }
  72% { transform: scale(1.05) rotate(var(--rot)); }
  100% { opacity: 1; transform: scale(1) rotate(var(--rot)); }
}
`;

export function escapeHtml(text: string): string {
  return Bun.escapeHTML(text);
}

export function stageDocument(bodyHtml: string, extraCss = ""): string {
  // html-ok: CSS comes from the short definitions in code, never from user input
  return `<!doctype html><html><head><meta charset="utf-8"><style>${BASE_CSS}${extraCss}</style></head><body><div class="stage">${bodyHtml}</div></body></html>`;
}

const ms = (value: number): string => `${Math.round(value)}ms`;

// Full-bleed picture with a slow zoom over durationMs.
export function panel(src: string, durationMs: number, zoom: "in" | "out" = "in"): string {
  return `<div class="fill" style="overflow:hidden"><img src="${escapeHtml(src)}" style="width:100%;height:100%;object-fit:cover;transform-origin:55% 45%;animation: ${zoom === "in" ? "kb-in" : "kb-out"} ${ms(durationMs)} linear both" /></div>`;
}

export function shake(innerHtml: string, delayMs: number, durationMs = 450): string {
  return `<div class="fill" style="animation: shake ${ms(durationMs)} linear ${ms(delayMs)} both">${innerHtml}</div>`;
}

export function flash(delayMs: number, color: string = "#fff"): string {
  return `<div class="fill" style="background:${escapeHtml(color)};opacity:0;animation: flash ${ms(FLASH_MS)} linear ${ms(delayMs)} both"></div>`;
}

export function halftone(opacity = 0.3): string {
  return `<div class="fill" style="opacity:${opacity};mix-blend-mode:multiply;background-image:radial-gradient(circle, #000 1.6px, transparent 2.2px);background-size:15px 15px"></div>`;
}

export interface StampOptions {
  readonly delayMs: number;
  readonly sizePx?: number;
  readonly color?: string;
  readonly outline?: string;
  readonly rotateDeg?: number;
  // CSS position, e.g. "left:120px;top:200px".
  readonly position: string;
}

export function stamp(text: string, options: StampOptions): string {
  const size = options.sizePx ?? 150;
  const color = options.color ?? SHORT_COLORS.cream;
  const outline = options.outline ?? SHORT_COLORS.ink;
  const rotateDeg: number = options.rotateDeg ?? -4;
  return `<div class="headline" style="${escapeHtml(options.position)};font-size:${size}px;color:${escapeHtml(color)};-webkit-text-stroke:${Math.round(size / 28)}px ${escapeHtml(outline)};paint-order:stroke fill;text-shadow:${Math.round(size / 16)}px ${Math.round(size / 16)}px 0 ${escapeHtml(outline)};--rot:${rotateDeg}deg;animation: stamp 380ms cubic-bezier(.2,.8,.3,1) ${ms(options.delayMs)} both">${escapeHtml(text)}</div>`;
}

export function solid(color: string): string {
  return `<div class="fill" style="background:${escapeHtml(color)}"></div>`;
}
