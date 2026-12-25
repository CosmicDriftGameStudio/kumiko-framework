import { describe, expect, test } from "bun:test";
import { createAiPipelineFeature } from "../feature.ts";

describe("ai-pipeline golden screens", () => {
  test("golden screens register and every i18n key they use has en, de and es", () => {
    const feature = createAiPipelineFeature([]);
    const goldenScreenIds = ["goldens", "golden-detail", "golden-form"];
    expect(goldenScreenIds.map((id) => feature.screens[id]?.type)).toEqual([
      "entityList",
      "projectionDetail",
      "actionForm",
    ]);
    expect(feature.navs?.["goldens"]).toMatchObject({ order: 50 });

    const goldenDefinitions = JSON.stringify([
      ...goldenScreenIds.map((id) => feature.screens[id]),
      feature.navs?.["goldens"],
    ]);
    const referencedKeys = [
      ...goldenDefinitions.matchAll(/"(ai-pipeline:(?:golden|nav|trial)\.[^"]+)"/g),
    ]
      .map((match) => match[1])
      .filter((key): key is string => key !== undefined);
    const requiredKeys = [
      ...referencedKeys,
      ...goldenScreenIds.map((id) => `screen:${id}.title`),
      ...["stepKey", "description", "input", "expectedOutput"].map(
        (field) => `ai-pipeline:entity:ai-golden:field:${field}`,
      ),
      ...["stepKey", "description", "inputJson", "expectedOutputJson"].map(
        (field) => `ai-pipeline:entity:__action-form__:field:${field}`,
      ),
    ];
    const missing = requiredKeys.flatMap((key) =>
      (["en", "de", "es"] as const)
        .filter((locale) => (feature.translations[key]?.[locale] ?? "") === "")
        .map((locale) => `${key}:${locale}`),
    );
    expect(requiredKeys.length).toBeGreaterThan(20);
    expect(missing).toEqual([]);
  });
});
