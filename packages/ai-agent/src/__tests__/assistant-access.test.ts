import { describe, expect, test } from "bun:test";
import type { FeatureSchema } from "@cosmicdrift/kumiko-framework/ui-types";
import { AI_AGENT_FEATURE_NAME, MY_PERMISSIONS_SCREEN_ID } from "../constants.ts";
import { createAiAgentFeature } from "../feature.ts";
import { PERMISSIONS_SCREEN_ID } from "../screens.ts";
import { canUseAssistant } from "../web/assistant-access.ts";

const aiAgentFeature = createAiAgentFeature();

function featureWithScreens(featureName: string, screenIds: readonly string[]): FeatureSchema {
  return {
    featureName,
    entities: {},
    screens: screenIds.map((id) => {
      const screen = aiAgentFeature.screens[id];
      if (!screen) throw new Error(`ai-agent has no screen ${id}`);
      return screen;
    }),
  };
}

describe("canUseAssistant", () => {
  test("is true when the role-projected schema contains the ai-agent caller screen", () => {
    const features = [featureWithScreens(AI_AGENT_FEATURE_NAME, [MY_PERMISSIONS_SCREEN_ID])];
    expect(canUseAssistant({ features })).toBe(true);
  });

  test("is false when the caller screen was projected away for the role", () => {
    const features = [featureWithScreens(AI_AGENT_FEATURE_NAME, [PERMISSIONS_SCREEN_ID])];
    expect(canUseAssistant({ features })).toBe(false);
  });

  test("is false when another feature owns a screen with the same id", () => {
    const features = [featureWithScreens("other", [MY_PERMISSIONS_SCREEN_ID])];
    expect(canUseAssistant({ features })).toBe(false);
  });
});
