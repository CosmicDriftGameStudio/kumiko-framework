import type { AccessRule } from "@cosmicdrift/kumiko-framework/engine";
import type { CustomScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { HANDBOOK_GUIDES_SCREEN_ID } from "./constants.ts";

// The component is mounted by the web client plugin under the screen's short id.
export function createGuidesScreen(access: AccessRule): CustomScreenDefinition {
  return {
    id: HANDBOOK_GUIDES_SCREEN_ID,
    type: "custom",
    native: "web-only",
    renderer: { react: { __component: HANDBOOK_GUIDES_SCREEN_ID } },
    description:
      "The guides for people: a search over the handbook's task pages, the guides that fit the last page, all guides by area, and a reading view per guide with a button that lets the AI prepare the task. Opened with the search param `page` set to a guide id.",
    access,
    dormant: true,
  };
}
