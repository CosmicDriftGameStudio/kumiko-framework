import { isFileField } from "../field-helpers.ts";
import { findEntity } from "../find-entity.ts";
import { normalizeEditField } from "../screen-helpers.ts";
import type {
  EditWriteFormFooterSection,
  EditWriteFormSection,
  ProjectionDetailScreenDefinition,
  RowAction,
  RowActionWriteHandler,
} from "../types/screen.ts";
import { bootRuleError } from "./boot-rule.ts";
import { assertWriteHandlerRegistered, validateDrawerTargetAction } from "./screens-actions.ts";
import { rejectFieldActions } from "./screens-field-actions.ts";
import { rejectWriteOnlyFormField, validateFormSelectOptions } from "./screens-forms-fields.ts";
import { PROJECTION_DETAIL_RULES } from "./screens-kind-projection-detail-rules.ts";
import {
  editSectionLabel,
  type ScreenValidationContext,
  validateRecordSectionActions,
} from "./screens-kind-shared.ts";
import type { ScreenSite } from "./screens-nav-targets.ts";
import {
  isSensitiveOrPasswordField,
  renderedEditFieldNames,
  rowFieldExtractorKeys,
} from "./screens-prefill.ts";

type FooterDrawerAction = Extract<RowAction, { readonly kind: "drawer" }>;

function isWriteHandlerAction(action: { readonly kind?: string }): action is RowActionWriteHandler {
  return action.kind === undefined || action.kind === "writeHandler";
}

// A drawer action sends its `params` (as prefill), a writeHandler action its `payload`.
function payloadKeysOf(
  action:
    | Exclude<RowAction, { readonly kind: "navigate" | "drawer" | "clientAction" }>
    | FooterDrawerAction,
): string[] {
  if (action.kind === "drawer") {
    return action.params === undefined ? [] : [...rowFieldExtractorKeys(action.params)];
  }
  const { payload } = action;
  if (payload === undefined) return ["id"];
  return "pick" in payload ? [...payload.pick] : Object.keys(payload.map);
}

const invalidSubmitWith = (message: string): Error =>
  bootRuleError(PROJECTION_DETAIL_RULES.submitWithInvalid, { message });

const invalidFooter = (message: string): Error =>
  bootRuleError(PROJECTION_DETAIL_RULES.footerWriteFormInvalid, { message });

function isShownOnlyOnTab(
  showOnTabs: readonly string[] | undefined,
  tabId: string | undefined,
): boolean {
  if (tabId === undefined || showOnTabs === undefined) return false;
  return showOnTabs.length > 0 && showOnTabs.every((tab) => tab === tabId);
}

export function validateSubmitWithSection(
  where: string,
  screen: ProjectionDetailScreenDefinition,
  section: EditWriteFormSection,
  submitWithIds: Set<string>,
): void {
  const { submitWith } = section;
  const label = editSectionLabel(section);
  // skip: a form without submitWith submits itself
  if (submitWith === undefined) return;
  const action = (screen.actions ?? []).find((a) => a.id === submitWith);
  if (action === undefined || !isWriteHandlerAction(action)) {
    throw invalidSubmitWith(
      `${where} section "${label}" sets submitWith "${submitWith}", which is not a writeHandler action in screen.actions.`,
    );
  }
  if (submitWithIds.has(submitWith)) {
    throw invalidSubmitWith(
      `${where} action "${submitWith}" is the submitWith of more than one writeForm — it can send one form only.`,
    );
  }
  submitWithIds.add(submitWith);
  // In tabs mode only the active tab's form is mounted, so the action must not show on any other tab.
  if (screen.layout.mode === "tabs" && !isShownOnlyOnTab(action.showOnTabs, section.id)) {
    throw invalidSubmitWith(
      `${where} action "${action.id}" is the submitWith of section "${label}" in a tabs layout, so it needs an id on that section and showOnTabs: ["<that id>"] — a form on another tab is not mounted and would not be sent.`,
    );
  }
  const payloadKeys = payloadKeysOf(action);
  const clash = section.fields
    .map((f) => normalizeEditField(f).field)
    .find((name) => payloadKeys.includes(name));
  if (clash !== undefined) {
    throw invalidSubmitWith(
      `${where} section "${label}" has the field "${clash}", which action "${action.id}" also sends in its payload — the write would be ambiguous. Rename the field or the payload key.`,
    );
  }
}

