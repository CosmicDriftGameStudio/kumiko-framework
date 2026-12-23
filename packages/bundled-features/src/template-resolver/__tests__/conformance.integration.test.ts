import { describe, expect, test } from "bun:test";
import { TemplateNotFoundError } from "../api.ts";
import {
  assertConsumerHandlesMissingResourceKeys,
  assertConsumerHandlesNotFound,
  runTemplateConsumerConformance,
  type TemplateConsumer,
} from "../testing.ts";
import { templateSuite } from "./template-stage.ts";

const { stack, resolverApi } = templateSuite({ openSlugs: "none" });
const world = {
  getDb: () => stack.db,
  tenantId: "11111111-1111-4111-8111-111111111111",
};
const resolve: TemplateConsumer["resolve"] = (args) => resolverApi().resolveTemplate(args);

describe("a consumer of the plain API", () => {
  const resolveResources: TemplateConsumer["resolveResources"] = async ({ linkedResources }) =>
    Object.fromEntries(Object.keys(linkedResources).map((key) => [key, `placeholder:${key}`]));
  runTemplateConsumerConformance(test, { resolve, resolveResources }, world);

  test("passes TemplateNotFoundError on", async () => {
    const slug = "conformance-not-found-slug";
    await expect(
      resolve({ tenantId: world.tenantId, slug, kind: "mail", locale: "de" }),
    ).rejects.toBeInstanceOf(TemplateNotFoundError);
  });
});

describe("the harness reports a consumer", () => {
  const failing = (message: string) => async () => {
    throw new Error(message);
  };

  test("that fails with another error than TemplateNotFoundError", async () => {
    const consumer = { resolve: failing("generic failure instead of TemplateNotFoundError") };
    await expect(assertConsumerHandlesNotFound(consumer, world)).rejects.toThrow(
      "expected TemplateNotFoundError, received Error",
    );
  });

  // An error that is no TypeError once fell through the catch, so the assertion checked nothing.
  test("that throws a non-TypeError on missing resource keys", async () => {
    const resolveResources = failing("blew up on a missing key instead of degrading");
    await expect(
      assertConsumerHandlesMissingResourceKeys({ resolve, resolveResources }, world),
    ).rejects.toThrow("threw unexpectedly");
  });
});
