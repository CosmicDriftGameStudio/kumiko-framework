import type { AppSchema } from "@cosmicdrift/kumiko-renderer/web";
import { AI_AGENT_FEATURE_NAME, MY_PERMISSIONS_SCREEN_ID } from "../constants.ts";

// The schema is projected per role, so the caller screen's presence tells whether
// the user may talk to the assistant without duplicating CALLER_SCREEN_ACCESS.
export function canUseAssistant(schema: AppSchema): boolean {
  return schema.features.some(
    (feature) =>
      feature.featureName === AI_AGENT_FEATURE_NAME &&
      feature.screens.some((screen) => screen.id === MY_PERMISSIONS_SCREEN_ID),
  );
}
