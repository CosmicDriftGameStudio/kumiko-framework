import { lookupByActionId } from "./action-id-lookup.ts";
import type { IconKey } from "./nav-icon.ts";

// Part B (fw-ui-defaults): id-derived default icon for actions that never
// declared one — a screen author still gets a recognizable glyph instead of
// a bare label. Checked against the actually registered IconKey vocabulary
// (nav-icon.ts) — no entry for verbs without a matching icon (e.g. "start",
// "pause").
export const ACTION_ICON_BY_ID: Readonly<Partial<Record<string, IconKey>>> = {
  delete: "trash",
  deletion: "trash",
  edit: "pencil",
  create: "plus",
  new: "plus",
  add: "plus",
  view: "eye",
  open: "eye",
  cancel: "x",
  reject: "x",
  complete: "check",
  resolve: "check",
  approve: "check",
  archive: "archive",
  publish: "upload",
  duplicate: "copy",
  copy: "copy",
  download: "download",
  refresh: "refresh",
  retry: "refresh",
  settings: "settings",
  share: "share",
  send: "send",
};

// Resolution order: author-declared `icon` wins, then the id-derived default.
// `declared` is `undefined` when the action declares no `icon`.
export function resolveActionIcon(id: string, declared?: IconKey | false): IconKey | undefined {
  if (declared === false) return undefined;
  if (declared !== undefined) return declared;
  return lookupByActionId(ACTION_ICON_BY_ID, id);
}
