// kumiko-feature-version: 1
//
// ai-agent-edit — marker add-on for ai-agent. Mounting this feature is the
// only thing it does: `ai-agent`'s `approve-always` write handler checks
// `ctx.registry.features.has(AI_AGENT_EDIT_FEATURE_NAME)` before letting a
// caller turn a proposal into a set of "always" permission rules. Keeping
// this as a separate feature behind its own subpath (instead of a config flag
// on ai-agent) lets a deployment leave it out entirely rather than merely
// defaulting it off.

import { defineFeature, type FeatureDefinition } from "@cosmicdrift/kumiko-framework/engine";
import { AI_AGENT_EDIT_FEATURE_NAME } from "./feature-name.ts";

export function createAiAgentEditFeature(): FeatureDefinition {
  return defineFeature(AI_AGENT_EDIT_FEATURE_NAME, (r) => {
    r.describe(
      "Marker add-on for ai-agent: its mere presence in the registry unlocks `ai-agent:write:approve-always`, letting a caller approve a proposal while also recording an `always` permission rule for every handler it touched, so equivalent future write calls auto-dispatch in `edit` mode.",
    );
    r.uiHints({ displayLabel: "AI Agent — Edit Mode", category: "ai", recommended: false });
    r.requires({ features: ["ai-agent"] });
  });
}
