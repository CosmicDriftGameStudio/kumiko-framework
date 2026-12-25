// Env-only Anthropic platform key: the system-check probe lists the slot, and an unusable env
// endpoint shows up as an invalid platform connection. Real HTTP, real probe run.

import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import {
  PLATFORM_ANTHROPIC_API_KEY_ENV,
  PLATFORM_ANTHROPIC_ENDPOINT_ENV,
} from "../connections/platform.ts";
import {
  PLATFORM_ANTHROPIC,
  resetAdapter,
  rowsOf,
  runProbes,
  setupProbeStack,
} from "./probe-test-stack.ts";

const systemAdmin = TestUsers.systemAdmin;
const stacks: TestStack[] = [];

afterAll(async () => {
  for (const stack of stacks) await stack.cleanup();
});

beforeEach(resetAdapter);

describe("platform connection probe with an env-only key", () => {
  test("the probe lists the Anthropic slot and passes", async () => {
    const stack = await setupProbeStack({
      appEnv: { [PLATFORM_ANTHROPIC_API_KEY_ENV]: "sk-env-only" },
    });
    stacks.push(stack);

    const { rows } = await runProbes(stack, systemAdmin, false);

    const platformRows = rowsOf(rows, "ai-platform-connections");
    expect(platformRows.map((row) => row.status)).toEqual(["ok"]);
  });

  test("a malformed env endpoint makes the platform connection invalid", async () => {
    const stack = await setupProbeStack({
      appEnv: {
        [PLATFORM_ANTHROPIC_API_KEY_ENV]: "sk-env-only",
        [PLATFORM_ANTHROPIC_ENDPOINT_ENV]: "http://llm.example.com/v1?x=1",
      },
    });
    stacks.push(stack);

    const { rows } = await stack.http.queryOk<{
      rows: { id: string; status: string; errorReason?: string }[];
    }>("ai-foundation:query:list-connections", {}, systemAdmin);

    expect(rows.find((row) => row.id === PLATFORM_ANTHROPIC)).toMatchObject({
      status: "error",
      errorReason: "endpointInvalid",
    });
  });
});
