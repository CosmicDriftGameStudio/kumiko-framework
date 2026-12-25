// An app with enforceEuZdr and a platform OpenRouter key but no address works without a hand
// step: the slot falls back to the EU address. An explicit non-EU address stays refused, and says why.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { OPENROUTER_BASE_URL, OPENROUTER_EU_BASE_URL } from "../connections/platform.ts";
import {
  AVAILABILITY,
  adminOf,
  listedConnection,
  PROBE,
  platformEndpointQn,
  platformKeyQn,
  setSystem,
  setupWiringStack,
  TEXT_CONNECTION_QN,
  TEXT_MODEL_QN,
  userOf,
} from "./wiring-test-stack.ts";

const OPENROUTER = "platform:openrouter";

type Availability = {
  capabilities: Record<string, { available: boolean; reason?: string }>;
};

let euStack: TestStack;
let plainStack: TestStack;
let envStack: TestStack;

beforeAll(async () => {
  euStack = await setupWiringStack({ foundation: { enforceEuZdr: true } });
  await setSystem(euStack, platformKeyQn("openrouter"), "sk-or-platform");
  await setSystem(euStack, TEXT_CONNECTION_QN, OPENROUTER);
  await setSystem(euStack, TEXT_MODEL_QN, "vendor/model");
  envStack = await setupWiringStack({
    foundation: { enforceEuZdr: true },
    env: { AI_TEXT_CONNECTION: OPENROUTER, AI_TEXT_MODEL: "vendor/model" },
  });
  await setSystem(envStack, platformKeyQn("openrouter"), "sk-or-platform");
  plainStack = await setupWiringStack({});
  await setSystem(plainStack, platformKeyQn("openrouter"), "sk-or-platform");
});

afterAll(async () => {
  await euStack.cleanup();
  await plainStack.cleanup();
  await envStack.cleanup();
});

const textAvailability = async (stack: TestStack, tenantN: number) =>
  (await stack.http.queryOk<Availability>(AVAILABILITY, {}, adminOf(tenantN))).capabilities["text"];

describe("production setup: standard model from env, key in secrets, address empty", () => {
  test("text is available for a tenant admin and the probe builds on the EU address", async () => {
    expect(await textAvailability(envStack, 1)).toEqual({ available: true });
    const built = await envStack.http.writeOk<{ built: string }>(PROBE, {}, userOf(1));
    expect(built.built).toBe(`vendor/model|system|${OPENROUTER_EU_BASE_URL}`);
  });
});

describe("enforceEuZdr with the OpenRouter address left empty", () => {
  test("text is available and the slot runs on the EU address", async () => {
    expect(await textAvailability(euStack, 1)).toEqual({ available: true });
    const built = await euStack.http.writeOk<{ built: string }>(PROBE, {}, userOf(1));
    expect(built.built).toBe(`vendor/model|system|${OPENROUTER_EU_BASE_URL}`);
    const row = await listedConnection(euStack, TestUsers.systemAdmin, OPENROUTER);
    expect(row?.endpoint).toBe(OPENROUTER_EU_BASE_URL);
    expect(row?.errorReason).toBeNull();
  });

  test("a tenant admin does not see the platform address", async () => {
    const row = await listedConnection(euStack, adminOf(2), OPENROUTER);
    expect(row?.endpoint).toBeNull();
    expect(row?.status).not.toBe("error");
  });

  test("an explicit global address is refused with a reason a tenant admin can read", async () => {
    await setSystem(euStack, platformEndpointQn("openrouter"), OPENROUTER_BASE_URL);
    const blocked = await euStack.http.writeErr(PROBE, {}, userOf(1));
    expect(blocked.httpStatus).toBe(422);
    expect((await textAvailability(euStack, 1))?.reason).toBe("euZdrBlocked");
    const row = await listedConnection(euStack, adminOf(1), OPENROUTER);
    expect(row?.status).toBe("error");
    expect(row?.errorReason).toBe("euZdrEndpointNotAllowed");
    expect(row?.errorDisplay).toBe("euZdrEndpointNotAllowedByOperator");
    const operatorRow = await listedConnection(euStack, TestUsers.systemAdmin, OPENROUTER);
    expect(operatorRow?.errorDisplay).toBe("euZdrEndpointNotAllowed");
  });

  test("clearing the address makes the slot work again", async () => {
    await setSystem(euStack, platformEndpointQn("openrouter"), "");
    expect(await textAvailability(euStack, 1)).toEqual({ available: true });
  });

  test("a platform slot without a key reports noKey", async () => {
    await setSystem(euStack, TEXT_CONNECTION_QN, "platform:anthropic");
    expect((await textAvailability(euStack, 1))?.reason).toBe("noKey");
  });
});

describe("without enforceEuZdr", () => {
  test("the OpenRouter slot keeps the global address", async () => {
    const row = await listedConnection(plainStack, TestUsers.systemAdmin, OPENROUTER);
    expect(row?.endpoint).toBe(OPENROUTER_BASE_URL);
  });
});
