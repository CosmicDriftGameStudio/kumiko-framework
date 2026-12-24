// The provider a letter goes to follows from the environment. In production without the live switch
// there is none, and after a switch to another provider a letter still belongs to the old one.

import { beforeEach, describe, expect, test } from "bun:test";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { withEnv } from "@cosmicdrift/kumiko-testing/helpers";
import {
  createLetterSimulator,
  INMEMORY_CAPABILITIES,
  letterSimulator,
} from "../../letter-provider-inmemory/index.ts";
import {
  LETTER_PROVIDER_EXTENSION,
  LetterHandlers,
  LetterI18n,
  LetterJobs,
  LetterQueries,
} from "../constants.ts";
import { LETTER_PROVIDER_NOT_CONFIGURED } from "../provider-resolver.ts";
import {
  ACCEPTED,
  APPROVER,
  CLERK,
  letterStage,
  SEND,
  UNKNOWN,
  WAITING,
} from "./letter-harness.ts";

const OPTIONS = { handoverHoldMs: 300, limitCents: 100_000 };
const inProduction = <T>(run: () => Promise<T>) => withEnv({ NODE_ENV: "production" }, run);

describe("in production without the live switch", () => {
  const { handOver, letter, letterInput, logsOfCompletedRuns, outcome, poll, refusal, setLive } =
    letterStage(OPTIONS);
  const NOT_CONFIGURED = `422 ${LETTER_PROVIDER_NOT_CONFIGURED.i18nKey}`;

  test.each<[string, () => Promise<string>, typeof CLERK, object]>([
    [LetterQueries.preview, letter, APPROVER, WAITING],
    [LetterHandlers.approve, letter, APPROVER, WAITING],
    [LetterHandlers.cancel, handOver, CLERK, ACCEPTED],
  ])("%s answers 422 with a readable code and keeps the letter", async (type, make, user, kept) => {
    const letterId = await make();
    expect(await outcome(letterId)).toEqual<object>(kept);
    expect(await inProduction(() => refusal(type, { letterId }, user))).toBe(NOT_CONFIGURED);
    expect(await outcome(letterId)).toEqual<object>(kept);
  });

  test("the poll job skips instead of failing, while sending still refuses", async () => {
    const input = await letterInput();
    await inProduction(async () => {
      await poll();
      expect(await refusal(SEND, input, CLERK)).toBe(NOT_CONFIGURED);
    });
    expect(logsOfCompletedRuns(LetterJobs.poll)).toEqual([
      expect.objectContaining({
        level: "info",
        message: expect.stringContaining("skipping poll"),
      }),
    ]);
  });

  test.each([
    ["at the provider", { kind: "accept" }, ACCEPTED],
    ["whose handover outcome is unknown", { kind: "timeout-lost" }, UNKNOWN],
  ] as const)("the poll job warns that a letter %s is not tracked", async (_what, submit, kept) => {
    letterSimulator.setScenario({ submit });
    const letterId = await handOver();
    expect(await outcome(letterId)).toEqual(kept);

    await inProduction(poll);

    const logs = logsOfCompletedRuns(LetterJobs.poll);
    expect(logs.map((entry) => entry.level)).toEqual(["warn"]);
    expect(logs[0]?.message).toContain("letters in flight are not tracked");
    expect(logs[0]?.message).toMatch(/lettersInFlight\W+[1-9]/);
    expect(await outcome(letterId)).toEqual(kept);
  });

  test("the poll job still fails with the switch on and no real provider registered", async () => {
    await setLive(true);
    await expect(inProduction(poll)).rejects.toThrow(/no real provider is registered/);
  });
});

describe("a letter approved under one provider while another is selected", () => {
  const otherSimulator = createLetterSimulator();
  const otherProviderFeature = defineFeature("letter-provider-other", (r) => {
    r.requires({ features: ["letter-foundation"] });
    r.applyExtension({
      name: LETTER_PROVIDER_EXTENSION,
      entity: "other",
      capabilities: INMEMORY_CAPABILITIES,
      build: async () => otherSimulator.provider,
    });
  });
  const {
    advance,
    approvedLetter,
    drain,
    handOver,
    outcome,
    refusal,
    runJobWithoutEventDelivery,
    setLive,
  } = letterStage({ ...OPTIONS, features: [otherProviderFeature] });
  beforeEach(() => otherSimulator.reset());

  async function underOtherProvider<T>(run: () => Promise<T>): Promise<T> {
    await setLive(true);
    return inProduction(run);
  }

  test("the poll asks the provider of the letter, and the other one is left alone", async () => {
    const letterId = await handOver();
    const poll = () => runJobWithoutEventDelivery(LetterJobs.poll);
    await poll();
    expect(letterSimulator.calls.status).toBe(1);
    await underOtherProvider(poll);
    expect(letterSimulator.calls.status).toBe(1);
    expect(otherSimulator.calls.status).toBe(0);
    expect(await outcome(letterId)).toEqual(ACCEPTED);
  });

  test("an approved letter is failed with provider-changed and never handed over", async () => {
    const letterId = await approvedLetter();
    advance({ seconds: 1 });
    await underOtherProvider(drain);
    expect(await outcome(letterId)).toEqual({ ...WAITING, state: "failed provider-changed" });
    expect(otherSimulator.calls.submit).toBe(0);
  });

  test("cancel of an accepted letter answers 422 and keeps the letter", async () => {
    const letterId = await handOver();
    const refused = await underOtherProvider(() =>
      refusal(LetterHandlers.cancel, { letterId }, CLERK),
    );
    expect(refused).toBe(`422 ${LetterI18n.providerChanged}`);
    expect(await outcome(letterId)).toEqual(ACCEPTED);
    expect(otherSimulator.calls.cancel).toBe(0);
  });
});
