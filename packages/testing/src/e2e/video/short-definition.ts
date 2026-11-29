import { join } from "node:path";
import type { Locator, Page } from "@playwright/test";
import { defineVideo, type VideoDefinition, type VideoSceneContext } from "./define-video";
import {
  escapeHtml,
  flash,
  halftone,
  imageDataUrl,
  panel,
  SHORT_COLORS,
  STAGE_HEIGHT,
  STAGE_VIEWPORT,
  STAGE_WIDTH,
  shake,
  solid,
  stageDocument,
  stamp,
} from "./short-stage";

export const SHORT_LOCALES = ["de", "en"] as const;
export type ShortLocale = (typeof SHORT_LOCALES)[number];

export { SHORT_COLORS };

export interface ShortTexts {
  readonly hook: readonly [string, string, string];
  readonly title: string;
  readonly claim: string;
  readonly shots: readonly [string, string, string];
  readonly benefit: string;
  readonly outroLink: string;
}

export interface ShortShot {
  readonly capture: (page: Page, ctx: VideoSceneContext) => Promise<void>;
  // Test id (trailing "*" matches by prefix) or a locator of the element to zoom to and ring.
  readonly highlight?: string | ((page: Page) => Locator);
}

export interface ShortDefinition {
  readonly id: string;
  readonly texts: Readonly<Record<ShortLocale, ShortTexts>>;
  readonly setup?: (page: Page, ctx: VideoSceneContext) => Promise<void>;
  readonly shots: readonly [ShortShot, ShortShot, ShortShot];
}

const AI_NOTICE: Readonly<Record<ShortLocale, string>> = {
  de: "Stimme, Musik und Illustrationen KI-generiert",
  en: "Voice, music and illustrations AI-generated",
};

export const SHORT_MUSIC_ASSET = "_shared/music.mp3";
export const SHORT_BENEFIT_PANEL_ASSET = "_shared/p-benefit.jpg";
export const shortProblemPanelAsset = (shortId: string): string => `${shortId}/p-problem.jpg`;
const SCENE_TAIL_MS = 600;
// Smaller than the 1920x1080 stage on purpose: the app is scaled up into the card, so its text stays
// readable on a phone and the table fills the frame instead of a thin strip.
const SHORT_APP_VIEWPORT = { width: 1280, height: 720 } as const;
const CARD_WIDTH_PX = 1500;
const CARD_TOP_PX = 50;
const STRIP_HEIGHT_PX = 150;
const MIN_ZOOM = 1.15;
const MAX_ZOOM = 2.2;
const RING_PAD_PX = 12;
// Starts below the top-aligned subtitles of the web player.
const HOOK_TOP_PX = 160;
const TITLE_FULL_SIZE_PX = 200;
const TITLE_MIN_SIZE_PX = 150;
const TITLE_FULL_SIZE_UP_TO_CHARS = 12;
const TITLE_SHRINK_PX_PER_CHAR = 4;
const PLAIN_ZOOM = 1.06;
const TITLE_ONE_LINE_MAX_CHARS = 14;
// Space the stage leaves for a title line at the 200px left margin, and the width of one uppercase headline character in em.
const TITLE_TWO_LINE_WIDTH_PX = 1450;
const HEADLINE_CHAR_EM = 0.69;
const SHOT_TILTS = [-2, 1.8, -1.4] as const;

const SHORT_CSS = `
@keyframes short-drift { from { transform: scale(1); } to { transform: scale(1.045); } }
@keyframes short-bar { from { transform: scaleX(0); } to { transform: scaleX(1); } }
@keyframes short-rise { from { opacity: 0; transform: translateY(40px); } to { opacity: 1; transform: translateY(0); } }
@keyframes short-card-in {
	0% { opacity: 0; transform: translate(-900px, 120px) rotate(calc(var(--tilt) - 9deg)) scale(0.88); }
	100% { opacity: 1; transform: translate(0, 0) rotate(var(--tilt)) scale(1); }
}
@keyframes short-zoom { from { transform: scale(1); } to { transform: scale(var(--zoom)); } }
@keyframes short-ring { 0% { opacity: 0; transform: scale(1.25); } 100% { opacity: 1; transform: scale(1); } }
@keyframes short-strip { from { transform: translateY(100%); } to { transform: translateY(0); } }
`;

