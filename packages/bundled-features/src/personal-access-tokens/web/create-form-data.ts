import type { PatKind } from "./constants.ts";
import type { PatLevel } from "./scopes.ts";

export type PatCreateFormKind = {
  readonly kind: PatKind;
  readonly defaultDays: number;
  readonly maxDays: number;
};

export type PatCreateFormLevel = {
  readonly level: PatLevel;
  /** Sentence for the summary; the level's option label when the app declares none. */
  readonly summaryKey: string;
};

export type PatCreateFormScope = {
  readonly name: string;
  readonly labelKey: string;
  readonly descriptionKey?: string;
  /** Only the levels the caller's role can really use through a token; never empty. */
  readonly levels: readonly PatCreateFormLevel[];
  /** A query a token of this scope can call with an empty payload. */
  readonly exampleQuery?: string;
};

export type PatCreateFormData = {
  readonly kinds: readonly PatCreateFormKind[];
  readonly scopes: readonly PatCreateFormScope[];
  /** Set only when the app sends a reminder mail before a token expires. */
  readonly reminderDaysBefore?: number;
  /** Translation key of the app's guide URL. */
  readonly guideUrl?: string;
  /** Translation key naming examples of what no token can reach. */
  readonly blockedExamples?: string;
};
