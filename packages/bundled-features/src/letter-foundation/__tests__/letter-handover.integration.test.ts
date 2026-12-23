// The way of an approved letter to the provider and every cancel on that way. The hold time is
// 300 ms of real delay; the manual clock decides whether it has passed, so every test is
// deterministic.

import { describe, expect, test } from "bun:test";
import { updateMany } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { colleagueOf } from "@cosmicdrift/kumiko-testing/helpers";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { capReservationsTable, currentCalendarMonthStartIso } from "../../cap-counter/index.ts";
import { type LetterScenario, letterSimulator } from "../../letter-provider-inmemory/simulator.ts";
import { unprocessable } from "../../shared/index.ts";
import { cancelLetterBeforeHandover } from "../cancel-before-handover.ts";
import {
  LETTER_CANCEL_RATE_LIMIT,
  LetterEvents,
  LetterHandlers,
  LetterI18n,
  LetterInternalHandlers,
  LetterJobs,
  LetterQueries,
} from "../constants.ts";
import { letterSubmissionTable } from "../entity.ts";
import {
  ACCEPTED,
  APPROVED,
  APPROVER,
  CANCELED_IN_TIME,
  CLERK,
  LETTER_PRICE,
  letterStage,
  NOTHING,
  SYSTEM_ADMIN,
  TENANT,
  UNKNOWN,
  WAITING,
} from "./letter-harness.ts";

const NOTE = "Checked with the provider: no order for this reference.";
const CASE_WORKER = colleagueOf(CLERK, ["User"]);

// Runs internal writes at the same moment, each in its own transaction.
const internalWritesFeature = defineFeature("letter-internal-probe", (r) => {
  r.job({
    name: "write",
    trigger: { manual: true },
    handler: async (payload, ctx) => {
      const { handler, payloads } = z
        .object({ handler: z.string(), payloads: z.array(z.record(z.string(), z.unknown())) })
        .parse(payload);
      const results = await Promise.all(payloads.map((each) => ctx.dispatch.write(handler, each)));
      for (const result of results) {
        if (!result.isSuccess) throw new Error(`write failed: ${JSON.stringify(result.error)}`);
      }
      return undefined;
    },
  });
});

const DROP_LETTER = "case-probe:write:drop-letter";
const NESTED_CANCEL = "case-probe:write:nested-cancel";
const caseProbeFeature = defineFeature("case-probe", (r) => {
  // Stands in for an app that drops the letters of a superseded case: it holds neither the
  // approver role nor an admin one.
  r.writeHandler({
    name: "drop-letter",
    schema: z.object({ letterId: z.string(), failAfterwards: z.boolean().default(false) }),
    access: { roles: ["User"] },
    handler: async (event, ctx) => {
      const canceled = await cancelLetterBeforeHandover(ctx, event.payload.letterId);
      if (canceled.isSuccess && event.payload.failAfterwards)
        return unprocessable("case_probe_failed", "case-probe.failed");
      return canceled;
    },
  });
  // A nested cancel skips the cancel handler's provider phase, as a cancel does that runs after
  // the handover job moved the letter.
  r.writeHandler({
    name: "nested-cancel",
    schema: z.object({ letterId: z.string() }),
    access: { roles: ["TenantAdmin"] },
    handler: async (event, ctx) =>
      ctx.dispatch.write(LetterHandlers.cancel, { letterId: event.payload.letterId }),
  });
});

const {
  advance,
  approvedLetter,
  books,
  cancel,
  clock,
  drain,
  eventCount,
  fileProvider,
  handOver,
  heldRun,
  letter,
  letterRow,
  outcome,
  plaintextInEvents,
  poll,
  refusal,
  runJob,
  runJobWithoutEventDelivery,
  setLimit,
  stack,
  stateOf,
} = letterStage({
  handoverHoldMs: 300,
  limitCents: 100_000,
  features: [internalWritesFeature, caseProbeFeature],
});

// No event delivery: an approved letter's own submit job must stay out of it.
const writeInternally = (handler: string, payloads: readonly Record<string, unknown>[]) =>
  runJobWithoutEventDelivery("letter-internal-probe:job:write", {
    handler,
    payloads,
    tenantId: TENANT,
  });

