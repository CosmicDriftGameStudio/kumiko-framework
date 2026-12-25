import { describe, expect, test } from "bun:test";
import { createRegistry, defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { collectProbes } from "../collect-probes.ts";

const probed = defineFeature("probe-fixture", (r) => {
  for (const name of ["shown", "hidden"]) {
    r.probe({
      name,
      area: "probe-fixture.area",
      label: "probe-fixture.label",
      scope: "tenant",
      cost: "free",
      run: async () => ({ status: "ok", message: { key: "probe-fixture.label" } }),
    });
  }
});

describe("hiddenProbes", () => {
  const registry = createRegistry([probed]);
  const all = collectProbes(registry, { includeSystemProbes: true, enabledFeatures: undefined });
  const hidden = all.filter((probe) => probe.qualifiedName.endsWith("hidden"));

  function namesFor(includeSystemProbes: boolean): readonly string[] {
    return collectProbes(registry, {
      includeSystemProbes,
      enabledFeatures: undefined,
      hiddenProbes: hidden.map((probe) => probe.qualifiedName),
    }).map((probe) => probe.qualifiedName);
  }

  test("leaves a hidden probe out of a tenant run", () => {
    expect(namesFor(false)).toEqual(
      all.filter((probe) => !hidden.includes(probe)).map((probe) => probe.qualifiedName),
    );
  });

  test("still checks it on a system run", () => {
    expect(namesFor(true)).toHaveLength(all.length);
  });
});
