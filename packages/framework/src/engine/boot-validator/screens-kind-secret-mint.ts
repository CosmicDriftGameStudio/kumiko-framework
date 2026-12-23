import type { SecretMintScreenDefinition } from "../types/screen.ts";
import { bootRuleError } from "./boot-rule.ts";
import { validateInlineFormScreen, validateSecretMintConfirm } from "./screens-forms.ts";
import { SCREEN_KIND_RULES } from "./screens-kind-rules.ts";
import type { ScreenValidationContext } from "./screens-kind-shared.ts";
import type { ScreenSite } from "./screens-nav-targets.ts";

function validateSecretMintRevealFields(
  site: ScreenSite<"secretMint">,
  screen: SecretMintScreenDefinition,
): void {
  if (screen.reveal.fields.length === 0) {
    throw bootRuleError(SCREEN_KIND_RULES.secretMintRevealFieldsEmpty, {
      message:
        `${site.where} has an empty reveal.fields ` +
        `list — declare at least one field to reveal.`,
    });
  }
  const revealFieldNames = new Set<string>();
  for (const revealField of screen.reveal.fields) {
    if (typeof revealField.field !== "string" || revealField.field.trim() === "") {
      throw bootRuleError(SCREEN_KIND_RULES.secretMintRevealFieldNameEmpty, {
        message:
          `${site.where} has a reveal.fields entry ` +
          `with an empty or non-string "field". Set field to a non-empty string.`,
      });
    }
    if (revealFieldNames.has(revealField.field)) {
      throw bootRuleError(SCREEN_KIND_RULES.secretMintRevealFieldDuplicate, {
        message:
          `${site.where} reveal.fields has a ` +
          `duplicate field "${revealField.field}" — each revealed field must be unique.`,
      });
    }
    revealFieldNames.add(revealField.field);
    if (typeof revealField.label !== "string" || revealField.label.trim() === "") {
      throw bootRuleError(SCREEN_KIND_RULES.secretMintRevealFieldLabelEmpty, {
        message:
          `${site.where} reveal.fields entry ` +
          `"${revealField.field}" has an empty or non-string "label". Set label to a non-empty string.`,
      });
    }
  }
}

export function validateSecretMintScreen(
  ctx: ScreenValidationContext,
  site: ScreenSite<"secretMint">,
  screen: SecretMintScreenDefinition,
): void {
  validateInlineFormScreen(ctx, site, screen);
  validateSecretMintRevealFields(site, screen);
  validateSecretMintConfirm(ctx, site, screen);
}
