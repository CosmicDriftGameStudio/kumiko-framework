// The poll job: what it learns from the provider, which stuck letters it moves on, and how it
// spends its budget. The hold time is 300 ms of real delay; the manual clock decides whether it
// has passed.

import { describe, expect, test } from "bun:test";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { UnrecoverableError } from "bullmq";
import { letterSimulator } from "../../letter-provider-inmemory/simulator.ts";
import {
  LETTER_APPROVED_STALE_MS,
  LETTER_HANDOVER_GIVE_UP_MS,
  LETTER_PREPARE_STALE_MS,
  LETTER_SUBMITTING_STALE_MS,
  LetterEvents,
  LetterJobs,
} from "../constants.ts";
import { LetterProviderBudgetExhaustedError } from "../provider-resolver.ts";
import {
  ACCEPTED,
  APPROVED,
  LETTER_PRICE,
  letterStage,
  NOTHING,
  SENT,
  UNKNOWN,
  WAITING,
} from "./letter-harness.ts";

const HOLD = { handoverHoldMs: 300, limitCents: 100_000 };
const NO_ANSWER = { submit: { kind: "timeout-lost" } } as const;
const PAST_CANCEL_WINDOW = { minutes: 11 };
const budgetSpent = new LetterProviderBudgetExhaustedError(1_000);

