// Extractor coverage against the `defineFeature` calls that ship in bundled-features. Their factory
// helpers and identifier-typed handler args are unreadable statically and must surface as a clean
// ParseError, never a crash; AI- and Designer-authored features stay inline by construction.

import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import { parseFeatureFile } from "../parse.ts";
import type { FeaturePattern } from "../patterns.ts";

const REPO_ROOT = resolve(__dirname, "../../../..");

type RealFeature = {
  readonly path: string;
  readonly expectedFeatureName: string;
  // Kinds the visitor recognises as proper patterns; the rest land as ParseError
  // because of factory/identifier usage.
  readonly recognisedKinds: readonly FeaturePattern["kind"][];
  // Method names that ParseError due to factory/identifier author style.
  readonly errorMethodNames: readonly string[];
};

const bundled = (name: string) => `packages/bundled-features/src/${name}/feature.ts`;

const FEATURES: readonly RealFeature[] = [
  {
    path: bundled("tenant"),
    expectedFeatureName: "tenant",
    // entity + config reference local consts/factory calls, which readDataLiteralNode
    // resolves to a raw-ref sentinel instead of bailing to undefined.
    recognisedKinds: [
      ...(["requires", "systemScope", "entity", "config"] as const),
      ...(["writeHandler", "queryHandler"] as const),
    ],
    errorMethodNames: [],
  },
  {
    path: bundled("audit"),
    expectedFeatureName: "audit",
    recognisedKinds: ["queryHandler"],
    errorMethodNames: [],
  },
  {
    path: bundled("sessions"),
    expectedFeatureName: "sessions",
    recognisedKinds: [
      ...(["useExtension", "defineEvent", "writeHandler", "queryHandler"] as const),
      ...(["job", "screen", "nav"] as const),
    ],
    errorMethodNames: ["storeTable"],
  },
  {
    path: bundled("auth-email-password"),
    expectedFeatureName: "auth-email-password",
    recognisedKinds: ["requires", "writeHandler"],
    errorMethodNames: [],
  },
];

const parse = (feature: RealFeature) => parseFeatureFile(resolve(REPO_ROOT, feature.path));

describe("parseFeatureFile against real Kumiko features", () => {
  for (const feature of FEATURES) {
    test(`${feature.path}: featureName + recognised kinds + clean ParseErrors`, () => {
      const result = parse(feature);
      expect(result.featureName).toBe(feature.expectedFeatureName);
      expect(result.patterns.map((p) => p.kind)).toEqual(
        expect.arrayContaining([...feature.recognisedKinds]),
      );
      expect(result.errors.map((e) => e.methodName)).toEqual(
        expect.arrayContaining([...feature.errorMethodNames]),
      );
    });
  }

  test("aggregate: no UnknownPattern across real features (every r.* call is dispatched)", () => {
    // A failure means a new r.* API was added without an extractor + dispatcher case:
    // legal, but the Designer/AI cannot edit that call.
    const allUnknowns = FEATURES.flatMap((feature) =>
      parse(feature)
        .patterns.filter((p) => p.kind === "unknown")
        .map((p) => ({ feature: feature.path, methodName: p.methodName })),
    );
    expect(allUnknowns).toEqual([]);
  });

  test("aggregate: every ParseError carries methodName + reason + source location", () => {
    for (const feature of FEATURES) {
      for (const error of parse(feature).errors) {
        expect(error.methodName).toMatch(/^[a-zA-Z]+$/);
        expect(error.reason.length).toBeGreaterThan(10);
        expect(error.source.file as string).toContain(feature.path.split("/").pop()!);
        expect(error.source.start.line).toBeGreaterThan(0);
        expect(error.source.raw).toContain("r.");
      }
    }
  });
});
