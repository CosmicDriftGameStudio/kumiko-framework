import { describe, expect, test } from "bun:test";
import { defineFeature, type FeatureDefinition } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import * as z from "zod";
import type { TestStack } from "../../stack/test-stack.ts";
import { expectRoleRestrictedHandlersDenyForeignRole } from "../access-assertions.ts";
import { setupTestStackForSuite } from "../test-stack-for-suite.ts";

const HANDLER_ROLE = "contract-role";
const access = { roles: [HANDLER_ROLE] };
const schema = z.object({});
const write = { schema, access, handler: async () => ({ isSuccess: true as const, data: {} }) };
const query = { schema, handler: async () => [] };

const contractFeature = defineFeature("contract", (r) => {
  r.writeHandler({ ...write, name: "restricted-write" });
  r.writeHandler({ ...write, name: "internal-step", dispatchOnly: true });
  r.queryHandler({ ...query, name: "restricted-query", access });
  r.queryHandler({
    ...query,
    name: "open-query",
    access: { openToAll: { reason: "fixture: must be skipped by the contract helper" } },
  });
});
const RESTRICTED_WRITE = "contract:write:restricted-write";
const DISPATCH_ONLY_WRITE = "contract:write:internal-step";

const gatedFeature = defineFeature("gated", (r) => {
  r.toggleable({ default: false });
  r.writeHandler({ ...write, name: "restricted-write" });
  r.queryHandler({ ...query, name: "restricted-query", access });
});

const stack = setupTestStackForSuite(() => ({ features: [contractFeature] }));

describe("expectRoleRestrictedHandlersDenyForeignRole", () => {
  test("default probe is denied everywhere and openToAll handlers are not counted", async () => {
    const options = { minimumHandlerCount: 3 };
    expect(await expectRoleRestrictedHandlersDenyForeignRole(stack, options)).toEqual({
      checkedWriteHandlers: 2,
      checkedQueryHandlers: 1,
      featureDisabledHandlers: [],
    });
  });

  test.each([
    {
      handler: "a dispatchOnly handler that answers over HTTP",
      type: DISPATCH_ONLY_WRITE,
      answeredBy: RESTRICTED_WRITE,
      failure: /internal-step: HTTP 403 access_denied/,
    },
    {
      handler: "a regular handler that answers 404 not_found",
      type: RESTRICTED_WRITE,
      answeredBy: DISPATCH_ONLY_WRITE,
      failure: /restricted-write: HTTP 404 not_found/,
    },
  ])("throws for $handler", async ({ type, answeredBy, failure }) => {
    const rewired: Pick<TestStack, "registry" | "http"> = {
      registry: stack.registry,
      http: {
        ...stack.http,
        write: (called, ...rest) =>
          stack.http.write(called === type ? answeredBy : called, ...rest),
      },
    };
    await expect(expectRoleRestrictedHandlersDenyForeignRole(rewired)).rejects.toThrow(failure);
  });

  test("throws naming every handler when the probe holds the handler role", async () => {
    const probeUser = createTestUser({ roles: [HANDLER_ROLE] });
    await expect(expectRoleRestrictedHandlersDenyForeignRole(stack, { probeUser })).rejects.toThrow(
      /restricted-write.*restricted-query/s,
    );
  });

  test("throws when fewer handlers were checked than the minimum", async () => {
    const options = { minimumHandlerCount: 4 };
    await expect(expectRoleRestrictedHandlersDenyForeignRole(stack, options)).rejects.toThrow(
      /at least 4/,
    );
  });
});

describe("expectRoleRestrictedHandlersDenyForeignRole with a toggleable feature", () => {
  const stackWith = (features: readonly FeatureDefinition[], enabled: readonly string[]) =>
    setupTestStackForSuite(() => ({ features, effectiveFeatures: () => new Set(enabled) }));
  const gatedOff = stackWith([contractFeature, gatedFeature], ["contract"]);
  const everythingOff = stackWith([gatedFeature], []);
  const everythingOn = stackWith([contractFeature, gatedFeature], ["contract", "gated"]);

  test("feature_disabled counts as denied and the handlers are listed as not role-checked", async () => {
    const result = await expectRoleRestrictedHandlersDenyForeignRole(gatedOff);
    expect({ ...result, featureDisabledHandlers: result.featureDisabledHandlers.sort() }).toEqual({
      checkedWriteHandlers: 2,
      checkedQueryHandlers: 1,
      featureDisabledHandlers: ["gated:query:restricted-query", "gated:write:restricted-write"],
    });
  });

  test("a run where every handler is switched off fails the minimum instead of passing", async () => {
    await expect(expectRoleRestrictedHandlersDenyForeignRole(everythingOff)).rejects.toThrow(
      /at least 1 role-restricted handlers, checked 0/,
    );
  });

  test("with the feature on for the tenant the role check runs and nothing is listed", async () => {
    expect(await expectRoleRestrictedHandlersDenyForeignRole(everythingOn)).toEqual({
      checkedWriteHandlers: 3,
      checkedQueryHandlers: 2,
      featureDisabledHandlers: [],
    });
  });
});