describe("the poll", () => {
  const {
    advance,
    approvedLetter,
    boundFiles,
    drain,
    eventCount,
    fileProvider,
    handOver,
    letterRow,
    outcome,
    poll,
    runJobWithoutEventDelivery,
    stateOf,
    storageHooks,
  } = letterStage(HOLD);

  test("a sent letter gets tracking, its proof as a file and no mismatch flag", async () => {
    const letterId = await handOver({ shippingMode: "einwurf" });
    advance(PAST_CANCEL_WINDOW);
    await poll();
    const row = await letterRow(letterId);
    expect(row).toMatchObject({
      trackingNumber: "SIM00000001",
      trackingStatus: "Delivered",
      addressMismatch: false,
    });
    expect(row?.["sentAt"]).toBeTruthy();
    expect(row?.["proofFileRefIds"]).toHaveLength(1);
    const proofs = await boundFiles(letterId, "proofFileRefIds");
    expect(proofs).toHaveLength(1);
    expect(fileProvider.keys()).toEqual(expect.arrayContaining(proofs));
    // Drop-in delivery costs 230 cents more.
    expect(await outcome(letterId, "einwurf")).toEqual({ ...SENT, cost: ACCEPTED.cost + 230 });
  });

  const misread = () => letterSimulator.setScenario({ misrecognizedAddress: true });
  const misreadAndNotCanceled = () => {
    misread();
    letterSimulator.setCancelRefusal("window_closed");
  };
  const failed = { ...ACCEPTED, ...NOTHING };
  test.each<[string, () => void, { minutes: number }, object]>([
    [
      "a wrong recognized address inside the window: the poll cancels it after all",
      misreadAndNotCanceled,
      { minutes: 0 },
      { ...failed, state: "canceled address-mismatch", cancels: 2, addressMismatch: false },
    ],
    [
      "a wrong recognized address after the window has closed on it only sets the flag",
      misreadAndNotCanceled,
      PAST_CANCEL_WINDOW,
      { ...SENT, cancels: 1, addressMismatch: true },
    ],
    [
      "a wrong recognized address without any cancel window only sets the flag",
      () => {
        misread();
        letterSimulator.setCapabilities({ cancelWindowSeconds: null });
      },
      PAST_CANCEL_WINDOW,
      { ...SENT, addressMismatch: true },
    ],
    [
      "a letter the provider failed books everything back",
      () => letterSimulator.setScenario({ finalState: "failed" }),
      PAST_CANCEL_WINDOW,
      { ...failed, state: "failed failed-at-provider", addressMismatch: false },
    ],
  ])("%s", async (_what, arrange, wait, expected) => {
    arrange();
    const letterId = await handOver();
    expect(await stateOf(letterId)).toBe("accepted");
    letterSimulator.setCancelRefusal(undefined);
    advance(wait);
    await poll();
    const addressMismatch = (await letterRow(letterId))?.["addressMismatch"];
    expect({ ...(await outcome(letterId)), addressMismatch }).toEqual<object>(expected);
  });

  test("an order unknown to the provider fails the letter and books everything back", async () => {
    const letterId = await handOver();
    await letterSimulator.provider.cancel?.("sim-1");
    await poll();
    const state = "failed not-found-at-provider";
    expect(await outcome(letterId)).toEqual({ ...failed, state, cancels: 1 });
  });

  test("a letter that comes back after sending is returned and books nothing back", async () => {
    const letterId = await handOver();
    advance(PAST_CANCEL_WINDOW);
    await poll();
    expect(await outcome(letterId)).toEqual(SENT);
    letterSimulator.returnOrder("sim-1");
    await poll();
    expect(await outcome(letterId)).toEqual({ ...SENT, state: "returned" });
  });

  test("a sent letter is no longer polled 14 days after it was sent", async () => {
    const letterId = await handOver();
    advance(PAST_CANCEL_WINDOW);
    await poll();
    expect(await stateOf(letterId)).toBe("sent");
    const before = letterSimulator.calls.status;
    advance({ hours: 15 * 24 });
    await poll();
    expect(letterSimulator.calls.status).toBe(before);
  });

  test("a handover that never finished is unknown once stale and books the estimate", async () => {
    // A negative price makes the acceptance fail after the letter is in `submitting`; the retried
    // run leaves it there.
    letterSimulator.setScenario({ actualNet: { amount: -1, currency: "EUR" } });
    const letterId = await handOver();
    expect(await stateOf(letterId)).toBe("submitting");
    advance({ milliseconds: LETTER_SUBMITTING_STALE_MS - 1_000 });
    await poll();
    expect(await stateOf(letterId)).toBe("submitting");
    advance({ seconds: 2 });
    await poll();
    expect(await outcome(letterId)).toEqual(UNKNOWN);
  });

  describe("a letter that stays in approved", () => {
    const pollAfterHoldAnd = (milliseconds: number) => {
      advance({ milliseconds: HOLD.handoverHoldMs + milliseconds });
      return runJobWithoutEventDelivery(LetterJobs.poll);
    };
    const restartRequests = () => eventCount(LetterEvents.handoverRestartRequested);

    // The approved event's run ends for good before the handover (an unrecoverable read error
    // skips the retries): the letter stays in `approved` with its claim, and the event is
    // consumed.
    async function letterWithFailedRun(): Promise<string> {
      const letterId = await approvedLetter();
      storageHooks.beforeRead = () => Promise.reject(new UnrecoverableError("storage unavailable"));
      advance({ seconds: 1 });
      await expect(drain()).rejects.toThrow("storage unavailable");
      storageHooks.beforeRead = undefined;
      expect(await outcome(letterId)).toEqual({
        ...APPROVED,
        cost: LETTER_PRICE,
        reserved: 1,
        claims: ["claimed"],
      });
      return letterId;
    }

    test("past the give-up time fails and gives its claim and reservation back", async () => {
      const letterId = await letterWithFailedRun();
      await pollAfterHoldAnd(LETTER_HANDOVER_GIVE_UP_MS + 1_000);
      expect(await outcome(letterId)).toEqual({ ...WAITING, state: "failed handover-stalled" });
      expect(await restartRequests()).toBe(0);
    });

    test("gets a restart request after hold time and 30 minutes and is handed over", async () => {
      const letterId = await letterWithFailedRun();
      await pollAfterHoldAnd(LETTER_APPROVED_STALE_MS + 1_000);
      expect(await restartRequests()).toBe(1);
      expect(await outcome(letterId)).toMatchObject({ state: "approved", submits: 0 });
      await drain();
      expect(await outcome(letterId)).toEqual(ACCEPTED);
    });

    test("gets no restart request one second short of the limit, but just past it", async () => {
      await approvedLetter();
      await pollAfterHoldAnd(LETTER_APPROVED_STALE_MS - 1_000);
      expect(await restartRequests()).toBe(0);
      advance({ seconds: 2 });
      await runJobWithoutEventDelivery(LetterJobs.poll);
      expect(await restartRequests()).toBe(1);
    });

    test("is restarted although the first poll group spent the provider budget", async () => {
      await letterWithFailedRun();
      letterSimulator.setScenario(NO_ANSWER);
      expect(await stateOf(await handOver())).toBe(UNKNOWN.state);
      letterSimulator.setScenario({ lookupError: budgetSpent });
      await pollAfterHoldAnd(LETTER_APPROVED_STALE_MS + 1_000);
      expect(letterSimulator.calls.findByReference).toBe(1);
      expect(await restartRequests()).toBe(1);
    });
  });
});