const reject = (letterId: string, failureReason: string) =>
  writeInternally(LetterInternalHandlers.recordRejection, [{ letterId, failureReason }]);

const resolveUnknown = (letterId: string, order: { providerJobId?: string } = {}) =>
  stack().http.writeOk(
    LetterHandlers.resolveUnknown,
    { letterId, note: NOTE, ...order },
    SYSTEM_ADMIN,
  );

const detailOf = (letterId: string) =>
  stack().http.queryOk<Record<string, unknown>>(LetterQueries.detail, { id: letterId }, CLERK);

describe("handover", () => {
  test("hands the letter over once and books it once, also when the job runs again", async () => {
    const letterId = await handOver();
    expect(await outcome(letterId)).toEqual(ACCEPTED);
    const row = await letterRow(letterId);
    expect(Number(row?.["actualNet"])).toBe(LETTER_PRICE);
    expect(row?.["cancelableUntil"]).toBeTruthy();
    expect(letterSimulator.submissions[0]?.reference).toBe(letterId);

    await runJob(LetterJobs.submit, { letterId, from: "awaiting-approval" });
    expect(await outcome(letterId)).toEqual(ACCEPTED);
  });

  test("a flat envelope reaches the provider's quote and its submit", async () => {
    const letterId = await handOver({ envelope: "flat" });
    expect((await letterRow(letterId))?.["envelope"]).toBe("flat");
    const quoted = letterSimulator.quotedSpecs.map((spec) => spec.envelope);
    expect([...new Set(quoted)]).toEqual(["flat"]);
    expect(letterSimulator.submissions[0]?.spec.envelope).toBe("flat");
  });

  test.each<[string, (letterId: string) => unknown, string]>([
    ["a document that cannot be read", () => fileProvider.clear(), "failed document-unreadable"],
    ["a limit lowered after approval", () => setLimit(50), "failed monthly-limit"],
    ["a cancel during the hold time", cancel, "canceled"],
  ])("%s stops the letter before the provider is called", async (_what, meanwhile, state) => {
    const letterId = await approvedLetter();
    await meanwhile(letterId);
    advance({ seconds: 1 });
    await drain();
    expect(await outcome(letterId)).toEqual({ ...WAITING, state });
  });

  test("a rejection books nothing and keeps the provider's code and message", async () => {
    letterSimulator.setScenario({
      submit: { kind: "reject", code: "invalid-address", message: "Street unknown" },
    });
    const letterId = await handOver();
    const rejected = { ...WAITING, state: "failed rejected-by-provider", submits: 1 };
    expect(await outcome(letterId)).toEqual(rejected);
    const { failureDetail } = await detailOf(letterId);
    expect(String(failureDetail)).toContain("invalid-address");
    expect(String(failureDetail)).toContain("Street unknown");
  });

  test("a throttling provider does not fail the letter: a later run hands it over", async () => {
    letterSimulator.setScenario({ submit: { kind: "throttled", retryAfterMs: 50, times: 2 } });
    expect(await outcome(await handOver())).toEqual({ ...ACCEPTED, submits: 3 });
  });

  test("a wrong recognized address cancels right after the handover, without a poll", async () => {
    letterSimulator.setScenario({ misrecognizedAddress: true });
    expect(await outcome(await handOver())).toEqual({
      ...ACCEPTED,
      ...NOTHING,
      state: "canceled address-mismatch",
      cancels: 1,
    });
    expect(letterSimulator.calls.status).toBe(0);
  });
});