interface Box {
  readonly xPct: number;
  readonly yPct: number;
  readonly widthPct: number;
  readonly heightPct: number;
}

export function shortLocaleOf(locale: string): ShortLocale {
  const known = SHORT_LOCALES.find((candidate) => candidate === locale);
  if (known === undefined) throw new Error(`shorts have no texts for locale "${locale}"`);
  return known;
}

function textsOf(short: ShortDefinition, locale: string): ShortTexts {
  return short.texts[shortLocaleOf(locale)];
}

function locatorFor(page: Page, testId: string) {
  return testId.endsWith("*")
    ? page.locator(`[data-testid^="${testId.slice(0, -1)}"]`).first()
    : page.getByTestId(testId).first();
}

async function boxOf(page: Page, highlight: string | ((page: Page) => Locator)): Promise<Box> {
  const target = typeof highlight === "function" ? highlight(page) : locatorFor(page, highlight);
  await target.waitFor();
  const rect = await target.boundingBox();
  const viewport = page.viewportSize();
  if (rect === null || viewport === null) throw new Error("no box for highlight");
  return {
    xPct: ((rect.x - RING_PAD_PX) / viewport.width) * 100,
    yPct: ((rect.y - RING_PAD_PX) / viewport.height) * 100,
    widthPct: ((rect.width + 2 * RING_PAD_PX) / viewport.width) * 100,
    heightPct: ((rect.height + 2 * RING_PAD_PX) / viewport.height) * 100,
  };
}

function titleSizePx(title: string): number {
  const over = Math.max(0, title.length - TITLE_FULL_SIZE_UP_TO_CHARS);
  return Math.max(TITLE_MIN_SIZE_PX, TITLE_FULL_SIZE_PX - over * TITLE_SHRINK_PX_PER_CHAR);
}

// The headline never wraps, so a long title is split at the space nearest its middle into two stacked lines.
export function titleLines(title: string): readonly string[] {
  if (title.length <= TITLE_ONE_LINE_MAX_CHARS) return [title];
  const middle = title.length / 2;
  const spaces = [...title.matchAll(/ /g)].flatMap((match) =>
    match.index === undefined ? [] : [match.index],
  );
  const [firstSpace, ...otherSpaces] = spaces;
  if (firstSpace === undefined) return [title];
  const cut = otherSpaces.reduce(
    (best, at) => (Math.abs(at - middle) < Math.abs(best - middle) ? at : best),
    firstSpace,
  );
  return [title.slice(0, cut), title.slice(cut + 1)];
}

function titleStamps(title: string): string {
  const lines = titleLines(title);
  const longest = Math.max(...lines.map((line) => line.length));
  const size =
    lines.length === 1
      ? titleSizePx(title)
      : Math.min(
          TITLE_MIN_SIZE_PX,
          Math.floor(TITLE_TWO_LINE_WIDTH_PX / (longest * HEADLINE_CHAR_EM)),
        );
  const top = lines.length === 1 ? 290 : 190;
  return lines
    .map((line, index) =>
      stamp(line, {
        delayMs: 300 + index * 120,
        sizePx: size,
        color: SHORT_COLORS.cream,
        outline: "#000",
        position: `left:200px;top:${top + index * Math.round(size * 0.98)}px`,
      }),
    )
    .join("");
}

function zoomFor(box: Box | undefined): number {
  if (box === undefined) return PLAIN_ZOOM;
  const fit = 70 / Math.max(box.widthPct, box.heightPct);
  // A box that already fills the frame would be cropped by any zoom (a table loses its last column).
  if (fit < MIN_ZOOM) return PLAIN_ZOOM;
  return Math.min(MAX_ZOOM, fit);
}

// The web player overlays a badge in the bottom-right corner; the strip text keeps clear of it on both sides so it stays centered.
const STRIP_SIDE_PADDING_PX = 400;
const STRIP_FONT_MAX_PX = 66;
const STRIP_FONT_MIN_PX = 32;
const STRIP_CHAR_EM = 0.58;

// Largest font that fits the text on one line between the paddings, never above the default.
export function stripFontPx(text: string): number {
  const available = STAGE_WIDTH - 2 * STRIP_SIDE_PADDING_PX;
  const fitting = Math.floor(available / (Math.max(text.length, 1) * STRIP_CHAR_EM));
  return Math.max(STRIP_FONT_MIN_PX, Math.min(STRIP_FONT_MAX_PX, fitting));
}

