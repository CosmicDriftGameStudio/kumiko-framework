import { describe, expect, test } from "bun:test";
import { createRegistry, type ListDefaultsOptions } from "@cosmicdrift/kumiko-framework/engine";
import { composeFeatures } from "@cosmicdrift/kumiko-server-runtime/compose-features";
import { createAiFoundationFeature } from "../feature.ts";
import {
  euZdrEndpointsOf,
  FEATURE_NAME,
  isEuZdrEnforced,
  isTenantConfigurationLocked,
} from "../foundation-options.ts";

const LIST_DEFAULTS: ListDefaultsOptions = { table: { columnPicker: true } };
const ENDPOINTS = ["https://eu.example.test"];

function registryFor(listDefaults: ListDefaultsOptions | undefined) {
  const foundation = createAiFoundationFeature({
    enforceEuZdr: true,
    tenantConfigurable: false,
    euZdrEndpoints: ENDPOINTS,
  });
  const features = composeFeatures([foundation], {
    includeBundled: true,
    ...(listDefaults !== undefined && { listDefaults }),
  });
  return { foundation, features, registry: createRegistry(features) };
}

describe("ai-foundation options survive feature copies", () => {
  test("composed as is", () => {
    const { registry } = registryFor(undefined);
    expect(isEuZdrEnforced(registry)).toBe(true);
    expect(isTenantConfigurationLocked(registry)).toBe(true);
    expect(euZdrEndpointsOf(registry)).toEqual(ENDPOINTS);
  });

  test("composed with listDefaults, which hands the registry a copy of the feature", () => {
    const { foundation, features, registry } = registryFor(LIST_DEFAULTS);
    const mounted = features.find((feature) => feature.name === FEATURE_NAME);
    expect(mounted).toBeDefined();
    expect(mounted).not.toBe(foundation);
    expect(isEuZdrEnforced(registry)).toBe(true);
    expect(isTenantConfigurationLocked(registry)).toBe(true);
    expect(euZdrEndpointsOf(registry)).toEqual(ENDPOINTS);
  });

  test("a plain spread copy keeps the options too", () => {
    const { foundation } = registryFor(undefined);
    const registry = createRegistry(composeFeatures([{ ...foundation }], { includeBundled: true }));
    expect(isEuZdrEnforced(registry)).toBe(true);
    expect(isTenantConfigurationLocked(registry)).toBe(true);
  });
});