describe("a handover without an answer", () => {
  const FAILED = { ...UNKNOWN, ...NOTHING };
  const lost = { submit: { kind: "timeout-lost" } } as const;
  const placed = { submit: { kind: "timeout-accepted" } } as const;
  const rejection = { code: "invalid-address", message: "Street unknown" } as const;

  test.each<[string, Partial<LetterScenario>, (letterId: string) => Promise<unknown>, object]>([
    ["accepted by a poll that finds the order", placed, poll, ACCEPTED],
    ["still unknown after a poll without a hit", lost, poll, UNKNOWN],
    [
      "failed by a poll that finds a rejection",
      { ...lost, lookupRejection: rejection },
      poll,
      { ...FAILED, state: "failed rejected-by-provider" },
    ],
    [
      "accepted by hand with the order id",
      placed,
      (letterId) => resolveUnknown(letterId, { providerJobId: "sim-1" }),
      ACCEPTED,
    ],
    [
      "closed by hand",
      lost,
      (letterId) => resolveUnknown(letterId),
      { ...FAILED, state: "failed resolved-by-operator" },
    ],
    [
      "untouched by a limit refusal from before the handover",
      placed,
      (letterId) => reject(letterId, "monthly-limit"),
      UNKNOWN,
    ],
    [
      "untouched by a document fault from before the handover",
      placed,
      (letterId) => reject(letterId, "document-unreadable"),
      UNKNOWN,
    ],
    [
      "failed by a rejection of the provider",
      placed,
      (letterId) => reject(letterId, "rejected-by-provider"),
      { ...FAILED, state: "failed rejected-by-provider" },
    ],
  ])("keeps its estimate and is %s", async (_what, scenario, act, expected) => {
    letterSimulator.setScenario(scenario);
    const letterId = await handOver();
    expect(await outcome(letterId)).toEqual(UNKNOWN);
    const lookups = act === poll ? 1 : 0;
    await act(letterId);
    expect(await outcome(letterId)).toEqual<object>(expected);
    expect(letterSimulator.calls.findByReference).toBe(lookups);
  });

  test("only a system admin with a note closes it, once; no event has the note", async () => {
    letterSimulator.setScenario(lost);
    const letterId = await handOver();
    const { resolveUnknown: handler } = LetterHandlers;
    expect(await refusal(handler, { letterId, note: NOTE }, CLERK)).toMatch(/^403 /);
    expect(await refusal(handler, { letterId, note: "  " }, SYSTEM_ADMIN)).toMatch(/^4\d\d /);
    expect(await outcome(letterId)).toEqual(UNKNOWN);

    await resolveUnknown(letterId);
    expect((await detailOf(letterId))["resolutionNote"]).toBe(NOTE);
    expect(await plaintextInEvents([NOTE])).toEqual([]);
    expect(await refusal(handler, { letterId, note: NOTE }, SYSTEM_ADMIN)).toBe(
      `422 ${LetterI18n.notSubmissionUnknown}`,
    );
  });

  test("another letter's order id is refused; two acceptances at once add up", async () => {
    letterSimulator.setScenario(placed);
    const letterIds = [await handOver(), await handOver()];
    const states = () => Promise.all(letterIds.map(stateOf));
    for (const providerJobId of ["sim-99", "sim-2"]) {
      const payload = { letterId: letterIds[0], note: NOTE, providerJobId };
      expect(await refusal(LetterHandlers.resolveUnknown, payload, SYSTEM_ADMIN)).toBe(
        `422 ${LetterI18n.providerJobMismatch}`,
      );
    }
    expect(await states()).toEqual([UNKNOWN.state, UNKNOWN.state]);
    const estimates = ["estimate-booked", "estimate-booked"];
    expect(await books()).toEqual({ ...NOTHING, cost: 2 * LETTER_PRICE, claims: estimates });

    const acceptances = letterSimulator.orders().map((order) => ({
      letterId: order.submission.reference,
      providerJobId: order.providerJobId,
      actualNet: order.actualNet,
      actualVat: order.actualVat,
    }));
    await writeInternally(LetterInternalHandlers.recordAcceptance, acceptances);
    expect(await states()).toEqual(["accepted", "accepted"]);
    expect(await books()).toEqual({
      cost: 2 * LETTER_PRICE,
      count: 2,
      sheets: 4,
      pages: 6,
      reserved: 0,
      claims: ["submitted", "submitted"],
    });
  });

  test("a late acceptance books price and units once, next to a later letter", async () => {
    letterSimulator.setScenario(placed);
    const late = await handOver();
    expect(await outcome(late)).toEqual(UNKNOWN);

    letterSimulator.setScenario({ submit: { kind: "accept" } });
    const later = await handOver();
    // The unknown letter's estimate is a firm booking, so it counts next to the later letter.
    const cost = 2 * LETTER_PRICE;
    expect(await outcome(later)).toEqual({
      ...ACCEPTED,
      submits: 2,
      order: "sim-2",
      cost,
      claims: ["estimate-booked", "submitted"],
    });

    await poll();
    expect(await outcome(late)).toEqual({
      ...ACCEPTED,
      submits: 2,
      cost,
      count: 2,
      sheets: 4,
      pages: 6,
      claims: ["submitted", "submitted"],
    });
  });
});

