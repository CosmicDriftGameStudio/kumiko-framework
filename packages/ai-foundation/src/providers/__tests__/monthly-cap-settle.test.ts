import { describe, expect, test } from "bun:test";
import type {
  bookCapUsage,
  CalendarCapUsageReservation,
} from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import type { AiProviderContext } from "../../ai-provider-context.ts";
import { settleMonthlyCapReservation } from "../monthly-cap.ts";

const CAP = { capName: "test-cap", periodStartIso: "2026-11-01T00:00:00Z" };

type BookResult = Awaited<ReturnType<typeof bookCapUsage>>;

function setup(booking: BookResult) {
  const errors: string[] = [];
  let released = 0;
  const ctx = {
    db: {},
    obs: { log: { error: (message: string) => errors.push(message) } },
  } as unknown as AiProviderContext;
  const reservation = {
    amount: 10,
    settle: async () => {
      throw new Error("settle down");
    },
    release: async () => {
      released++;
    },
  } as unknown as CalendarCapUsageReservation;
  return {
    errors,
    releasedCount: () => released,
    run: () => settleMonthlyCapReservation(ctx, reservation, CAP, 7, async () => booking),
  };
}

describe("settleMonthlyCapReservation after a failed settle", () => {
  test("releases the reservation once the direct booking succeeded", async () => {
    const t = setup({ isSuccess: true, data: {} });
    await t.run();
    expect(t.releasedCount()).toBe(1);
  });

  test("keeps the reservation open when the direct booking was rejected", async () => {
    const t = setup({
      isSuccess: false,
      error: { code: "version_conflict" },
    } as unknown as BookResult);
    await t.run();
    expect(t.releasedCount()).toBe(0);
    expect(t.errors).toContain("ai-foundation: direct cap booking rejected after settle failure");
  });
});
