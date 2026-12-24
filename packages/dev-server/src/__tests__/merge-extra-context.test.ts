import { describe, expect, test } from "bun:test";
import { mergeExtraContext } from "../setup-test-stack-from-features.ts";

const fakeDeps = {
  registry: { getFeature: () => undefined } as never,
  db: { marker: "fake-db" } as never,
  sseBroker: {} as never,
  redis: {} as never,
};

/** The context the handlers get for this base and these presets. */
function contextOf(...args: Parameters<typeof mergeExtraContext>): Record<string, unknown> {
  const merged = mergeExtraContext(...args);
  if (typeof merged !== "function") throw new Error("expected a context function");
  return merged(fakeDeps);
}

describe("mergeExtraContext", () => {
  test.each([
    ["function", () => ({ foo: "bar" })],
    ["object", { foo: "bar" }],
  ])("without presets a %s stays the same", (_kind, base) => {
    expect(mergeExtraContext(base, [])).toBe(base);
  });

  // buildHandlerContext derives ctx.config from the factory, not from configResolver.
  test.each([
    ["an object", { foo: "bar" }],
    ["a function", () => ({ foo: "bar" })],
  ])("config adds resolver and accessor factory to %s", (_kind, base) => {
    expect(contextOf(base, ["config"])).toMatchObject({
      foo: "bar",
      configResolver: expect.anything(),
      configAccessorFactory: expect.anything(),
    });
  });

  test("config keeps the app's own configResolver and derives the factory from it", () => {
    const configResolver = { get: async () => undefined } as never;
    const context = contextOf({ configResolver }, ["config"]);
    expect(context["configResolver"]).toBe(configResolver);
    expect(context["configAccessorFactory"]).toBeDefined();
  });

  test("config replaces the app's configAccessorFactory", () => {
    const configAccessorFactory = () => async () => "app";
    const context = contextOf({ configAccessorFactory }, ["config"]);
    expect(context["configAccessorFactory"]).not.toBe(configAccessorFactory);
  });

  test("config rejects a configResolver that is not a resolver instance", () => {
    expect(() => contextOf({ configResolver: () => ({}) }, ["config"])).toThrow(
      /configResolver must be a ConfigResolver/,
    );
  });

  test("template-resolver adds templateResolver, built from deps.db", () => {
    expect(contextOf(undefined, ["template-resolver"])["templateResolver"]).toBeDefined();
  });

  test("both presets add both fields", () => {
    const context = contextOf(undefined, ["config", "template-resolver"]);
    expect(context["configResolver"]).toBeDefined();
    expect(context["templateResolver"]).toBeDefined();
  });
});