function strip(text: string, delayMs: number): string {
  return `<div style="position:absolute;left:0;right:0;bottom:0;height:${STRIP_HEIGHT_PX}px;box-sizing:border-box;background:${SHORT_COLORS.ink};border-top:8px solid ${SHORT_COLORS.amber};display:flex;align-items:center;justify-content:center;padding:0 ${STRIP_SIDE_PADDING_PX}px;animation: short-strip 380ms cubic-bezier(.2,.8,.3,1) ${Math.round(delayMs)}ms both"><span style="white-space:nowrap;font:800 ${stripFontPx(text)}px/1.1 ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Arial, sans-serif;color:${SHORT_COLORS.cream};text-align:center">${escapeHtml(text)}</span></div>`;
}

function drifting(innerHtml: string, totalMs: number): string {
  return `<div class="fill" style="animation: short-drift ${Math.round(totalMs)}ms linear both">${innerHtml}</div>`;
}

function plainText(text: string, style: string, delayMs: number): string {
  return `<div style="position:absolute;white-space:nowrap;${escapeHtml(style)};animation: short-rise 480ms cubic-bezier(.2,.8,.3,1) ${Math.round(delayMs)}ms both">${escapeHtml(text)}</div>`;
}

function appShotCard(
  snapshot: string,
  box: Box | undefined,
  tiltDeg: number,
  totalMs: number,
): string {
  const cardHeight = Math.round((CARD_WIDTH_PX * STAGE_HEIGHT) / STAGE_WIDTH);
  const origin =
    box === undefined
      ? "50% 50%"
      : `${box.xPct + box.widthPct / 2}% ${box.yPct + box.heightPct / 2}%`;
  const ring =
    box === undefined
      ? ""
      : `<div style="position:absolute;left:${box.xPct}%;top:${box.yPct}%;width:${box.widthPct}%;height:${box.heightPct}%;box-sizing:border-box;border:9px solid ${SHORT_COLORS.amber};border-radius:16px;box-shadow:0 0 0 4px ${SHORT_COLORS.ink};animation: short-ring 300ms cubic-bezier(.2,.8,.3,1) 750ms both"></div>`;
  return `<div style="position:absolute;left:${(STAGE_WIDTH - CARD_WIDTH_PX) / 2}px;top:${CARD_TOP_PX}px;width:${CARD_WIDTH_PX}px;height:${cardHeight}px;--tilt:${tiltDeg}deg;animation: short-card-in 560ms cubic-bezier(.2,.8,.2,1) both"><div style="position:relative;width:100%;height:100%;transform-origin:${origin};--zoom:${zoomFor(box)};animation: short-zoom ${Math.round(totalMs)}ms linear 560ms both"><div style="position:relative;width:100%;height:100%;box-sizing:border-box;border:10px solid ${SHORT_COLORS.ink};border-radius:20px;overflow:hidden;box-shadow:24px 24px 0 ${SHORT_COLORS.ink};background:#fff"><img src="${escapeHtml(snapshot)}" style="display:block;width:100%;height:100%" />${ring}</div></div></div>`;
}

