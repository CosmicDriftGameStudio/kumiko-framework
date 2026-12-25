// A platform endpoint is checked on save through the generic config:write:set, with the same
// 422 reasons as a tenant connection. Real HTTP; IP literals keep DNS out of the picture.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { createCapCounterFeature } from "@cosmicdrift/kumiko-bundled-features/cap-counter";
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
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { createAiFoundationFeature } from "../feature.ts";
import { AiFoundationReasons } from "../reasons.ts";
import { withLoopbackOptIn } from "../testing.ts";
import { meteredProviderFeature, probeFeature } from "./metering-test-fixtures.ts";

const ENDPOINT_KEYS = [
  "ai-foundation:config:platform-anthropic-endpoint",
  "ai-foundation:config:platform-openai-compat-endpoint",
  "ai-foundation:config:platform-openrouter-endpoint",
];

let stack: TestStack;
const systemAdmin = TestUsers.systemAdmin;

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
      createCapCounterFeature(),
      createAiFoundationFeature(),
      meteredProviderFeature,
      probeFeature,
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

let restoreLoopbackOptIn: () => void;

beforeEach(() => {
  restoreLoopbackOptIn = withLoopbackOptIn(undefined);
});

afterEach(() => restoreLoopbackOptIn());

const reasonOf = (details: unknown) => z.looseObject({ reason: z.string() }).parse(details).reason;

async function storedValue(key: string): Promise<unknown> {
  const values = await stack.http.queryOk<Record<string, { value: unknown }>>(
    "config:query:values",
    {},
    systemAdmin,
  );
  return values[key]?.value;
}

const setEndpoint = (key: string, value: string) =>
  stack.http.writeErr(ConfigHandlers.set, { key, value }, systemAdmin);

describe("platform endpoint is checked on save", () => {
  test.each(ENDPOINT_KEYS)("%s refuses non-public addresses and stores nothing", async (key) => {
    for (const endpoint of [
      "http://127.0.0.1:11434/v1",
      "http://[::1]:11434/v1",
      "http://169.254.169.254/v1",
      "http://10.0.0.5/v1",
      "http://[::ffff:127.0.0.1]/v1",
      "http://2130706433/v1",
      "http://0177.0.0.1/v1",
      "http://[fd00::1]/v1",
      "http://0x7f.0.0.1/v1",
    ]) {
      const err = await setEndpoint(key, endpoint);
      expect(err.httpStatus).toBe(422);
      expect(reasonOf(err.details)).toBe(AiFoundationReasons.endpointNotPublic);
      expect(JSON.stringify(err.details)).not.toContain(endpoint);
      expect(await storedValue(key)).toBe("");
    }
  });

  test("a query string is refused as an invalid endpoint", async () => {
    const key = ENDPOINT_KEYS[0] as string;
    const err = await setEndpoint(key, "http://llm.example.com/v1?x=1");
    expect(err.httpStatus).toBe(422);
    expect(reasonOf(err.details)).toBe(AiFoundationReasons.endpointInvalid);
    expect(await storedValue(key)).toBe("");
  });

  test("a public address is stored", async () => {
    const key = ENDPOINT_KEYS[1] as string;
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key, value: "https://93.184.216.34/v1" },
      systemAdmin,
    );
    expect(await storedValue(key)).toBe("https://93.184.216.34/v1");
  });

  test("the loopback opt-in lets a loopback address through", async () => {
    withLoopbackOptIn("true");
    const key = ENDPOINT_KEYS[2] as string;
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key, value: "http://127.0.0.1:11434/v1" },
      systemAdmin,
    );
    expect(await storedValue(key)).toBe("http://127.0.0.1:11434/v1");
  });
});
