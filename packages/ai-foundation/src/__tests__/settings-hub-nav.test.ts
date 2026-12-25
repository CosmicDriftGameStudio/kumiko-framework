// Apps link to the nav QNs of the AI settings (`ai-foundation:nav:connections`, ...). This pins
// that the screens and navs exist, boot through the framework validator and carry the roles the
// lock (`tenantConfigurable: false`) leaves to each audience.
import { describe, expect, test } from "bun:test";
import { createConfigFeature } from "@cosmicdrift/kumiko-bundled-features/config";
import { createSecretsFeature } from "@cosmicdrift/kumiko-bundled-features/secrets";
import { validateBoot } from "@cosmicdrift/kumiko-framework/engine";
import { createAiFoundationFeature } from "../feature.ts";

function featuresOf(tenantConfigurable: boolean) {
  const foundation = createAiFoundationFeature({ tenantConfigurable });
  return { foundation, features: [createConfigFeature(), createSecretsFeature(), foundation] };
}

describe.each([true, false])("ai-foundation screens with tenantConfigurable %p", (configurable) => {
  test("boots through the framework validator", () => {
    expect(() => validateBoot(featuresOf(configurable).features)).not.toThrow();
  });

  test("declares the provider list, the form, the standard models and the platform keys", () => {
    const { foundation } = featuresOf(configurable);
    expect(Object.keys(foundation.screens).sort()).toEqual([
      "ai-calls",
      "connection-edit",
      "connections",
      "platform",
      "platform-standard-models",
      "standard-models",
    ]);
    expect(Object.keys(foundation.navs).sort()).toEqual([
      "ai-calls",
      "connections",
      "platform",
      "platform-standard-models",
      "standard-models",
    ]);
  });

  test("the AI calls screen and nav are for TenantAdmin and SystemAdmin", () => {
    const { foundation } = featuresOf(configurable);
    const roles = { roles: ["TenantAdmin", "SystemAdmin"] };
    expect(foundation.screens["ai-calls"]?.access).toEqual(roles);
    expect(foundation.navs["ai-calls"]?.access).toEqual(roles);
  });

  test("the platform screen is SystemAdmin only", () => {
    const platform = featuresOf(configurable).foundation.screens["platform"];
    expect(platform?.access).toEqual({ roles: ["SystemAdmin"] });
  });

  test("the standard models cover text, images, dictation and read-aloud", () => {
    const screen = featuresOf(configurable).foundation.screens["standard-models"];
    if (screen?.type !== "configEdit") throw new Error("expected a configEdit screen");
    expect(Object.keys(screen.configKeys)).toEqual(
      expect.arrayContaining([
        "textConnection",
        "textModel",
        "imageConnection",
        "imageModel",
        "transcriptionConnection",
        "transcriptionModel",
        "speechConnection",
        "speechModel",
        "speechVoice",
      ]),
    );
  });
});
