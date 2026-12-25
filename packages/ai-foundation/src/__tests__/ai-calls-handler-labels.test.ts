import { describe, expect, test } from "bun:test";
import { createAiFoundationFeature } from "../feature.ts";

const KEY_PREFIX = "ai-foundation:aiCalls.handler.option:";
const APP_HANDLER = "my-app:write:classify-mail";
const BUILT_IN_HANDLER = "ai-triage:query:triage";
const appLabel = { en: "Mail triage", de: "Mail-Einordnung", es: "Clasificación de correo" };

describe("ai-foundation aiCalls.handlerLabels", () => {
  test("an app handler label is registered under the handler option key", () => {
    const feature = createAiFoundationFeature({
      aiCalls: { handlerLabels: { [APP_HANDLER]: appLabel } },
    });
    expect(feature.translations[`${KEY_PREFIX}${APP_HANDLER}`]).toEqual(appLabel);
  });

  test("an app label replaces the built-in label of the same handler, others stay", () => {
    const feature = createAiFoundationFeature({
      aiCalls: { handlerLabels: { [BUILT_IN_HANDLER]: appLabel } },
    });
    expect(feature.translations[`${KEY_PREFIX}${BUILT_IN_HANDLER}`]).toEqual(appLabel);
    expect(feature.translations[`${KEY_PREFIX}ai-extract:query:extract`]?.["en"]).toBe(
      "Data extraction",
    );
  });

  test("connection fetches have a readable label", () => {
    const feature = createAiFoundationFeature({});
    expect(feature.translations[`${KEY_PREFIX}ai-foundation:connection-fetch`]?.["en"]).toBe(
      "AI call",
    );
  });

  test("without labels the app handler has no entry and shows its raw name", () => {
    const feature = createAiFoundationFeature({});
    expect(feature.translations).not.toHaveProperty(`${KEY_PREFIX}${APP_HANDLER}`);
  });
});