// A form file is stored pending until a handler saves it; only an upload stored as the host
// entity's field is bound by that entity's executor, so the form must name that entity.
function validateWriteFormUploadEntity(
  ctx: ScreenValidationContext,
  site: ScreenSite<"projectionDetail">,
  section: EditWriteFormSection,
): void {
  const where = `${site.where} section "${section.title}" (writeForm)`;
  const entityName = section.uploadEntity;
  const entity = entityName === undefined ? undefined : findEntity(ctx.featureMap, entityName);
  for (const [defName, fdef] of Object.entries(section.fieldDefs)) {
    if (!isFileField(fdef)) continue;
    if (section.uploadScreen !== undefined) {
      const [featureName = "", , screenId = ""] = section.uploadScreen.split(":");
      const target = ctx.featureMap.get(featureName)?.screens[screenId];
      const targetField = target?.type === "actionForm" ? target.fields[defName] : undefined;
      if (targetField !== undefined && isFileField(targetField)) continue;
      throw bootRuleError(PROJECTION_DETAIL_RULES.writeFormUploadEntityInvalid, {
        message: `${where} has uploadScreen "${section.uploadScreen}", which is not an actionForm screen with a file field "${defName}".`,
      });
    }
    if (entityName === undefined) {
      throw bootRuleError(PROJECTION_DETAIL_RULES.writeFormUploadEntityInvalid, {
        message:
          `${where} has the file field "${defName}" but no uploadEntity — without it the ` +
          `upload cannot be bound and fails. Set uploadEntity to the entity that has a file field "${defName}".`,
      });
    }
    if (entity === undefined) {
      throw bootRuleError(PROJECTION_DETAIL_RULES.writeFormUploadEntityInvalid, {
        message:
          `${where} has uploadEntity "${entityName}", which is not a registered entity. ` +
          `Name an entity that has a file field "${defName}".`,
      });
    }
    if (!isFileField(entity.fields[defName])) {
      throw bootRuleError(PROJECTION_DETAIL_RULES.writeFormUploadEntityInvalid, {
        message:
          `${where} has the file field "${defName}", but entity "${entityName}" has no file field ` +
          `of that name. Add it to the entity or rename the form field.`,
      });
    }
  }
}

function validateWriteFormFieldDefs(
  site: ScreenSite<"projectionDetail">,
  section: EditWriteFormSection,
): void {
  // A ref to a fieldDef the form never renders would never resolve.
  const writeFormFieldNames = new Set(section.fields.map((f) => normalizeEditField(f).field));
  for (const [defName, fdef] of Object.entries(section.fieldDefs)) {
    validateFormSelectOptions(
      site,
      `projectionDetail section "${section.title}" writeForm`,
      defName,
      fdef,
      writeFormFieldNames,
    );
    rejectWriteOnlyFormField(
      site,
      `projectionDetail section "${section.title}" writeForm`,
      defName,
      fdef,
    );
  }
  for (const f of section.fields) {
    rejectFieldActions(site, "projectionDetail writeForm", f);
    const fieldName = normalizeEditField(f).field;
    if (section.fieldDefs[fieldName] === undefined) {
      throw bootRuleError(PROJECTION_DETAIL_RULES.writeFormFieldWithoutDef, {
        message:
          `${site.where} section "${section.title}" ` +
          `(writeForm) field "${fieldName}" has no entry in fieldDefs — every rendered field needs ` +
          `a type declared there. Add the field to fieldDefs.`,
      });
    }
  }
}

export function validateProjectionDetailWriteForm(
  ctx: ScreenValidationContext,
  site: ScreenSite<"projectionDetail">,
  screen: ProjectionDetailScreenDefinition,
  section: EditWriteFormSection,
): void {
  const { screenId } = site;
  const featureName = ctx.feature.name;
  if (Object.keys(section.fieldDefs).length === 0) {
    throw bootRuleError(PROJECTION_DETAIL_RULES.writeFormFieldDefsEmpty, {
      message:
        `${site.where} section "${section.title}" ` +
        `(writeForm) has an empty fieldDefs map — declare at least one field type.`,
    });
  }
  if (section.fields.length === 0) {
    throw bootRuleError(PROJECTION_DETAIL_RULES.writeFormFieldsEmpty, {
      message:
        `${site.where} section "${section.title}" ` +
        `(writeForm) has zero fields — drop the section or add fields to it.`,
    });
  }
  validateWriteFormUploadEntity(ctx, site, section);
  validateWriteFormFieldDefs(site, section);
  if (screen.layout.mode === "wizard") {
    throw bootRuleError(PROJECTION_DETAIL_RULES.wizardWriteForm, {
      message:
        `${site.where} section "${section.title}" ` +
        `is kind "writeForm" in a wizard layout — a self-persisting form is not supported in a ` +
        `stepped form. Remove mode: "wizard" or drop the writeForm section.`,
    });
  }
  // skip: a footer form has no handler of its own, its actions write
  if (section.placement === "footer") return;
  assertWriteHandlerRegistered(
    featureName,
    `Screen "${screenId}" (projectionDetail) section "${section.title}" (writeForm)`,
    section.handler,
    ctx.allWriteHandlerQns,
  );
}

