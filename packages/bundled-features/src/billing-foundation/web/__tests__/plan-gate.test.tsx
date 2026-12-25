import { beforeEach, describe, expect, mock, test } from "bun:test";
import {
  createStaticLocaleResolver,
  LocaleProvider,
  PrimitivesProvider,
} from "@cosmicdrift/kumiko-renderer";
import { defaultPrimitives } from "@cosmicdrift/kumiko-renderer/web";
import { mockModuleForFile } from "@cosmicdrift/kumiko-testing/helpers/mock-module";
import { fireEvent, render, screen } from "@testing-library/react";
import type { PlanOffer } from "../../types.ts";
import { PlanGate } from "../plan-gate.tsx";

let offer: PlanOffer;
const navigate = mock((_target: unknown) => {});

mockModuleForFile("@cosmicdrift/kumiko-renderer", await import("@cosmicdrift/kumiko-renderer"), {
  useQuery: () => ({ data: offer, loading: false, error: null, refetch: async () => {} }),
  useNav: () => ({ navigate }),
});

const resolver = {
  ...createStaticLocaleResolver({ locale: "en" }),
  translate: (key: string, params?: Record<string, unknown>) =>
    params === undefined ? key : `${key}|${Object.values(params).join("|")}`,
};

function renderGate(): void {
  render(
    <LocaleProvider resolver={resolver} fallbackBundles={[]}>
      <PrimitivesProvider value={defaultPrimitives}>
        <PlanGate title="Domain" description="Own address" feature="plan.benefit.domain" />
      </PrimitivesProvider>
    </LocaleProvider>,
  );
}

beforeEach(() => {
  navigate.mockClear();
  offer = {
    currentTierLabelKey: "plan.free",
    canPurchase: true,
    features: [{ labelKey: "plan.benefit.domain", requiredTier: "pro", inPlan: false }],
    plans: [
      {
        tier: "pro",
        labelKey: "plan.pro",
        price: { unitAmount: 900, currency: "eur", interval: "month", intervalCount: 1 },
      },
    ],
  };
});

describe("PlanGate", () => {
  test("names both plans and the price, and leads a buyer to the plans", () => {
    renderGate();
    expect(screen.getByTestId("plan-gate-current").textContent).toContain("plan.free");
    expect(screen.getByTestId("plan-gate-required").textContent).toContain("plan.pro|");
    expect(screen.getByTestId("plan-gate-required").textContent).toContain("9.00");
    fireEvent.click(screen.getByTestId("plan-gate-view"));
    expect(navigate).toHaveBeenCalledWith({ screenId: "billing-plans" });
  });

  test("tells someone who may not buy who can, without a button", () => {
    offer = { ...offer, canPurchase: false };
    renderGate();
    expect(screen.queryByTestId("plan-gate-view")).toBeNull();
    expect(screen.getByTestId("plan-gate-ask-admin").textContent).toContain(
      "billing-foundation.gate.askAdmin",
    );
  });

  test("shows no price the provider did not report", () => {
    offer = { ...offer, plans: [{ tier: "pro", labelKey: "plan.pro", price: null }] };
    renderGate();
    expect(screen.getByTestId("plan-gate-required").textContent).toBe(
      "billing-foundation.gate.required|plan.pro",
    );
  });
});