describe("a budget of four per run, one of them for each group of stuck letters", () => {
  const { clock, drain, handOver, letter, letterRow, poll, runJobWithoutEventDelivery, stateOf } =
    letterStage({ ...HOLD, pollLimitPerRun: 4 });

  test.each([
    ["four unknown letters do", 4, undefined],
    ["a lookup dearer than the budget of its group does", 1, 12],
  ])("%s not starve a letter that is at the provider", async (_what, unknown, lookupRequests) => {
    letterSimulator.setScenario(NO_ANSWER);
    for (let index = 0; index < unknown; index += 1) {
      expect(await stateOf(await handOver())).toBe(UNKNOWN.state);
    }
    letterSimulator.setScenario({});
    const accepted = await handOver();
    expect(await stateOf(accepted)).toBe("accepted");
    const order = String((await letterRow(accepted))?.["providerJobId"]);
    letterSimulator.setCapabilities({ lookupRequestsPerLetter: lookupRequests });
    await poll();
    expect(letterSimulator.statusCallsFor(order)).toBe(1);
    expect(letterSimulator.calls.findByReference).toBe(1);
  });

  test("prepared letters do not take the budget of the one the prepare job missed", async () => {
    // Mirrors POLL_SLOT_MS of the poll job, which is not exported.
    const slotMs = 5 * 60_000;
    const prepared = [await letter(), await letter(), await letter()];
    await drain();
    const missed = await letter();

    // insertedAt is the real time of the send event, so the stack clock is set relative to it. The
    // poll reads page `slot % pages` of the candidates sorted by id; the slot is moved so that a
    // poll without the null filters (four candidates, one per page) would read a prepared letter.
    const candidates = [...prepared, missed].sort();
    const pages = candidates.length;
    const wantedPage = (candidates.indexOf(missed) + 1) % pages;
    const earliest = Temporal.Now.instant().add({ milliseconds: LETTER_PREPARE_STALE_MS + 60_000 });
    const earliestSlot = Math.floor(earliest.epochMilliseconds / slotMs);
    const slotsToWait = (wantedPage - (earliestSlot % pages) + pages) % pages;
    clock().set(earliest.add({ milliseconds: slotsToWait * slotMs }));
    await runJobWithoutEventDelivery(LetterJobs.poll);

    for (const letterId of candidates) {
      expect(typeof (await letterRow(letterId))?.["mergedFileRefId"]).toBe("string");
    }
  });
});

describe("a budget of eight per run, two of them for letters to prepare", () => {
  const { clock, letter, letterRow, runJobWithoutEventDelivery } = letterStage({
    handoverHoldMs: 0,
    pollLimitPerRun: 8,
  });

  test("a spent provider budget leaves the second letter for the next run", async () => {
    const letterIds = [await letter(), await letter()];
    clock().set(Temporal.Now.instant().add({ milliseconds: LETTER_PREPARE_STALE_MS + 60_000 }));
    letterSimulator.setScenario({ quoteError: budgetSpent });
    await runJobWithoutEventDelivery(LetterJobs.poll);
    expect(letterSimulator.calls.quote).toBe(1);
    for (const letterId of letterIds) {
      const row = await letterRow(letterId);
      expect(row?.["mergedFileRefId"] ?? null).toBeNull();
      expect(row?.["preparationIssue"] ?? null).toBeNull();
    }
  });
});

describe("a budget of two per run", () => {
  const { advance, handOver, poll, stateOf } = letterStage({ ...HOLD, pollLimitPerRun: 2 });

  test("three letters at the provider are each asked once within two runs", async () => {
    for (let index = 0; index < 3; index += 1) {
      expect(await stateOf(await handOver())).toBe("accepted");
    }
    // Two runs in two different five-minute slots, both inside the 10-minute cancel window, so no
    // letter leaves the group.
    for (let run = 0; run < 2; run += 1) {
      await poll();
      advance({ minutes: 5 });
    }
    // Pages of two over three letters: none is asked twice while another waits.
    const orders = letterSimulator.orders().map((order) => order.providerJobId);
    expect(orders.map(letterSimulator.statusCallsFor)).toEqual([1, 1, 1]);
  });
});