// assetsDir holds the downloaded panels and music (see downloadShortAssets). Panels are read per
// scene, not at definition time, so collecting tests without downloaded assets does not throw.
export function defineShort(short: ShortDefinition, assetsDir: string): VideoDefinition {
  const totalOf = (ctx: VideoSceneContext): number => ctx.speechMs + SCENE_TAIL_MS;
  const play = async (ctx: VideoSceneContext, bodyHtml: string): Promise<void> => {
    await ctx.tools.stage(stageDocument(bodyHtml, SHORT_CSS));
    await ctx.tools.animate(totalOf(ctx));
  };

  const shotScene = (index: 0 | 1 | 2) => ({
    id: `shot-${index + 1}`,
    do: async (page: Page, ctx: VideoSceneContext): Promise<void> => {
      const shot = short.shots[index];
      await page.setViewportSize(SHORT_APP_VIEWPORT);
      await shot.capture(page, ctx);
      const box = shot.highlight === undefined ? undefined : await boxOf(page, shot.highlight);
      const snapshot = await ctx.tools.snapshot();
      await page.setViewportSize(STAGE_VIEWPORT);
      const total = totalOf(ctx);
      const body =
        solid(SHORT_COLORS.cream) +
        halftone(0.1) +
        appShotCard(snapshot, box, SHOT_TILTS[index], total) +
        strip(textsOf(short, ctx.locale).shots[index], 300);
      await play(ctx, body);
    },
  });

  return defineVideo({
    voice: {
      voice: "Kore",
      instructions:
        "Female product narrator speaking to decision makers: calm, confident and friendly. Clear and unhurried, warm but matter-of-fact, no trailer hype, no sales pitch.",
    },
    music: { file: join(assetsDir, SHORT_MUSIC_ASSET), volume: 0.15 },
    ...(short.setup !== undefined && { setup: short.setup }),
    scenes: [
      {
        id: "problem",
        do: async (_page, ctx) => {
          const t = textsOf(short, ctx.locale);
          const total = totalOf(ctx);
          const stamps = t.hook.map((word, index) => {
            const delay = Math.round(total * (0.08 + index * 0.27));
            return shake(
              stamp(word, {
                delayMs: delay,
                sizePx: 150,
                color: SHORT_COLORS.cream,
                outline: SHORT_COLORS.ink,
                position: `left:100px;top:${HOOK_TOP_PX + index * 250}px`,
                rotateDeg: -3 - index,
              }),
              delay + 200,
              320,
            );
          });
          const problemImage = imageDataUrl(join(assetsDir, shortProblemPanelAsset(short.id)));
          await play(ctx, panel(problemImage, total) + halftone(0.16) + stamps.join(""));
        },
      },
      {
        id: "title",
        do: async (_page, ctx) => {
          const t = textsOf(short, ctx.locale);
          const total = totalOf(ctx);
          const group =
            titleStamps(t.title) +
            `<div style="position:absolute;left:200px;top:560px;width:1000px;height:24px;background:${SHORT_COLORS.amber};transform-origin:left;animation: short-bar 500ms ease-out 750ms both"></div>` +
            plainText(
              t.claim,
              `left:200px;top:640px;font:700 76px/1.1 ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Arial, sans-serif;color:${SHORT_COLORS.honey}`,
              1150,
            );
          await play(ctx, solid(SHORT_COLORS.ink) + halftone(0.2) + drifting(group, total));
        },
      },
      shotScene(0),
      shotScene(1),
      shotScene(2),
      {
        id: "benefit",
        do: async (_page, ctx) => {
          const t = textsOf(short, ctx.locale);
          const total = totalOf(ctx);
          const benefitImage = imageDataUrl(join(assetsDir, SHORT_BENEFIT_PANEL_ASSET));
          await play(
            ctx,
            panel(benefitImage, total, "out") +
              halftone(0.12) +
              flash(0, SHORT_COLORS.cream) +
              strip(t.benefit, 400),
          );
        },
      },
      {
        id: "outro",
        do: async (_page, ctx) => {
          const t = textsOf(short, ctx.locale);
          const total = totalOf(ctx);
          const mark = `<svg viewBox="0 0 24 24" width="230" height="230" style="position:absolute;left:150px;top:290px;animation: short-rise 480ms ease-out 200ms both" fill="none" stroke="${SHORT_COLORS.amber}" stroke-width="1.4"><rect x="2" y="2" width="20" height="20" rx="2"/><rect x="6" y="6" width="12" height="12" rx="1"/><line x1="2" y1="12" x2="22" y2="12"/><line x1="12" y1="2" x2="12" y2="22"/></svg>`;
          const group =
            mark +
            stamp("Kumiko", {
              delayMs: 400,
              sizePx: 250,
              color: SHORT_COLORS.cream,
              outline: "#000",
              position: "left:450px;top:290px",
            }) +
            plainText(
              t.claim,
              `left:150px;top:640px;font:700 64px/1.1 ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Arial, sans-serif;color:${SHORT_COLORS.honey}`,
              1000,
            ) +
            plainText(
              t.outroLink,
              `left:150px;top:760px;font:800 84px/1.1 ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Arial, sans-serif;color:${SHORT_COLORS.amber}`,
              1400,
            ) +
            plainText(
              AI_NOTICE[shortLocaleOf(ctx.locale)],
              `left:150px;bottom:60px;font:400 26px ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Arial, sans-serif;color:${SHORT_COLORS.cream};opacity:0.6`,
              1800,
            );
          await play(ctx, solid(SHORT_COLORS.ink) + halftone(0.2) + drifting(group, total));
        },
      },
    ],
  });
}
