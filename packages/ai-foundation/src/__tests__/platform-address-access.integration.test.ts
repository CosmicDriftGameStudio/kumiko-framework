// A platform slot with a key but an unusable address is visible to a SystemAdmin as an error row
// and hidden from tenants; platformOnly on the option queries is a SystemAdmin tool and does not
// let a tenant admin around the platform model allow-list. Real HTTP.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import {
  adminOf,
  CONNECTION_OPTIONS,
  LISTED_MODEL,
  listedConnection,
  platformKeyQn,
  REFRESH,
  setSystem,
  setupWiringStack,
} from "./wiring-test-stack.ts";

const MODEL_OPTIONS = "ai-foundation:query:model-options";
const OPENROUTER = "platform:openrouter";
const ANTHROPIC = "platform:anthropic";
const INVALID_ADDRESS = "not-a-url";

type Option = { value: string };

describe("platform slot with an unusable address", () => {
  let stack: TestStack;

  beforeAll(async () => {
    stack = await setupWiringStack({
      bootOverrides: { "ai-foundation:config:platform-openrouter-endpoint": INVALID_ADDRESS },
    });
    await setSystem(stack, platformKeyQn("openrouter"), "sk-or-platform");
  });

  afterAll(async () => {
    await stack.cleanup();
  });

  test("a SystemAdmin sees an error row with the configured value", async () => {
    const row = await listedConnection(stack, TestUsers.systemAdmin, OPENROUTER);
    expect(row?.status).toBe("error");
    expect(row?.errorReason).toBe("endpointInvalid");
    expect(row?.errorDisplay).toBe("endpointInvalid");
    expect(row?.endpoint).toBe(INVALID_ADDRESS);
    expect(row?.canRefresh).toBe(false);
    expect(row?.canManagePlatform).toBe(true);
  });

  test("the stored value keeps a label that names the problem", async () => {
    const { rows } = await stack.http.queryOk<{ rows: { value: string; label: string }[] }>(
      CONNECTION_OPTIONS,
      { capability: "text", selected: OPENROUTER, platformOnly: true },
      TestUsers.systemAdmin,
    );
    expect(rows).toEqual([
      expect.objectContaining({
        value: OPENROUTER,
        label: "Platform: OpenRouter (address invalid)",
      }),
    ]);
  });

  test("a tenant admin does not see the slot", async () => {
    expect(await listedConnection(stack, adminOf(1), OPENROUTER)).toBeUndefined();
  });
});

describe("platformOnly on the option queries", () => {
  let stack: TestStack;
  const optionsOf = async (user: Parameters<typeof adminOf>[0] | typeof TestUsers.systemAdmin) =>
    (
      await stack.http.queryOk<{ rows: Option[] }>(
        MODEL_OPTIONS,
        { capability: "text", connectionId: ANTHROPIC, platformOnly: true },
        typeof user === "number" ? adminOf(user) : user,
      )
    ).rows.map((row) => row.value);

  beforeAll(async () => {
    stack = await setupWiringStack({
      foundation: { resolvePlatformModels: () => ["other-model"] },
    });
    await setSystem(stack, platformKeyQn("anthropic"), "sk-platform");
    await stack.http.writeOk(REFRESH, { connectionId: ANTHROPIC }, TestUsers.systemAdmin);
  });

  afterAll(async () => {
    await stack.cleanup();
  });

  test("a SystemAdmin gets the unnarrowed model list", async () => {
    expect(await optionsOf(TestUsers.systemAdmin)).toContain(LISTED_MODEL);
  });

  test("a tenant admin stays narrowed by the allow-list", async () => {
    expect(await optionsOf(1)).not.toContain(LISTED_MODEL);
  });
});
