import type { SecretMintScreenDefinition } from "../types/screen.ts";
import { bootRuleError } from "./boot-rule.ts";
import { validateInlineFormScreen, validateSecretMintConfirm } from "./screens-forms.ts";
import { SCREEN_KIND_RULES } from "./screens-kind-rules.ts";
import type { ScreenValidationContext } from "./screens-kind-shared.ts";

function validateSecretMintRevealFields(
  featureName: string,
  screenId: string,
  screen: SecretMintScreenDefinition,
): void {
  if (screen.reveal.fields.length === 0) {
    throw bootRuleError(SCREEN_KIND_RULES.secretMintRevealFieldsEmpty, {
      message:
        `[Feature ${featureName}] Screen "${screenId}" (secretMint) has an empty reveal.fields ` +
        `list — declare at least one field to reveal.`,
    });
  }
  const revealFieldNames = new Set<string>();
  let valueFieldCount = 0;
  for (const revealField of screen.reveal.fields) {
    const hasField = "field" in revealField;
    const hasText = "text" in revealField;
    if (hasField === hasText) {
      throw bootRuleError(SCREEN_KIND_RULES.secretMintRevealEntryShapeInvalid, {
        message:
          `[Feature ${featureName}] Screen "${screenId}" (secretMint) has a reveal.fields entry ` +
          `with ${hasField ? 'both "field" and "text"' : 'neither "field" nor "text"'} — set exactly one of them.`,
      });
    }
    if (hasText) {
      if (typeof revealField.text !== "string" || revealField.text.trim() === "") {
        throw bootRuleError(SCREEN_KIND_RULES.secretMintRevealTextEmpty, {
          message:
            `[Feature ${featureName}] Screen "${screenId}" (secretMint) has a reveal.fields entry ` +
            `with an empty or non-string "text". Set text to a non-empty i18n key.`,
        });
      }
      assertRevealLabel(featureName, screenId, revealField.text, revealField.label);
      continue;
    }
    valueFieldCount++;
    if (typeof revealField.field !== "string" || revealField.field.trim() === "") {
      throw bootRuleError(SCREEN_KIND_RULES.secretMintRevealFieldNameEmpty, {
        message:
          `[Feature ${featureName}] Screen "${screenId}" (secretMint) has a reveal.fields entry ` +
          `with an empty or non-string "field". Set field to a non-empty string.`,
      });
    }
    if (revealFieldNames.has(revealField.field)) {
      throw bootRuleError(SCREEN_KIND_RULES.secretMintRevealFieldDuplicate, {
        message:
          `[Feature ${featureName}] Screen "${screenId}" (secretMint) reveal.fields has a ` +
          `duplicate field "${revealField.field}" — each revealed field must be unique.`,
      });
    }
    revealFieldNames.add(revealField.field);
    assertRevealLabel(featureName, screenId, revealField.field, revealField.label);
  }
  if (valueFieldCount === 0) {
    throw bootRuleError(SCREEN_KIND_RULES.secretMintRevealFieldsEmpty, {
      message:
        `[Feature ${featureName}] Screen "${screenId}" (secretMint) reveals only fixed "text" ` +
        `entries — declare at least one "field" entry that carries the minted value.`,
    });
  }
}

function assertRevealLabel(
  featureName: string,
  screenId: string,
  entryName: string,
  label: unknown,
): void {
  if (typeof label !== "string" || label.trim() === "") {
    throw bootRuleError(SCREEN_KIND_RULES.secretMintRevealFieldLabelEmpty, {
      message:
        `[Feature ${featureName}] Screen "${screenId}" (secretMint) reveal.fields entry ` +
        `"${entryName}" has an empty or non-string "label". Set label to a non-empty string.`,
    });
  }
}

export function validateSecretMintScreen(
  ctx: ScreenValidationContext,
  screenId: string,
  screen: SecretMintScreenDefinition,
): void {
  validateInlineFormScreen(
    ctx.feature,
    screenId,
    screen,
    "secretMint",
    ctx.allWriteHandlerQns,
    ctx,
    ctx.featureMap,
  );
  validateSecretMintRevealFields(ctx.feature.name, screenId, screen);
  validateSecretMintConfirm(ctx.feature, screenId, screen, ctx.allWriteHandlerQns);
}