// A drawer action submits the footer input by prefilling its actionForm, so that form must take
// every footer field; one it does not render, or marks sensitive, would be dropped without a trace.
function validateFooterDrawerTarget(
  ctx: ScreenValidationContext,
  site: ScreenSite<"projectionDetail">,
  action: FooterDrawerAction,
  footerFields: ReadonlySet<string>,
): void {
  const where = `${site.where} footer writeForm`;
  validateDrawerTargetAction(ctx, site, "action", action);
  const target = ctx.feature.screens[action.screen];
  // skip: validateDrawerTargetAction rejected every other target type
  if (target?.type !== "actionForm") return;
  const about = `${where} action "${action.id}" opens drawer-target "${action.screen}"`;
  if (target.load !== undefined) {
    throw invalidFooter(
      `${about}, which declares load — a loaded form takes its values from the record, so it would ignore the footer input. Point the action at an actionForm without load.`,
    );
  }
  const rendered = renderedEditFieldNames(target.layout.sections);
  const missing = [...footerFields].filter((name) => !rendered.has(name));
  if (missing.length > 0) {
    throw invalidFooter(
      `${about}, whose layout does not list the footer field(s) ${missing
        .map((name) => `"${name}"`)
        .join(
          ", ",
        )} — the footer input would be lost on submit. List each footer field in the target's layout (visible: false is enough).`,
    );
  }
  const withheld = [...footerFields].find((name) =>
    isSensitiveOrPasswordField(target.fields[name]),
  );
  if (withheld !== undefined) {
    throw invalidFooter(
      `${about}, which marks the footer field "${withheld}" as sensitive or password — the renderer never prefills those, so the input would be lost on submit. Use a non-sensitive field in the target.`,
    );
  }
}

// Footer actions send the form's values with their own payload, so a missing writeHandler action
// leaves a form nothing could submit, and a shared key would make the write ambiguous.
export function validateProjectionDetailFooter(
  ctx: ScreenValidationContext,
  site: ScreenSite<"projectionDetail">,
  screen: ProjectionDetailScreenDefinition,
  footers: readonly EditWriteFormFooterSection[],
): void {
  const [section] = footers;
  // skip: the screen declares no footer form
  if (section === undefined) return;
  const where = `${site.where} footer writeForm`;
  if (footers.length > 1) {
    throw invalidFooter(
      `${where} is declared ${footers.length} times — a screen has at most one footer form.`,
    );
  }
  if (
    section.handler !== undefined ||
    section.submitLabel !== undefined ||
    section.submitWith !== undefined
  ) {
    throw invalidFooter(
      `${where} sets handler, submitLabel or submitWith — a footer form has no submit button of its own; its actions send it.`,
    );
  }
  if (screen.layout.mode === "wizard") {
    throw invalidFooter(
      `${where} is not supported in a wizard layout. Remove mode: "wizard" or the footer.`,
    );
  }
  validateRecordSectionActions(ctx, site, section);
  validateProjectionDetailWriteForm(ctx, site, screen, section);
  validateFooterSubmitActions(ctx, site, screen, section);
}

function validateFooterSubmitActions(
  ctx: ScreenValidationContext,
  site: ScreenSite<"projectionDetail">,
  screen: ProjectionDetailScreenDefinition,
  section: EditWriteFormFooterSection,
): void {
  const where = `${site.where} footer writeForm`;
  if (!(section.actions ?? []).some(isWriteHandlerAction)) {
    throw invalidFooter(
      `${where} has no writeHandler action in its actions — nothing would submit the form.`,
    );
  }
  const fieldNames = new Set(section.fields.map((f) => normalizeEditField(f).field));
  const submittingActions = (section.actions ?? []).filter(
    (action): action is RowActionWriteHandler | FooterDrawerAction =>
      isWriteHandlerAction(action) || action.kind === "drawer",
  );
  for (const action of submittingActions) {
    if ((screen.actions ?? []).some((own) => own.id === action.id)) {
      throw invalidFooter(
        `${where} action "${action.id}" has the id of an action of the screen — the form registry and the buttons are keyed by action id, so the two would collide. Rename the footer action.`,
      );
    }
    if (action.kind === "drawer") {
      validateFooterDrawerTarget(ctx, site, action, fieldNames);
    } else {
      assertWriteHandlerRegistered(
        ctx.feature.name,
        `${where} action "${action.id}"`,
        action.handler,
        ctx.allWriteHandlerQns,
      );
    }
    const clash = payloadKeysOf(action).find((key) => fieldNames.has(key));
    if (clash !== undefined) {
      throw invalidFooter(
        `${where} has the field "${clash}", which action "${action.id}" also sends in its payload — the write would be ambiguous. Rename the field or the payload key.`,
      );
    }
  }
}
