import type { FieldAffix, normalizeEditField } from "@cosmicdrift/kumiko-framework/ui-types";
import type { EditFieldViewModel, Translate } from "./types.ts";

export type NormalizedEditField = ReturnType<typeof normalizeEditField>;

function translateAffix(affix: FieldAffix, translate: Translate): FieldAffix {
  return typeof affix === "string" ? translate(affix) : affix;
}

type FieldAffixHints = Pick<
  EditFieldViewModel,
  | "placeholder"
  | "emptyLabel"
  | "prefix"
  | "suffix"
  | "fillAction"
  | "optionDescriptions"
  | "aiAssist"
  | "editor"
  | "valueChips"
  | "quickChoices"
  | "textChips"
  | "concealed"
  | "badge"
  | "hintField"
  | "hideOnNarrow"
  | "actions"
  | "copyable"
>;

type NormalizedAiAssist = NonNullable<NormalizedEditField["aiAssist"]>;
type NormalizedBadge = NonNullable<NormalizedEditField["badge"]>;

function translateAiAssist(
  aiAssist: NormalizedAiAssist,
  translate: Translate,
): NonNullable<EditFieldViewModel["aiAssist"]> {
  return {
    query: aiAssist.query,
    resultField: aiAssist.resultField,
    ...(aiAssist.noteField !== undefined && { noteField: aiAssist.noteField }),
    ...(aiAssist.contextFields !== undefined && { contextFields: aiAssist.contextFields }),
    ...(aiAssist.autoRun !== undefined && { autoRun: aiAssist.autoRun }),
    ...(aiAssist.chips !== undefined && {
      chips: aiAssist.chips.map((chip) => ({ ...chip, label: translate(chip.label) })),
    }),
    ...(aiAssist.prompt !== undefined && {
      prompt: {
        param: aiAssist.prompt.param,
        ...(aiAssist.prompt.placeholder !== undefined && {
          placeholder: translate(aiAssist.prompt.placeholder),
        }),
      },
    }),
  };
}

function translateBadge(
  badge: NormalizedBadge,
  translate: Translate,
): NonNullable<EditFieldViewModel["badge"]> {
  return "label" in badge ? { label: translate(badge.label), tone: badge.tone } : badge;
}

export function deriveFieldAffixHints(
  normalized: NormalizedEditField,
  translate: Translate,
): FieldAffixHints {
  return {
    ...deriveTranslatedAffixHints(normalized, translate),
    ...deriveFieldFlagHints(normalized),
  };
}

function deriveTranslatedAffixHints(
  normalized: NormalizedEditField,
  translate: Translate,
): FieldAffixHints {
  return {
    ...(normalized.placeholder !== undefined && { placeholder: translate(normalized.placeholder) }),
    ...(normalized.emptyLabel !== undefined && { emptyLabel: translate(normalized.emptyLabel) }),
    ...(normalized.prefix !== undefined && {
      prefix: translateAffix(normalized.prefix, translate),
    }),
    ...(normalized.suffix !== undefined && {
      suffix: translateAffix(normalized.suffix, translate),
    }),
    ...(normalized.fillAction !== undefined && {
      fillAction: { ...normalized.fillAction, label: translate(normalized.fillAction.label) },
    }),
    ...(normalized.quickChoices !== undefined && {
      quickChoices: normalized.quickChoices.map((c) => ({ ...c, label: translate(c.label) })),
    }),
    ...(normalized.textChips !== undefined && {
      textChips: normalized.textChips.map((c) => ({
        label: translate(c.label),
        text: translate(c.text),
      })),
    }),
    ...(normalized.optionDescriptions !== undefined && {
      optionDescriptions: Object.fromEntries(
        Object.entries(normalized.optionDescriptions).map(([value, key]) => [
          value,
          translate(key),
        ]),
      ),
    }),
    ...(normalized.aiAssist !== undefined && {
      aiAssist: translateAiAssist(normalized.aiAssist, translate),
    }),
    ...(normalized.badge !== undefined && {
      badge: translateBadge(normalized.badge, translate),
    }),
  };
}

function deriveFieldFlagHints(normalized: NormalizedEditField): FieldAffixHints {
  return {
    ...(normalized.editor !== undefined && { editor: normalized.editor }),
    ...(normalized.valueChips !== undefined && { valueChips: normalized.valueChips }),
    ...(normalized.concealed === true && { concealed: true as const }),
    ...(normalized.hintField !== undefined && { hintField: normalized.hintField }),
    ...(normalized.hideOnNarrow === true && { hideOnNarrow: true as const }),
    ...(normalized.actions !== undefined && { actions: normalized.actions }),
    ...(normalized.copyable === true && { copyable: true as const }),
  };
}