describe("a handover run that stopped", () => {
  const CLAIMED = { ...NOTHING, claims: ["claimed"] };
  const RESERVED = { ...CLAIMED, cost: LETTER_PRICE, reserved: 1 };

  test.each<
    [string, "limit read" | "document read", object, "goOn" | "crash", () => unknown, object]
  >([
    [
      "after reserving is retried and replaces its reservation",
      "document read",
      RESERVED,
      "crash",
      () => undefined,
      ACCEPTED,
    ],
    [
      "until its reservation expired is retried and replaces it",
      "document read",
      RESERVED,
      "crash",
      // The TTL runs on the database clock, so the row is aged by hand.
      () =>
        updateMany(
          stack().db,
          capReservationsTable,
          { expiresAt: Temporal.Now.instant().subtract({ minutes: 1 }) },
          { tenantId: TENANT },
        ),
      ACCEPTED,
    ],
    [
      "before reserving leaves an id without a reservation, which the next run replaces",
      "limit read",
      CLAIMED,
      "goOn",
      () =>
        updateMany(
          stack().db,
          letterSubmissionTable,
          {
            reservationId: crypto.randomUUID(),
            periodStart: currentCalendarMonthStartIso(clock().now()),
          },
          { tenantId: TENANT },
        ),
      ACCEPTED,
    ],
    [
      "reserves again, so a limit lowered meanwhile fails the letter",
      "document read",
      RESERVED,
      "crash",
      () => setLimit(50),
      { ...WAITING, state: "failed monthly-limit" },
    ],
  ])("%s", async (_what, at, held, end, meanwhile, expected) => {
    const run = await heldRun(at);
    expect(await books()).toEqual<object>(held);
    await meanwhile();
    await run[end]();
    expect(await outcome(run.letterId)).toEqual<object>(expected);
  });

  // The run that goes on reserves for a letter that is canceled by now and must give that back
  // itself.
  test.each([
    ["holds its claim and reservation", "document read", RESERVED, "crash"],
    ["has its claim but no reservation yet", "limit read", CLAIMED, "goOn"],
  ] as const)("a cancel while the run %s leaves nothing behind", async (_what, at, held, end) => {
    const run = await heldRun(at);
    expect(await books()).toEqual(held);
    await cancel(run.letterId);
    expect(await outcome(run.letterId)).toEqual(CANCELED_IN_TIME);
    await run[end]();
    expect(await outcome(run.letterId)).toEqual(CANCELED_IN_TIME);
  });
});

describe("a rejection from the wrong state is ignored", () => {
  test.each<[string, () => Promise<string>, string, object]>([
    ["from before the handover at the provider", handOver, "monthly-limit", ACCEPTED],
    ["by the provider while still approved", approvedLetter, "rejected-by-provider", APPROVED],
  ])("%s", async (_what, letterInState, reason, expected) => {
    const letterId = await letterInState();
    await reject(letterId, reason);
    expect(await outcome(letterId)).toEqual<object>(expected);
  });
});

