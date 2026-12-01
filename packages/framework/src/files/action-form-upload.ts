import type { AnyFileFieldDef } from "@cosmicdrift/kumiko-types/fields";
import type {
  ActionFormScreenDefinition,
  ConfigEditScreenDefinition,
} from "@cosmicdrift/kumiko-types/screen";
import { hasAccess } from "../engine/access.ts";
import { isFileField } from "../engine/field-helpers.ts";
import type { Registry, SessionUser } from "../engine/types/index.ts";

// Same character set as the other upload identifiers: the screen QN is stored as the pending
// upload's entityType and compared by exact match, never interpolated into a storage key.
const ACTION_FORM_SCREEN_QN = /^[A-Za-z0-9_-]+:screen:[A-Za-z0-9_-]+$/;

export function isActionFormScreenQn(value: string): boolean {
  return ACTION_FORM_SCREEN_QN.test(value);
}

// A configEdit screen shares the actionForm upload wire (`actionForm` = screen QN): its fields
// are no entity fields, and the screen's access plus the config key's write access decide who
// may upload.
type UploadScreen = ActionFormScreenDefinition | ConfigEditScreenDefinition;

function findUploadScreen(
  registry: Pick<Registry, "getScreen">,
  screenQn: string,
): UploadScreen | undefined {
  if (!isActionFormScreenQn(screenQn)) return undefined;
  const screen = registry.getScreen(screenQn);
  return screen?.type === "actionForm" || screen?.type === "configEdit" ? screen : undefined;
}

/** The config key a configEdit screen saves `fieldName` into; undefined for actionForm screens. */
export function resolveConfigEditUploadKey(
  registry: Pick<Registry, "getScreen"> | undefined,
  screenQn: string,
  fieldName: string,
): string | undefined {
  const screen = registry && findUploadScreen(registry, screenQn);
  return screen?.type === "configEdit" ? screen.configKeys[fieldName] : undefined;
}

/** The files/images field `fieldName` of the registered actionForm screen `screenQn`, if any. */
export function resolveActionFormFileField(
  registry: Pick<Registry, "getScreen"> | undefined,
  screenQn: string,
  fieldName: string,
): AnyFileFieldDef | undefined {
  const screen = registry && findUploadScreen(registry, screenQn);
  if (screen?.type === "configEdit" && screen.configKeys[fieldName] === undefined) return undefined;
  const field = screen?.fields[fieldName];
  return field !== undefined && isFileField(field) ? field : undefined;
}

export type ActionFormFileField = {
  readonly screenQn: string;
  readonly fieldName: string;
  readonly fieldDef: AnyFileFieldDef;
};

export function listActionFormFileFields(
  registry: Pick<Registry, "getAllScreens"> | undefined,
): readonly ActionFormFileField[] {
  const found: ActionFormFileField[] = [];
  for (const [screenQn, screen] of registry?.getAllScreens() ?? []) {
    if (screen.type !== "actionForm") continue;
    for (const [fieldName, fieldDef] of Object.entries(screen.fields)) {
      if (isFileField(fieldDef)) found.push({ screenQn, fieldName, fieldDef });
    }
  }
  return found;
}

/**
 * Whether `user` may submit the actionForm `screenQn`: the screen's own access (when set) and
 * the access of its handler must both pass, so an upload is never accepted for a form the
 * caller could not submit.
 */
export function mayUseActionForm(
  registry: Pick<Registry, "getScreen" | "getWriteHandler" | "getConfigKey">,
  screenQn: string,
  user: Pick<SessionUser, "roles">,
  fieldName?: string,
): boolean {
  const screen = findUploadScreen(registry, screenQn);
  if (screen === undefined) return false;
  if (screen.access !== undefined && !hasAccess(user, screen.access)) return false;
  if (screen.type === "actionForm") {
    return hasAccess(user, registry.getWriteHandler(screen.handler)?.access);
  }
  // A configEdit upload is only stored for a caller who could also save the key it feeds.
  // A field without a key is left to the field resolver, which answers 400 and stores nothing.
  const keyQn = fieldName === undefined ? undefined : screen.configKeys[fieldName];
  if (keyQn === undefined) return true;
  const keyDef = registry.getConfigKey(keyQn);
  return keyDef !== undefined && hasAccess(user, { roles: keyDef.access.write });
}
