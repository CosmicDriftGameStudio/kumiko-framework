import { compareByCodepoint } from "../../utils/compare.ts";
import { isFieldsEditSection, normalizeEditField, sectionFieldSpecs } from "../screen-helpers.ts";
import type {
  ActionFormScreenDefinition,
  EditLayout,
  SecretMintScreenDefinition,
} from "../types/screen.ts";
import { validateActionFormPreview } from "./action-form-preview.ts";
import { bootRuleError } from "./boot-rule.ts";
import { validateFormDerivations, validateFormDerivationsEnforced } from "./form-derivations.ts";
import { screenPlace } from "./place.ts";
import { assertWriteHandlerRegistered } from "./screens-actions.ts";
import { validateActionFormFieldTexts } from "./screens-forms-field-texts.ts";
import { validateFormFieldsMap } from "./screens-forms-fields.ts";
import { validateFormLayoutSections, validateWizardLayout } from "./screens-forms-layout.ts";
import { FORM_LAYOUT_RULES } from "./screens-forms-layout-rules.ts";
import { validateInlineFormNavTargets } from "./screens-forms-nav.ts";
import { FORM_FIELD_RULES } from "./screens-forms-rules.ts";
import type { ScreenValidationContext } from "./screens-kind-shared.ts";
import { type ScreenSite, screenSite } from "./screens-nav-targets.ts";
import { isSensitiveOrPasswordField } from "./screens-prefill.ts";

// Shared by the mint step's own handler (screen.handler) and its optional
// confirm step (confirm.handler) — both are a bare write-handler QN with the
// same registration requirement.
function validateWriteHandlerRegistered(
  ctx: ScreenValidationContext,
  site: ScreenSite,
  context: string,
  handler: unknown,
): void {
  const { featureName, screenId } = site;
  if (!handler || typeof handler !== "string") {
    throw bootRuleError(FORM_FIELD_RULES.handlerEmpty, {
      message: `${screenPlace(
        featureName,
        screenId,
      )} (${context}) has empty or non-string handler. Set handler to a non-empty handler name.`,
    });
  }
  assertWriteHandlerRegistered(
    featureName,
    `Screen "${screenId}" (${context})`,
    handler,
    ctx.allWriteHandlerQns,
  );
}

function validateActionFormLabelEntity(
  ctx: ScreenValidationContext,
  site: ScreenSite,
  screen: ActionFormScreenDefinition,
): void {
  const { screenId } = site;
  if (screen.labelEntity === undefined || ctx.feature.entities?.[screen.labelEntity] !== undefined)
    return;
  throw bootRuleError(FORM_FIELD_RULES.labelEntityUnknown, {
    message: `${screenPlace(
      ctx.feature.name,
      screenId,
    )} (actionForm) labelEntity "${screen.labelEntity}" is not an entity of this feature. Known entities: ${Object.keys(
      ctx.feature.entities ?? {},
    )
      .sort(compareByCodepoint)
      .join(", ")}`,
  });
}

function validateActionFormUndo(
  ctx: ScreenValidationContext,
  site: ScreenSite,
  screen: ActionFormScreenDefinition,
): void {
  if (screen.undo === undefined) return;
  validateWriteHandlerRegistered(ctx, site, "actionForm undo", screen.undo.handler);
  if (screen.successMessage === undefined) {
    throw bootRuleError(FORM_FIELD_RULES.undoWithoutSuccessMessage, {
      message: `${screenPlace(site.featureName, site.screenId)} (actionForm) sets undo without successMessage — there is no toast to offer the undo in. Set successMessage or remove undo.`,
    });
  }
}

const TEXT_FIELD_TYPES: readonly string[] = ["text", "longText"];

// Sensitive values must not be filled by a query nor handed to a mail program in a link.
function isPlainTextField(screen: ActionFormScreenDefinition, name: string): boolean {
  const field = screen.fields[name];
  return (
    field !== undefined &&
    TEXT_FIELD_TYPES.includes(field.type) &&
    !isSensitiveOrPasswordField(field)
  );
}

function validateFillOnChange(site: ScreenSite, screen: ActionFormScreenDefinition): void {
  const fill = screen.fillOnChange;
  if (fill === undefined) return;
  const params = "pick" in fill.params ? fill.params.pick : Object.values(fill.params.map);
  const unknown = params.filter((name) => screen.fields[name] === undefined);
  const notText = Object.keys(fill.fields).filter((name) => !isPlainTextField(screen, name));
  if (params.length > 0 && unknown.length === 0 && notText.length === 0) return;
  throw bootRuleError(FORM_FIELD_RULES.fillOnChange, {
    message: `${site.where} fillOnChange needs params naming fields of this form and text targets. Unknown params: [${unknown.join(", ")}], targets that are no text field: [${notText.join(", ")}] (sensitive and password fields do not count).`,
  });
}

function validateMailto(site: ScreenSite, screen: ActionFormScreenDefinition): void {
  const mailto = screen.mailto;
  if (mailto === undefined) return;
  const notText = [mailto.to, mailto.subject, mailto.body].filter(
    (name) => !isPlainTextField(screen, name),
  );
  const laidOut = new Set(
    screen.layout.sections.flatMap((section) =>
      isFieldsEditSection(section)
        ? sectionFieldSpecs(section).map((spec) => normalizeEditField(spec).field)
        : [],
    ),
  );
  const notInLayout = (mailto.confirmFields ?? []).filter((name) => !laidOut.has(name));
  if (notText.length === 0 && notInLayout.length === 0 && screen.footerActions === undefined)
    return;
  throw bootRuleError(FORM_FIELD_RULES.mailtoFields, {
    message: `${site.where} mailto: no text field: [${notText.join(", ")}], confirmFields missing in the layout: [${notInLayout.join(", ")}]${
      screen.footerActions === undefined ? "" : ", and footerActions would save without sending"
    }. Sensitive and password fields do not count as text fields.`,
  });
}