describe("cancel", () => {
  test("a waiting letter is canceled without the provider", async () => {
    const letterId = await letter();
    await cancel(letterId);
    expect(await outcome(letterId)).toEqual(CANCELED_IN_TIME);
  });

  test("inside the window the provider cancels and the counters go back", async () => {
    const letterId = await handOver();
    await cancel(letterId);
    expect(await outcome(letterId)).toEqual({
      ...ACCEPTED,
      ...NOTHING,
      state: "canceled",
      cancels: 1,
    });
  });

  test.each<[string, string, () => unknown, string, number]>([
    [
      "the provider says the window is closed",
      LetterHandlers.cancel,
      () => letterSimulator.setCancelRefusal("window_closed"),
      LetterI18n.cancelWindowClosed,
      1,
    ],
    [
      "the provider has processed the letter",
      LetterHandlers.cancel,
      () => letterSimulator.setCancelRefusal("already_processed"),
      LetterI18n.cancelAlreadyProcessed,
      1,
    ],
    [
      "the provider does not know the order",
      LetterHandlers.cancel,
      () => letterSimulator.setCancelRefusal("unknown_job"),
      LetterI18n.cancelUnknownJob,
      1,
    ],
    ["it never asked the provider", NESTED_CANCEL, () => undefined, LetterI18n.stateChanged, 0],
    [
      "the window has passed",
      LetterHandlers.cancel,
      () => advance({ minutes: 11 }),
      LetterI18n.cancelAfterAcceptanceUnavailable,
      0,
    ],
  ])("is refused when %s", async (_when, handler, arrange, reason, cancels) => {
    const letterId = await handOver();
    arrange();
    expect(await refusal(handler, { letterId }, CLERK)).toBe(`422 ${reason}`);
    expect(await outcome(letterId)).toEqual({ ...ACCEPTED, cancels });
  });

  test("the calls over the per-tenant limit are refused as rate limited", async () => {
    await stack().redis.flushNamespace();
    const cancelUnknown = () =>
      refusal(LetterHandlers.cancel, { letterId: crypto.randomUUID() }, CLERK);
    for (let call = 0; call < LETTER_CANCEL_RATE_LIMIT.limit; call++) {
      expect(await cancelUnknown()).toMatch(/^404 /);
    }
    expect(await cancelUnknown()).toMatch(/^429 /);
  });
});

describe("cancelLetterBeforeHandover from another feature", () => {
  const drop = (letterId: string) =>
    stack().http.writeOk<{ canceled: boolean }>(DROP_LETTER, { letterId }, CASE_WORKER);

  test("cancels a waiting letter without approver or admin role and writes the event", async () => {
    const letterId = await letter();
    expect((await drop(letterId)).canceled).toBe(true);
    expect(await outcome(letterId)).toEqual(CANCELED_IN_TIME);
    expect(await eventCount(LetterEvents.canceled)).toBe(1);
  });

  test("cancels an approved letter that holds a claim and gives the claim back", async () => {
    const run = await heldRun("document read");
    expect((await books()).claims).toEqual(["claimed"]);
    expect((await drop(run.letterId)).canceled).toBe(true);
    expect(await outcome(run.letterId)).toEqual(CANCELED_IN_TIME);
    await run.crash();
  });

  test("leaves a letter that was handed over alone", async () => {
    const letterId = await handOver();
    expect((await drop(letterId)).canceled).toBe(false);
    expect(await outcome(letterId)).toEqual(ACCEPTED);
  });

  test("an unknown letter is not found", async () => {
    const unknown = { letterId: crypto.randomUUID() };
    expect(await refusal(DROP_LETTER, unknown, CASE_WORKER)).toMatch(/^404 /);
  });

  test("is rolled back when the calling handler fails afterwards", async () => {
    const letterId = await letter();
    const failing = { letterId, failAfterwards: true };
    expect(await refusal(DROP_LETTER, failing, CASE_WORKER)).toBe("422 case-probe.failed");
    expect(await outcome(letterId)).toEqual(WAITING);
    expect(await eventCount(LetterEvents.canceled)).toBe(0);
  });

  test("the handler itself is not reachable over HTTP, whatever the role", async () => {
    const letterId = await letter();
    const { cancelBeforeHandover } = LetterInternalHandlers;
    for (const user of [CLERK, APPROVER, CASE_WORKER]) {
      expect(await refusal(cancelBeforeHandover, { letterId }, user)).toMatch(/^404 /);
    }
    expect(await outcome(letterId)).toEqual(WAITING);
  });
});
