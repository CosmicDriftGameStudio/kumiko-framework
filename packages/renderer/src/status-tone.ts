import type { SelectOptionTone } from "@cosmicdrift/kumiko-framework/ui-types";
import { SELECT_OPTION_TONES } from "@cosmicdrift/kumiko-types/fields";
import { isOneOf } from "@cosmicdrift/kumiko-types/type-guards";

export type StatusTone = "ok" | "warn" | "bad" | "critical" | "muted";

/** Tones a badge can request: the status tones plus the brand `accent` and the palette's `violet`. */
export type StatusBadgeOptionTone = StatusTone | "accent" | "violet";

// Status value -> StatusTone heuristic, shared by every surface that shows a
// raw status value without a tone of its own (projectionDetail header badge,
// list cells). Covers the common status vocabularies; unknown values stay
// undefined so the caller keeps its own neutral default.
const STATUS_TONE_BY_VALUE: Readonly<Record<string, StatusTone>> = {
  ok: "ok",
  active: "ok",
  done: "ok",
  complete: "ok",
  completed: "ok",
  paid: "ok",
  approved: "ok",
  published: "ok",
  success: "ok",
  pending: "warn",
  processing: "warn",
  review: "warn",
  "in-review": "warn",
  waiting: "warn",
  open: "warn",
  draft: "warn",
  failed: "bad",
  error: "bad",
  overdue: "bad",
  rejected: "bad",
  blocked: "bad",
  critical: "bad",
};

const STATUS_TONE_BY_OPTION_TONE: Readonly<Record<SelectOptionTone, StatusBadgeOptionTone>> = {
  ok: "ok",
  warn: "warn",
  bad: "bad",
  critical: "critical",
  accent: "accent",
  neutral: "muted",
};

// Own-key check: an unknown tone from an untyped definition must yield undefined so callers fall back to the value heuristic.
export function statusToneForOptionTone(
  tone: SelectOptionTone | "violet",
): StatusBadgeOptionTone | undefined {
  if (tone === "violet") return "violet";
  return Object.hasOwn(STATUS_TONE_BY_OPTION_TONE, tone)
    ? STATUS_TONE_BY_OPTION_TONE[tone]
    : undefined;
}

export function statusToneForValue(value: string): StatusTone | undefined {
  const slug = value
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, "-");
  // Own-key check: the value comes from row data, and a plain object lookup
  // would hand back `Object.prototype.constructor` & friends as a "tone".
  return Object.hasOwn(STATUS_TONE_BY_VALUE, slug) ? STATUS_TONE_BY_VALUE[slug] : undefined;
}

export function isSelectOptionTone(value: unknown): value is SelectOptionTone {
  return isOneOf(SELECT_OPTION_TONES, value);
}

// enumOption's `tones` arrive with the untyped spec, so each entry is checked here.
export function enumOptionTones(
  spec: Readonly<Record<string, unknown>>,
): Readonly<Partial<Record<string, SelectOptionTone>>> | undefined {
  const tones = spec["tones"];
  if (spec["format"] !== "enumOption" || typeof tones !== "object" || tones === null) {
    return undefined;
  }
  const out: Partial<Record<string, SelectOptionTone>> = {};
  for (const [option, tone] of Object.entries(tones)) {
    if (isSelectOptionTone(tone)) out[option] = tone;
  }
  return out;
}

/** Tone of one select value: the declared option tone, else the value heuristic. */
export function statusToneForOption(
  value: string,
  optionTones: { readonly [value: string]: SelectOptionTone | "violet" | undefined } | undefined,
): StatusBadgeOptionTone | undefined {
  const declared =
    optionTones !== undefined && Object.hasOwn(optionTones, value) ? optionTones[value] : undefined;
  const declaredTone = declared !== undefined ? statusToneForOptionTone(declared) : undefined;
  return declaredTone ?? statusToneForValue(value);
}
