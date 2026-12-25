import { describe, expect, test } from "bun:test";
import { bridgeStub } from "@cosmicdrift/kumiko-framework/engine";
import type { MetricsHandle } from "@cosmicdrift/kumiko-types/observability";
import {
  crossedBudgetThresholds,
  PLATFORM_BUDGET_BLOCKED_METRIC,
  PLATFORM_BUDGET_CROSSED_METRIC,
  reportBudgetBlocked,
  reportBudgetCrossings,
} from "../platform-budget-metrics.ts";

type Emission = { readonly feature: string; readonly name: string; readonly labels: unknown };

function metricsHandle(inc: MetricsHandle["inc"]): MetricsHandle {
  return { inc, observe: () => {}, set: () => {} };
}

function recordingCtx() {
  const emissions: Emission[] = [];
  const ctx = {
    obs: {
      ...bridgeStub().obs,
      metricsFor: (feature: string) =>
        metricsHandle((name, labels) => void emissions.push({ feature, name, labels })),
    },
  };
  return { ctx, emissions };
}

describe("crossedBudgetThresholds", () => {
  const limit = 1000;

  test("nothing below 80 percent", () => {
    expect(crossedBudgetThresholds(0, 799, limit)).toEqual([]);
  });

  test("80 fires exactly on the call that reaches it", () => {
    expect(crossedBudgetThresholds(700, 800, limit)).toEqual(["80"]);
  });

  test("calls above 80 do not fire again", () => {
    expect(crossedBudgetThresholds(800, 900, limit)).toEqual([]);
    expect(crossedBudgetThresholds(850, 999, limit)).toEqual([]);
  });

  test("a call skipping both thresholds reports both", () => {
    expect(crossedBudgetThresholds(500, 1200, limit)).toEqual(["80", "100"]);
  });

  test("100 fires once when reached from above 80", () => {
    expect(crossedBudgetThresholds(900, 1000, limit)).toEqual(["100"]);
    expect(crossedBudgetThresholds(1000, 1100, limit)).toEqual([]);
  });

  test("no limit means no thresholds", () => {
    expect(crossedBudgetThresholds(0, 500, 0)).toEqual([]);
  });
});

describe("budget metric emission", () => {
  test("crossings are labelled with the metered tenant and threshold", () => {
    const { ctx, emissions } = recordingCtx();
    reportBudgetCrossings(ctx, "tenant-a", 500, 1200, 1000);
    expect(emissions).toEqual([
      {
        feature: "ai-foundation",
        name: PLATFORM_BUDGET_CROSSED_METRIC,
        labels: { tenant_id: "tenant-a", threshold: "80" },
      },
      {
        feature: "ai-foundation",
        name: PLATFORM_BUDGET_CROSSED_METRIC,
        labels: { tenant_id: "tenant-a", threshold: "100" },
      },
    ]);
  });

  test("below 80 percent emits nothing", () => {
    const { ctx, emissions } = recordingCtx();
    reportBudgetCrossings(ctx, "tenant-a", 0, 500, 1000);
    expect(emissions).toEqual([]);
  });

  test("a block counts per tenant", () => {
    const { ctx, emissions } = recordingCtx();
    reportBudgetBlocked(ctx, "tenant-a");
    expect(emissions).toEqual([
      {
        feature: "ai-foundation",
        name: PLATFORM_BUDGET_BLOCKED_METRIC,
        labels: { tenant_id: "tenant-a" },
      },
    ]);
  });

  test("a throwing metrics handle never fails the call", () => {
    const throwing = {
      obs: {
        ...bridgeStub().obs,
        metricsFor: (): MetricsHandle => {
          throw new Error("boom");
        },
      },
    };
    expect(() => reportBudgetBlocked(throwing, "t")).not.toThrow();
    expect(() => reportBudgetCrossings(throwing, "t", 0, 2000, 1000)).not.toThrow();
  });
});
