import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import { isFieldsEditSection, normalizeEditField, sectionFieldSpecs } from "../screen-helpers.ts";
import type { FeatureDefinition } from "../types/index.ts";
import type { ScreenDefinition } from "../types/screen.ts";
import { bootRuleError } from "./boot-rule.ts";
import { screenPlace } from "./place.ts";
import { SCREEN_RULES } from "./screens-rules.ts";

type FormScreen = Extract<ScreenDefinition, { type: "actionForm" | "secretMint" }>;

// Locked uploads and lists keep their own controls in reach, so they never count as dead.
const FIELD_TYPES_WITH_OWN_CONTROLS: ReadonlySet<string> = new Set([
  "file",
  "files",
  "image",
  "images",
  "embedded",
]);

// The renderer shows the submit button only for an editable field or submitPrefilled. Whatever
// could still make a form usable counts as usable here: a wrong error would block the boot.
export function validateFormHasSubmitButton(features: readonly FeatureDefinition[]): void {
  for (const feature of features) {
    const drawerScreens = drawerScreenIds(Object.values(feature.screens));
    for (const [screenId, screen] of Object.entries(feature.screens)) {
      if (screen.type !== "actionForm" && screen.type !== "secretMint") continue;
      if (screen.submitPrefilled === true || !locksEveryField(screen)) continue;
      if (canAskInDialog(screen, drawerScreens.has(screenId))) continue;
      throw bootRuleError(SCREEN_RULES.formWithoutSubmitButton, {
        message:
          `${screenPlace(feature.name, screenId)} (${screen.type}) would have no submit button: ` +
          `every field in its layout is readOnly: true or visible: false. Set ` +
          `submitPrefilled: true to send the form as it opens, or make a field editable.`,
      });
    }
  }
}

function locksEveryField(screen: FormScreen): boolean {
  // A form without fields is the action itself and always has its button.
  if (Object.keys(screen.fields).length === 0 || screen.layout.mode === "wizard") return false;
  return screen.layout.sections.every(
    (section) =>
      isFieldsEditSection(section) &&
      section.actions === undefined &&
      sectionFieldSpecs(section)
        .map(normalizeEditField)
        .every((spec) => {
          if (spec.visible === false) return true;
          const type = screen.fields[spec.field]?.type ?? "";
          return spec.readOnly === true && !FIELD_TYPES_WITH_OWN_CONTROLS.has(type);
        }),
  );
}

// An actionForm that only hides fields, opened over another screen, is asked as a confirm
// dialog whose own button submits (renderer: asksInDialog).
function canAskInDialog(screen: FormScreen, opensInDrawer: boolean): boolean {
  if (screen.type !== "actionForm" || screen.cancelTarget === false) return false;
  if (screen.redirect === undefined && !opensInDrawer) return false;
  const needsThePage = [
    screen.typeToConfirm,
    screen.formLink,
    screen.mailto,
    screen.footerActions,
  ].some((option) => option !== undefined);
  if (needsThePage) return false;
  return screen.layout.sections
    .filter(isFieldsEditSection)
    .flatMap(sectionFieldSpecs)
    .map(normalizeEditField)
    .every((spec) => spec.visible === false);
}

// Drawer actions sit in many places of a screen (rows, toolbars, sections, panels); a deep
// walk cannot miss one.
function drawerScreenIds(value: unknown, found = new Set<string>()): ReadonlySet<string> {
  if (Array.isArray(value)) {
    for (const item of value) drawerScreenIds(item, found);
  } else if (isPlainObject(value)) {
    if (value["kind"] === "drawer" && typeof value["screen"] === "string") {
      found.add(value["screen"]);
    }
    for (const nested of Object.values(value)) drawerScreenIds(nested, found);
  }
  return found;
}
