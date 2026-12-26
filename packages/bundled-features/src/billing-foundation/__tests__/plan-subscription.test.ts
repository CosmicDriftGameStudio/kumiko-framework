import { describe, expect, test } from "bun:test";
import { planSubscriptionOf } from "../plan-catalog.ts";

const view = (status: string, cancelAt: string | null = null) => ({
  tier: "pro",
  status,
  providerName: "stripe",
  providerCustomerId: "cus_1",
  providerSubscriptionId: "sub_1",
  currentPeriodEnd: Temporal.Instant.from("2027-02-01T00:00:00Z"),
  cancelAt: cancelAt === null ? null : Temporal.Instant.from(cancelAt),
  items: [],
  lastChangedAt: Temporal.Instant.from("2027-01-10T00:00:00Z"),
});

describe("planSubscriptionOf", () => {
  test("an abandoned checkout is no subscription", () => {
    expect(planSubscriptionOf(view("incomplete"), false)).toBeNull();
    expect(planSubscriptionOf(view("incomplete"), true)).not.toBeNull();
  });

  test("a canceled subscription never ends in the future of its cancellation", () => {
    expect(planSubscriptionOf(view("canceled"), false)?.cancelAt).toBe("2027-01-10T00:00:00Z");
    expect(planSubscriptionOf(view("canceled", "2027-01-05T00:00:00Z"), false)?.cancelAt).toBe(
      "2027-01-05T00:00:00Z",
    );
  });

  test("a running subscription keeps its scheduled end", () => {
    expect(planSubscriptionOf(view("active", "2027-02-01T00:00:00Z"), true)?.cancelAt).toBe(
      "2027-02-01T00:00:00Z",
    );
    expect(planSubscriptionOf(view("active"), true)?.cancelAt).toBeNull();
  });
});
