// The system-wide default of the standard models: a SystemAdmin writes it on system scope, it
// beats the app env, a tenant's own choice beats it, and a tenant on a platform connection cannot
// override model or effort. Real HTTP; the fake adapter reports the model and key source it was built with.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { ConfigHandlers } from "@cosmicdrift/kumiko-bundled-features/config";
import { createTestUser, TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { AiFoundationReasons } from "../reasons.ts";
import {
  adminOf,
  CONNECTION_OPTIONS,
  CREATE,
  PROBE,
  platformKeyQn,
  setSystem,
  setupWiringStack,
  TEXT_CONNECTION_QN,
  TEXT_MODEL_QN,
  userOf,
} from "./wiring-test-stack.ts";

const ENV_MODEL = "env-model";
const SYSTEM_MODEL = "system-model";
const TENANT_MODEL = "tenant-model";

let stack: TestStack;

const builtFor = async (tenantN: number) =>
  (await stack.http.writeOk<{ built: string }>(PROBE, {}, userOf(tenantN))).built;
const reasonOf = (details: unknown) => z.looseObject({ reason: z.string() }).parse(details).reason;

beforeAll(async () => {
  stack = await setupWiringStack({
    env: { AI_TEXT_CONNECTION: "platform:anthropic", AI_TEXT_MODEL: ENV_MODEL },
  });
  await setSystem(stack, platformKeyQn("anthropic"), "sk-platform");
});

afterAll(async () => {
  await stack.cleanup();
});

describe("platform standard models", () => {
  test("without a system row the env decides", async () => {
    expect(await builtFor(1)).toStartWith(`${ENV_MODEL}|system|`);
  });

  test("a system row beats the env", async () => {
    await setSystem(stack, TEXT_MODEL_QN, SYSTEM_MODEL);
    expect(await builtFor(1)).toStartWith(`${SYSTEM_MODEL}|system|`);
  });

  test("a tenant on the platform gets the system model and cannot set its own", async () => {
    expect(await builtFor(2)).toStartWith(`${SYSTEM_MODEL}|system|`);
    const err = await stack.http.writeErr(
      ConfigHandlers.set,
      { key: TEXT_MODEL_QN, value: TENANT_MODEL },
      adminOf(2),
    );
    expect(err.httpStatus).toBe(422);
    expect(reasonOf(err.details)).toBe(AiFoundationReasons.standardModelLockedOnPlatform);
  });

  test("a tenant's own connection and model beat the system row", async () => {
    const own = await stack.http.writeOk<{ id: string }>(
      CREATE,
      { name: "Own", kind: "anthropic", apiKey: "sk-own" },
      adminOf(3),
    );
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: TEXT_CONNECTION_QN, value: own.id },
      adminOf(3),
    );
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: TEXT_MODEL_QN, value: TENANT_MODEL },
      adminOf(3),
    );
    expect(await builtFor(3)).toStartWith(`${TENANT_MODEL}|tenant|`);

    const operator = createTestUser({ id: 903, tenantId: testTenantId(3), roles: ["SystemAdmin"] });
    const { rows } = await stack.http.queryOk<{ rows: { value: string }[] }>(
      CONNECTION_OPTIONS,
      { capability: "text", platformOnly: true },
      operator,
    );
    expect(rows.map((row) => row.value)).not.toContain(own.id);
  });

  test("the system row cannot point at a tenant's own connection, a platform one is accepted", async () => {
    const own = await stack.http.writeOk<{ id: string }>(
      CREATE,
      { name: "Own", kind: "anthropic", apiKey: "sk-test-placeholder" },
      adminOf(4),
    );
    const err = await stack.http.writeErr(
      ConfigHandlers.set,
      { key: TEXT_CONNECTION_QN, value: own.id, scope: "system" },
      TestUsers.systemAdmin,
    );
    expect(err.httpStatus).toBe(422);
    expect(reasonOf(err.details)).toBe(AiFoundationReasons.systemDefaultNotPlatformConnection);

    await setSystem(stack, TEXT_CONNECTION_QN, "platform:anthropic");
  });

  test("resetting the system row hands the decision back to the env", async () => {
    await stack.http.writeOk(
      ConfigHandlers.reset,
      { key: TEXT_MODEL_QN, scope: "system" },
      TestUsers.systemAdmin,
    );
    expect(await builtFor(2)).toStartWith(`${ENV_MODEL}|system|`);
  });
});
