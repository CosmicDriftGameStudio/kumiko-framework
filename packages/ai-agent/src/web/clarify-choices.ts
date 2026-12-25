import { clarifyOptionLabel, clarifyOptionPreview } from "../clarify-options.ts";
import { stripDisplayControlChars } from "../label.ts";
import type { ClarifyChoice, ClarifyOption } from "../types.ts";

// Stripping can leave an empty option or collapse two into one; the first of a pair keeps its preview.
export function uniqueClarifyChoices(options: readonly ClarifyOption[]): readonly ClarifyChoice[] {
  const byLabel = new Map<string, ClarifyChoice>();
  for (const option of options) {
    const label = stripDisplayControlChars(clarifyOptionLabel(option));
    if (label.length === 0 || byLabel.has(label)) continue;
    const rawPreview = clarifyOptionPreview(option);
    const preview = rawPreview === undefined ? "" : stripDisplayControlChars(rawPreview);
    byLabel.set(label, preview.length > 0 ? { label, preview } : { label });
  }
  return [...byLabel.values()];
}

const CLARIFY_MAX_BUTTON_OPTIONS = 4;

export type ClarifyInputView = {
  readonly shownSelected: string;
  readonly shownFreeText: string;
  readonly optionsAsButtons: boolean;
  readonly freeTextVisible: boolean;
};

export function clarifyInputView(state: {
  readonly options: readonly string[];
  readonly answered: boolean;
  readonly givenAnswer: string;
  readonly selected: string | null;
  readonly freeText: string;
  readonly writingOwn: boolean;
}): ClarifyInputView {
  const { options, answered, givenAnswer, selected, freeText, writingOwn } = state;
  const answerIsOption = options.includes(givenAnswer);
  const optionsAsButtons = options.length > 0 && options.length <= CLARIFY_MAX_BUTTON_OPTIONS;
  return {
    shownSelected: answered ? givenAnswer : (selected ?? ""),
    shownFreeText: answered ? (answerIsOption ? "" : givenAnswer) : freeText,
    optionsAsButtons,
    freeTextVisible: !optionsAsButtons || writingOwn || (answered && !answerIsOption),
  };
}
