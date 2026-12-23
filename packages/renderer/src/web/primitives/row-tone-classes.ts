import type { SelectOptionTone } from "@cosmicdrift/kumiko-framework/ui-types";

// Tone is a left stripe, not a fill: a tinted row reads as selected or disabled and fights the
// opaque sticky actions cell. Rows draw it as an inset shadow on the first cell (a border on a
// <tr> collapses away), cards as a real border. The colour also lands in --row-stripe because a
// pinned cell sets its own inline box-shadow, which would otherwise replace the stripe.
const ROW_STRIPE_SHADOW_CLASS = "[&>td:first-child]:shadow-[inset_4px_0_0_var(--row-stripe)]";
const ROW_TONE_STRIPE_CLASS: Readonly<Record<SelectOptionTone, string>> = {
  bad: `${ROW_STRIPE_SHADOW_CLASS} [&>td:first-child]:[--row-stripe:var(--color-status-bad)]`,
  warn: `${ROW_STRIPE_SHADOW_CLASS} [&>td:first-child]:[--row-stripe:var(--color-status-warn)]`,
  ok: `${ROW_STRIPE_SHADOW_CLASS} [&>td:first-child]:[--row-stripe:var(--color-status-ok)]`,
  critical: `${ROW_STRIPE_SHADOW_CLASS} [&>td:first-child]:[--row-stripe:var(--color-status-critical)]`,
  accent: `${ROW_STRIPE_SHADOW_CLASS} [&>td:first-child]:[--row-stripe:var(--color-primary)]`,
  neutral: "",
};

// Inner 3px edge stripe (board .card.cw): sits inside the card border, rounded with the card corners.
const CARD_STRIPE_BASE =
  "relative pl-5 before:absolute before:inset-y-0 before:left-0 before:w-[3px] before:rounded-l-[7px] before:content-['']";

const CARD_TONE_STRIPE_CLASS: Readonly<Record<SelectOptionTone, string>> = {
  bad: `${CARD_STRIPE_BASE} before:bg-status-bad`,
  warn: `${CARD_STRIPE_BASE} before:bg-status-warn`,
  ok: `${CARD_STRIPE_BASE} before:bg-status-ok`,
  critical: `${CARD_STRIPE_BASE} before:bg-status-critical`,
  accent: `${CARD_STRIPE_BASE} before:bg-primary`,
  neutral: `${CARD_STRIPE_BASE} before:bg-border-strong`,
};

export function rowToneClass(tone: SelectOptionTone | undefined): string {
  return tone === undefined ? "" : ROW_TONE_STRIPE_CLASS[tone];
}

// `fill` tints the row in the tone colour (4 % mixed into the card colour) and draws no stripe.
// Pinned and sticky cells paint an opaque background of their own, so the tint and the hover colour
// sit on every cell instead of on the row. A native select in a bad/critical row takes the tone as
// border, text and a 5 % background. Class names are spelled out so Tailwind finds them.
const SELECT_BAD =
  "[&_select]:border-status-bad [&_select]:text-status-bad [&_select]:bg-status-bad/5";
const SELECT_CRITICAL =
  "[&_select]:border-status-critical [&_select]:text-status-critical [&_select]:bg-status-critical/5";
const ROW_TONE_FILL_CLASS: Readonly<Record<SelectOptionTone, string>> = {
  bad: `[&>td]:bg-[color-mix(in_srgb,var(--color-status-bad)_4%,var(--color-card))] hover:[&>td]:bg-[color-mix(in_srgb,var(--color-status-bad)_4%,color-mix(in_srgb,var(--color-muted)_50%,var(--color-card)))] ${SELECT_BAD}`,
  warn: "[&>td]:bg-[color-mix(in_srgb,var(--color-status-warn)_4%,var(--color-card))] hover:[&>td]:bg-[color-mix(in_srgb,var(--color-status-warn)_4%,color-mix(in_srgb,var(--color-muted)_50%,var(--color-card)))]",
  ok: "[&>td]:bg-[color-mix(in_srgb,var(--color-status-ok)_4%,var(--color-card))] hover:[&>td]:bg-[color-mix(in_srgb,var(--color-status-ok)_4%,color-mix(in_srgb,var(--color-muted)_50%,var(--color-card)))]",
  critical: `[&>td]:bg-[color-mix(in_srgb,var(--color-status-critical)_4%,var(--color-card))] hover:[&>td]:bg-[color-mix(in_srgb,var(--color-status-critical)_4%,color-mix(in_srgb,var(--color-muted)_50%,var(--color-card)))] ${SELECT_CRITICAL}`,
  accent:
    "[&>td]:bg-[color-mix(in_srgb,var(--color-primary)_4%,var(--color-card))] hover:[&>td]:bg-[color-mix(in_srgb,var(--color-primary)_4%,color-mix(in_srgb,var(--color-muted)_50%,var(--color-card)))]",
  neutral: "",
};
const CARD_TONE_FILL_CLASS: Readonly<Record<SelectOptionTone, string>> = {
  bad: `bg-[color-mix(in_srgb,var(--color-status-bad)_4%,var(--color-card))] ${SELECT_BAD}`,
  warn: "bg-[color-mix(in_srgb,var(--color-status-warn)_4%,var(--color-card))]",
  ok: "bg-[color-mix(in_srgb,var(--color-status-ok)_4%,var(--color-card))]",
  critical: `bg-[color-mix(in_srgb,var(--color-status-critical)_4%,var(--color-card))] ${SELECT_CRITICAL}`,
  accent: "bg-[color-mix(in_srgb,var(--color-primary)_4%,var(--color-card))]",
  neutral: "",
};

export function rowFillClass(tone: SelectOptionTone | undefined): string {
  return tone === undefined ? "" : ROW_TONE_FILL_CLASS[tone];
}

export function cardFillClass(tone: SelectOptionTone | undefined): string {
  return tone === undefined ? "" : CARD_TONE_FILL_CLASS[tone];
}

const TONE_DOT_CLASS: Readonly<Record<SelectOptionTone, string>> = {
  bad: "bg-status-bad",
  warn: "bg-status-warn",
  ok: "bg-status-ok",
  critical: "bg-status-critical",
  accent: "bg-primary",
  neutral: "bg-status-neutral",
};

/** Background class of the small tone dot that `rowToneMarker: "dot"` draws in front of a row. */
export function toneDotClass(tone: SelectOptionTone): string {
  return TONE_DOT_CLASS[tone];
}

export function cardToneClass(tone: SelectOptionTone | undefined): string {
  return tone === undefined ? "" : CARD_TONE_STRIPE_CLASS[tone];
}
