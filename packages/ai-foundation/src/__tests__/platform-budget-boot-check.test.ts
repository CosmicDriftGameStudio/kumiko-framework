import { describe, expect, test } from "bun:test";
import { createCapCounterFeature } from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import { defineFeature, type FeatureDefinition } from "@cosmicdrift/kumiko-framework/engine";
import {
  createAiFoundationFeature,
  singleModelPlugin,
  singleModelSpeechPlugin,
  singleModelTranscribePlugin,
} from "../feature.ts";
import { createMockProvider } from "../providers/mock.ts";
import { createMockSpeechProvider } from "../providers/speech-mock.ts";
import { createMockTranscribeProvider } from "../providers/transcribe-mock.ts";

const resolver = () => undefined;

function runBootChecks(feature: FeatureDefinition, mounted: readonly FeatureDefinition[]): void {
  for (const check of feature.bootChecks) check({ features: mounted });
}

type AdapterRegistration = (
  r: Parameters<Parameters<typeof defineFeature>[1]>[0],
  kind: string,
) => void;

const REGISTRATIONS: Readonly<Record<string, AdapterRegistration>> = {
  llmProvider: (r, kind) =>
    r.applyExtension({
      name: "llmProvider",
      entity: kind,
      ...singleModelPlugin(createMockProvider()),
    }),
  transcribeProvider: (r, kind) =>
    r.applyExtension({
      name: "transcribeProvider",
      entity: kind,
      ...singleModelTranscribePlugin(createMockTranscribeProvider()),
    }),
  speechProvider: (r, kind) =>
    r.applyExtension({
      name: "speechProvider",
      entity: kind,
      ...singleModelSpeechPlugin(createMockSpeechProvider()),
    }),
};

function adapterFeature(extension: keyof typeof REGISTRATIONS, kind: string): FeatureDefinition {
  return defineFeature(`test-adapter-${extension}-${kind}`, (r) => {
    r.requires({ features: ["ai-foundation"] });
    REGISTRATIONS[extension]?.(r, kind);
  });
}

describe("ai-foundation platform budget boot check", () => {
  test.each([
    ["resolvePlatformTokenBudget"],
    ["resolveSpeechBudget"],
    ["resolveTranscriptionBudget"],
  ] as const)("throws when %s is wired but cap-counter is not mounted", (option) => {
    const feature = createAiFoundationFeature({ [option]: resolver });
    expect(() => runBootChecks(feature, [feature])).toThrow(/capCounterFeature/);
  });

  test("passes when cap-counter is mounted", () => {
    const feature = createAiFoundationFeature({ resolvePlatformTokenBudget: resolver });
    expect(() => runBootChecks(feature, [feature, createCapCounterFeature()])).not.toThrow();
  });

  test("passes without a resolver and without an adapter", () => {
    const feature = createAiFoundationFeature();
    expect(() => runBootChecks(feature, [feature])).not.toThrow();
  });

  test.each([
    ["llmProvider", "anthropic"],
    ["llmProvider", "openai"],
    ["llmProvider", "openai-compatible"],
    ["transcribeProvider", "openai-compatible"],
    ["speechProvider", "openai-compatible"],
  ] as const)("throws for a %s adapter of kind %s without cap-counter", (extension, kind) => {
    const feature = createAiFoundationFeature();
    const adapter = adapterFeature(extension, kind);
    expect(() => runBootChecks(feature, [feature, adapter])).toThrow(/platform key/);
  });

  test("passes for a credentialed adapter when cap-counter is mounted", () => {
    const feature = createAiFoundationFeature();
    const adapter = adapterFeature("llmProvider", "anthropic");
    expect(() =>
      runBootChecks(feature, [feature, adapter, createCapCounterFeature()]),
    ).not.toThrow();
  });

  test("passes for the credentialless mock adapter without cap-counter", () => {
    const feature = createAiFoundationFeature();
    const adapter = adapterFeature("llmProvider", "mock");
    expect(() => runBootChecks(feature, [feature, adapter])).not.toThrow();
  });
});
