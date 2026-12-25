// Model and effort of a standard model are the operator's while the connection is a platform one.
// Real stack, real HTTP: the lock is a validator of the config:write:set handler.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import {
  ConfigHandlers,
  createConfigAccessorFactory,
  createConfigFeature,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createSecretsContext,
  createSecretsFeature,
} from "@cosmicdrift/kumiko-bundled-features/secrets";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { createTestUser, TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { createAiFoundationFeature } from "../feature.ts";
import { AiFoundationReasons } from "../reasons.ts";
import { aiProviderMockFeature } from "../testing.ts";
import { PLATFORM_CONNECTION_IDS } from "../web.ts";

const TEXT_CONNECTION = "ai-foundation:config:text-connection";
const TEXT_MODEL = "ai-foundation:config:text-model";
const IMAGE_CONNECTION = "ai-foundation:config:image-connection";
const IMAGE_MODEL = "ai-foundation:config:image-model";
const DEFAULT_EFFORT = "ai-foundation:config:default-effort";
const CREATE = "ai-foundation:write:ai-connection:create";

let stack: TestStack;

const adminOf = (n: number) =>
  createTestUser({ id: n + 1000, tenantId: testTenantId(n), roles: ["TenantAdmin"] });

const reasonOf = (details: unknown) => z.looseObject({ reason: z.string() }).parse(details).reason;

async function expectLocked(key: string, value: string, tenantN: number) {
  const err = await stack.http.writeErr(ConfigHandlers.set, { key, value }, adminOf(tenantN));
  expect(err.httpStatus).toBe(422);
  expect(reasonOf(err.details)).toBe(AiFoundationReasons.standardModelLockedOnPlatform);
}

async function createOwnConnection(tenantN: number): Promise<string> {
  const created = await stack.http.writeOk<{ id: string }>(
    CREATE,
    { name: "Own", kind: "anthropic", apiKey: "sk-own-connection" },
    adminOf(tenantN),
  );
  return created.id;
}

beforeAll(async () => {
  const masterKeyProvider = createEnvMasterKeyProvider({
    env: {
      KUMIKO_SECRETS_MASTER_KEY_V1: randomBytes(32).toString("base64"),
      KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
    },
  });
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createSecretsFeature(),
      createAiFoundationFeature(),
      aiProviderMockFeature,
    ],
    extraContext: ({ db, registry }) => {
      const resolver = createConfigResolver();
      return {
        configResolver: resolver,
        configAccessorFactory: createConfigAccessorFactory(registry, resolver),
        secrets: createSecretsContext({ db, registry, masterKeyProvider }),
      };
    },
  });
});

afterAll(async () => {
  await stack.cleanup();
});

describe("standard model lock on a platform connection", () => {
  test("model and effort are refused while the tenant row points at a platform connection", async () => {
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: TEXT_CONNECTION, value: PLATFORM_CONNECTION_IDS.openrouter },
      adminOf(1),
    );

    await expectLocked(TEXT_MODEL, "vendor/model", 1);
    await expectLocked(DEFAULT_EFFORT, "low", 1);
  });

  test("without a connection row the app default applies and the lock holds", async () => {
    await expectLocked(TEXT_MODEL, "vendor/model", 2);
    await expectLocked(DEFAULT_EFFORT, "low", 2);
  });

  test("an operator value that points at a keyless adapter frees model and effort without a tenant row", async () => {
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: IMAGE_CONNECTION, value: "mock", scope: "system" },
      TestUsers.systemAdmin,
    );
    try {
      await stack.http.writeOk(
        ConfigHandlers.set,
        { key: IMAGE_MODEL, value: "vendor/image" },
        adminOf(8),
      );
    } finally {
      await stack.http.writeOk(
        ConfigHandlers.reset,
        { key: IMAGE_CONNECTION, scope: "system" },
        TestUsers.systemAdmin,
      );
    }
  });

  test("an own connection frees model and effort", async () => {
    const admin = adminOf(3);
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: TEXT_CONNECTION, value: await createOwnConnection(3) },
      admin,
    );

    await stack.http.writeOk(ConfigHandlers.set, { key: TEXT_MODEL, value: "vendor/model" }, admin);
    await stack.http.writeOk(ConfigHandlers.set, { key: DEFAULT_EFFORT, value: "low" }, admin);
  });

  test("one batch that switches to an own connection first may set model and effort", async () => {
    const admin = adminOf(4);
    const connectionId = await createOwnConnection(4);

    const response = await stack.http.batch(
      [
        { type: ConfigHandlers.set, payload: { key: TEXT_CONNECTION, value: connectionId } },
        { type: ConfigHandlers.set, payload: { key: TEXT_MODEL, value: "vendor/model" } },
        { type: ConfigHandlers.set, payload: { key: DEFAULT_EFFORT, value: "low" } },
      ],
      admin,
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ isSuccess: true });
  });

  test("a SystemAdmin writes model and effort on system scope", async () => {
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: TEXT_MODEL, value: "vendor/platform-model", scope: "system" },
      TestUsers.systemAdmin,
    );
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: DEFAULT_EFFORT, value: "medium", scope: "system" },
      TestUsers.systemAdmin,
    );
  });

  test("the image model follows the image connection", async () => {
    const admin = adminOf(5);
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: IMAGE_CONNECTION, value: PLATFORM_CONNECTION_IDS.anthropic },
      admin,
    );
    await expectLocked(IMAGE_MODEL, "vendor/image", 5);

    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: IMAGE_CONNECTION, value: await createOwnConnection(5) },
      admin,
    );
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: IMAGE_MODEL, value: "vendor/image" },
      admin,
    );
  });

  test("switching the connection between platform and own is never blocked", async () => {
    const admin = adminOf(6);
    const own = await createOwnConnection(6);

    for (const value of [
      PLATFORM_CONNECTION_IDS.openrouter,
      own,
      PLATFORM_CONNECTION_IDS.anthropic,
    ]) {
      await stack.http.writeOk(ConfigHandlers.set, { key: TEXT_CONNECTION, value }, admin);
    }
  });

  test("resetting the model on a platform connection is allowed", async () => {
    const admin = adminOf(7);
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: TEXT_CONNECTION, value: await createOwnConnection(7) },
      admin,
    );
    await stack.http.writeOk(ConfigHandlers.set, { key: TEXT_MODEL, value: "vendor/model" }, admin);
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: TEXT_CONNECTION, value: PLATFORM_CONNECTION_IDS.openrouter },
      admin,
    );

    await stack.http.writeOk(ConfigHandlers.reset, { key: TEXT_MODEL }, admin);
  });
});
