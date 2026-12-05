import type { SelectOptionTone } from "./fields.ts";
import type { DashboardStatTone } from "./screen-dashboard.ts";
import type { ListBadgeTone } from "./screen-entity-list.ts";

export const UI_TONES = [
  "ok",
  "warn",
  "bad",
  "critical",
  "accent",
  "info",
  "violet",
  "muted",
] as const;

export type UiTone = (typeof UI_TONES)[number];

const SELECT_OPTION_TONE_TO_UI_TONE = {
  ok: "ok",
  warn: "warn",
  bad: "bad",
  critical: "critical",
  accent: "accent",
  neutral: "muted",
} as const satisfies Record<SelectOptionTone, UiTone>;

const LIST_BADGE_TONE_TO_UI_TONE = {
  positive: "ok",
  warn: "warn",
  negative: "bad",
  neutral: "muted",
  info: "info",
  violet: "violet",
} as const satisfies Record<ListBadgeTone, UiTone>;

// `default` stays uncoloured (undefined) so a stat tile is not greyed out.
const DASHBOARD_STAT_TONE_TO_UI_TONE = {
  default: undefined,
  positive: "ok",
  ok: "ok",
  warn: "warn",
  negative: "bad",
} as const satisfies Record<DashboardStatTone, UiTone | undefined>;

export function uiToneOfSelectOptionTone(tone: SelectOptionTone): UiTone {
  return SELECT_OPTION_TONE_TO_UI_TONE[tone];
}

export function uiToneOfListBadgeTone(tone: ListBadgeTone): UiTone {
  return LIST_BADGE_TONE_TO_UI_TONE[tone];
}

export function uiToneOfDashboardStatTone(tone: DashboardStatTone): UiTone | undefined {
  return DASHBOARD_STAT_TONE_TO_UI_TONE[tone];
}

function isOwnKey<T extends object>(table: T, word: string): word is Extract<keyof T, string> {
  return Object.hasOwn(table, word);
}

// Runtime row values may carry a word of any of the three tone sets; words shared between sets map identically.
export function uiToneOfWord(word: string): UiTone | undefined {
  if (isOwnKey(SELECT_OPTION_TONE_TO_UI_TONE, word)) return SELECT_OPTION_TONE_TO_UI_TONE[word];
  if (isOwnKey(LIST_BADGE_TONE_TO_UI_TONE, word)) return LIST_BADGE_TONE_TO_UI_TONE[word];
  if (isOwnKey(DASHBOARD_STAT_TONE_TO_UI_TONE, word)) return DASHBOARD_STAT_TONE_TO_UI_TONE[word];
  return undefined;
}
