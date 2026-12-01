// A spent provider budget while the poll prepares a missed letter stops that group: the next letter
// of the group does not load and merge its documents just to fail at the price lookup again.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { letterSimulator } from "../../letter-provider-inmemory/simulator.ts";
import { LETTER_PREPARE_STALE_MS, LetterJobs } from "../constants.ts";
import { LetterProviderBudgetExhaustedError } from "../provider-resolver.ts";
import { CLERK, createLetterHarness } from "./letter-harness.ts";

// A limit of 8 gives the stale-prepare group a budget of two letters, enough to reach both.
const harness = createLetterHarness({ handoverHoldMs: 0, pollLimitPerRun: 8 });
const { letterInput, letterRow, send } = harness;
let stack: TestStack;

beforeAll(async () => {
  stack = await harness.setup();
});

afterAll(async () => {
  await harness.cleanup();
});

beforeEach(async () => {
  await harness.reset();
});

describe("poll prepare with a spent provider budget", () => {
  test("two unprepared letters: prepare is tried once and the second letter is left for the next run", async () => {
    const first = (await send(await letterInput(), CLERK)).letterId;
    const second = (await send(await letterInput(), CLERK)).letterId;
    if (stack.clock === undefined) throw new Error("the stack has no clock");
    stack.clock.set(Temporal.Now.instant().add({ milliseconds: LETTER_PREPARE_STALE_MS + 60_000 }));

    const { provider } = letterSimulator;
    const quote = provider.quote.bind(provider);
    let quoteCalls = 0;
    provider.quote = async () => {
      quoteCalls += 1;
      throw new LetterProviderBudgetExhaustedError(1_000);
    };
    try {
      await harness.runJobWithoutEventDelivery(LetterJobs.poll);
    } finally {
      provider.quote = quote;
    }

    expect(quoteCalls).toBe(1);
    for (const letterId of [first, second]) {
      const row = await letterRow(letterId);
      expect(row?.["mergedFileRefId"] ?? null).toBeNull();
      expect(row?.["preparationIssue"] ?? null).toBeNull();
    }
  });
});