// actionForm/secretMint have no entity link, only a write-handler QN +
// inline fields: checks handler registration, field types, layout refs, and nav targets.
export function validateInlineFormScreen(
  ctx: ScreenValidationContext,
  site: ScreenSite<"actionForm" | "secretMint">,
  screen: ActionFormScreenDefinition | SecretMintScreenDefinition,
): void {
  const { screenKind: kind, screenId } = site;
  validateWriteHandlerRegistered(ctx, site, kind, screen.handler);
  // Only a secretMint's own mint step may skip fields/sections entirely
  // (input-less mint) — actionForm always needs at least one field.
  const allowEmptyMintForm = kind === "secretMint";
  const fieldNames = validateFormFieldsMap(site, screen.fields, allowEmptyMintForm);
  validateFormLayoutSections(
    site,
    screen.layout,
    { fieldNames, fieldDefs: screen.fields },
    allowEmptyMintForm && fieldNames.size === 0,
  );
  validateWizardLayout(ctx, site, screen.layout, fieldNames);
  if (screen.type === "secretMint") {
    validateActionFormFieldTexts(site, screen, fieldNames);
  }
  if (screen.type === "actionForm") {
    validateActionFormLabelEntity(ctx, site, screen);
    validateActionFormFieldTexts(site, screen, fieldNames);
    validateActionFormPreview(ctx.feature.name, screenId, screen, fieldNames);
    validateFormDerivations(ctx.feature.name, screenId, screen);
    validateFormDerivationsEnforced(ctx.feature.name, screenId, screen, ctx.featureMap);
    rejectSingletonLoadWithIdParam(site, screen);
    validateActionFormUndo(ctx, site, screen);
    validateFillOnChange(site, screen);
    validateMailto(site, screen);
  }
  validateInlineFormNavTargets(ctx, site, screen);
}

function rejectSingletonLoadWithIdParam(
  site: ScreenSite,
  screen: ActionFormScreenDefinition,
): void {
  if (screen.load?.singleton === true && screen.load.idParam !== undefined) {
    throw bootRuleError(FORM_LAYOUT_RULES.loadSingletonWithIdParam, {
      message:
        `${site.where} sets both load.singleton: true ` +
        `and load.idParam — singleton means the query picks the row from the caller's context, so ` +
        `there is no record id to send under idParam. Remove idParam.`,
    });
  }
}

// SecretMintConfirmStep: an optional proof-of-receipt form rendered
// on the reveal card in place of the bare acknowledge button (TOTP enrollment:
// scan the code, then enter one). Unlike the mint step, confirm always needs
// at least one field — a step whose only job is proving receipt with no input
// would be meaningless.
export function validateSecretMintConfirm(
  ctx: ScreenValidationContext,
  site: ScreenSite,
  screen: SecretMintScreenDefinition,
): void {
  const { screenId } = site;
  const confirm = screen.confirm;
  // skip: the screen declares no confirm step — nothing to validate.
  if (confirm === undefined) return;
  const confirmSite = screenSite(ctx.feature.name, screenId, "secretMint confirm");
  validateWriteHandlerRegistered(ctx, confirmSite, confirmSite.screenKind, confirm.handler);
  const fieldNames = validateFormFieldsMap(confirmSite, confirm.fields, false);
  validateFormLayoutSections(
    confirmSite,
    confirm.layout,
    { fieldNames, fieldDefs: confirm.fields },
    false,
  );
  assertConfirmIsPlainForm(confirmSite.where, confirm.layout);
  validateConfirmCarry(confirmSite.where, confirm.carry, fieldNames);
}

// A one-time reveal-confirm is not a multi-step flow, and persisting a draft of it would
// re-open the leak (a lingering copy of the just-revealed secret in storage).
function assertConfirmIsPlainForm(where: string, layout: EditLayout): void {
  if (layout.mode !== undefined && layout.mode !== "single") {
    throw bootRuleError(FORM_LAYOUT_RULES.confirmLayoutMode, {
      message:
        `${where} sets layout.mode: ` +
        `"${layout.mode}" — a one-time reveal confirm step must stay a single-step form. ` +
        `Remove mode or set it to "single".`,
    });
  }
  if (layout.draft === true) {
    throw bootRuleError(FORM_LAYOUT_RULES.confirmLayoutDraft, {
      message:
        `${where} sets layout.draft: true — ` +
        `persisting a draft of the reveal-confirm step would leak the one-time secret into storage, ` +
        `the exact leak fw#2548 closed. Remove draft: true.`,
    });
  }
}

function validateConfirmCarry(
  where: string,
  carry: readonly string[] | undefined,
  fieldNames: ReadonlySet<string>,
): void {
  for (const carryField of carry ?? []) {
    if (typeof carryField !== "string" || carryField.trim() === "") {
      throw bootRuleError(FORM_LAYOUT_RULES.confirmCarryEntryEmpty, {
        message:
          `${where} has an empty or non-string ` +
          `entry in "carry". Use non-empty strings in carry.`,
      });
    }
    if (fieldNames.has(carryField)) {
      throw bootRuleError(FORM_LAYOUT_RULES.confirmCarryCollidesField, {
        message:
          `${where} carry field "${carryField}" ` +
          `also names a confirm.fields entry — a carried mint-payload value would silently ` +
          `overwrite the user-entered field of the same name. Rename one of them.`,
      });
    }
  }
}
