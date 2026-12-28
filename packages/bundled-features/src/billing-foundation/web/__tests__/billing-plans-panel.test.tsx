import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import {
  createStaticLocaleResolver,
  kumikoDefaultTranslations,
  LocaleProvider,
  PrimitivesProvider,
} from "@cosmicdrift/kumiko-renderer";
import type { DispatcherError, WriteResult } from "@cosmicdrift/kumiko-renderer/headless";
import { defaultPrimitives } from "@cosmicdrift/kumiko-renderer/web";
import { mockModuleForFile } from "@cosmicdrift/kumiko-testing/helpers/mock-module";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import type {
  BillingPlansResult,
  BillingPlanView,
  BillingProviderView,
  PlanSwitchPreview,
} from "../../types.ts";
import { BillingPlansPanel } from "../billing-plans-panel.tsx";
import {
  BillingPlanActions,
  SubscriptionFoundationHandlers,
  SubscriptionFoundationQueries,
} from "../constants.ts";

type QueryState = {
  readonly data: BillingPlansResult | null;
  readonly loading: boolean;
  readonly error: DispatcherError | null;
};

let queryState: QueryState = { data: null, loading: true, error: null };
let checkoutResult: WriteResult<{ readonly url: string }> = {
  isSuccess: true,
  data: { url: "https://checkout.example.com/session" },
};
type SwitchData = { readonly url: string } | { readonly applied: true };
let switchResult: WriteResult<SwitchData> = {
  isSuccess: true,
  data: { url: "https://portal.example.com/session" },
};
type TerminateReceipt = {
  readonly requestId: string;
  readonly receivedAtIso: string;
  readonly effectiveAtIso: string | null;
};
let terminateResult: WriteResult<TerminateReceipt> = {
  isSuccess: true,
  data: {
    requestId: "req-1",
    receivedAtIso: "2024-01-15T10:30:00Z",
    effectiveAtIso: "2024-02-01T00:00:00Z",
  },
};
let uiLocale = "en";
let portalResult: WriteResult<{ readonly url: string }> = {
  isSuccess: true,
  data: { url: "https://billing-portal.example.com/session" },
};

const refetchPlans = mock(async () => {});
type PreviewState = {
  readonly data: unknown;
  readonly loading: boolean;
  readonly error: DispatcherError | null;
};
let previewState: PreviewState = { data: null, loading: true, error: null };
const useQuerySpy = mock((type: string, _params: unknown) => ({
  ...(type === SubscriptionFoundationQueries.planSwitchPreview ? previewState : queryState),
  refetch: refetchPlans,
}));

const checkoutMutate = mock(async (_payload: unknown) => checkoutResult);
const switchMutate = mock(async (_payload: unknown) => switchResult);
const portalMutate = mock(async (_payload: unknown) => portalResult);
const terminateMutate = mock(async (_payload: unknown) => terminateResult);

const useMutationSpy = mock((type: string) => {
  const mutate =
    type === SubscriptionFoundationHandlers.startPlanCheckout
      ? checkoutMutate
      : type === SubscriptionFoundationHandlers.switchPlan
        ? switchMutate
        : type === SubscriptionFoundationHandlers.terminateContract
          ? terminateMutate
          : portalMutate;
  return { mutate, pending: false, error: null, data: null, reset: mock(() => {}) };
});

mockModuleForFile("@cosmicdrift/kumiko-renderer", await import("@cosmicdrift/kumiko-renderer"), {
  useQuery: useQuerySpy,
  useMutation: useMutationSpy,
});

// Shows interpolation params for the cancel keys so the formatted dates are assertable.
function testResolver(): ReturnType<typeof createStaticLocaleResolver> {
  return {
    ...createStaticLocaleResolver({ locale: uiLocale }),
    translate: (key, params) =>
      (key.startsWith("billing-foundation.cancel.") ||
        key.startsWith("billing-foundation.planSwitch.")) &&
      params !== undefined
        ? `${key}|${Object.values(params).join("|")}`
        : key,
  };
}

function Wrapper({ children }: { readonly children: ReactNode }): ReactNode {
  return (
    <LocaleProvider resolver={testResolver()} fallbackBundles={[kumikoDefaultTranslations]}>
      <PrimitivesProvider value={defaultPrimitives}>{children}</PrimitivesProvider>
    </LocaleProvider>
  );
}

function renderPanel(): void {
  render(
    <Wrapper>
      <BillingPlansPanel entityName="billing-plans" entityId={null} />
    </Wrapper>,
  );
}

function plan(overrides: Partial<BillingPlanView> = {}): BillingPlanView {
  return {
    tier: "pro",
    labelKey: "plan.pro.label",
    price: { unitAmount: 999, currency: "usd", interval: "month", intervalCount: 1 },
    benefits: [{ labelKey: "plan.pro.benefit.support" }],
    isCurrent: false,
    action: BillingPlanActions.checkout,
    ...overrides,
  };
}

type SubscriptionFixture = NonNullable<BillingPlansResult["subscription"]>;

function subscription(overrides: Partial<SubscriptionFixture> = {}): SubscriptionFixture {
  return {
    status: "active",
    tier: "pro",
    terminal: false,
    currentPeriodEnd: "2024-02-01T00:00:00Z",
    cancelAt: null,
    ...overrides,
  };
}

function result(overrides: Partial<BillingPlansResult> = {}): BillingPlansResult {
  return {
    enabled: true,
    currentTier: { tier: "free", labelKey: "plan.free.label", benefits: [] },
    subscription: null,
    canPurchase: true,
    plans: [plan()],
    ...overrides,
  };
}

let originalAssign: typeof window.location.assign;

beforeEach(() => {
  queryState = { data: null, loading: true, error: null };
  previewState = { data: null, loading: true, error: null };
  checkoutResult = { isSuccess: true, data: { url: "https://checkout.example.com/session" } };
  switchResult = { isSuccess: true, data: { url: "https://portal.example.com/session" } };
  portalResult = { isSuccess: true, data: { url: "https://billing-portal.example.com/session" } };
  uiLocale = "en";
  terminateResult = {
    isSuccess: true,
    data: {
      requestId: "req-1",
      receivedAtIso: "2024-01-15T10:30:00Z",
      effectiveAtIso: "2024-02-01T00:00:00Z",
    },
  };
  terminateMutate.mockClear();
  refetchPlans.mockClear();
  checkoutMutate.mockClear();
  switchMutate.mockClear();
  portalMutate.mockClear();
  checkoutMutate.mockImplementation(async (_payload: unknown) => checkoutResult);
  useQuerySpy.mockClear();
  useMutationSpy.mockClear();
  originalAssign = window.location.assign;
  window.location.assign = mock(() => {}) as unknown as typeof window.location.assign;
});

afterEach(() => {
  window.location.assign = originalAssign;
});

function show(overrides: Partial<BillingPlansResult> = {}): void {
  queryState = { data: result(overrides), loading: false, error: null };
  renderPanel();
}

function planCard(name: string): HTMLElement {
  return screen.getByRole("article", { name });
}

function queryPlanCard(name: string): HTMLElement | null {
  return screen.queryByRole("article", { name });
}

function currentPlan(): BillingPlanView {
  return plan({ isCurrent: true, action: BillingPlanActions.current });
}

function dispatcherError(code: string, httpStatus: number, i18nKey: string): DispatcherError {
  return { code, httpStatus, i18nKey, message: "boom" } as DispatcherError;
}

function ctaButton(testId: string): HTMLButtonElement {
  return screen.getByTestId(testId) as HTMLButtonElement;
}

function clickProCta(): void {
  fireEvent.click(screen.getByTestId("billing-plan-card-pro-cta"));
}

async function expectRedirect(url: string): Promise<void> {
  await waitFor(() => {
    expect(window.location.assign).toHaveBeenCalledWith(url);
  });
}

function legalHref(link: "terms" | "withdrawal" | "privacy"): string | null | undefined {
  return screen
    .getByText(`billing-foundation.consent.link.${link}`)
    .closest("a")
    ?.getAttribute("href");
}

function summaryText(testId: string): string {
  return screen.getByTestId(testId).textContent ?? "";
}

describe("BillingPlansPanel — price note", () => {
  test("renders the translated note once under the plans with priceNoteKey", () => {
    show({
      priceNoteKey: "app.plans.priceNote",
      plans: [plan(), plan({ tier: "team", labelKey: "plan.team.label" })],
    });
    expect(screen.getAllByText("app.plans.priceNote")).toHaveLength(1);
  });

  test("renders no note without priceNoteKey", () => {
    show();
    expect(screen.queryByText("app.plans.priceNote")).toBeNull();
  });
});

describe("BillingPlansPanel — blocked plan", () => {
  test("lists the reasons of a blocked plan and disables only its button", () => {
    const solo = { tier: "solo", labelKey: "plan.solo.label" };
    show({ plans: [plan({ ...solo, blockedReasons: ["Needs 5 apps, has 1"] }), plan()] });
    screen.getByText("Needs 5 apps, has 1");
    expect(ctaButton("billing-plan-card-solo-cta").disabled).toBe(true);
    expect(ctaButton("billing-plan-card-pro-cta").disabled).toBe(false);
    expect(screen.getAllByText("Needs 5 apps, has 1")).toHaveLength(1);
  });
});

describe("BillingPlansPanel — over limit", () => {
  test("shows the over-limit banner with the reasons of the current tier", () => {
    show({
      currentTier: {
        tier: "free",
        labelKey: "plan.free.label",
        benefits: [],
        overLimitReasons: ["You use 5 apps, this plan allows 1."],
      },
    });
    const banner = screen.getByTestId("billing-plans-panel-over-limit");
    expect(banner.textContent).toContain("billing-foundation.plans.overLimit");
    expect(banner.textContent).toContain("You use 5 apps, this plan allows 1.");
  });

  test("shows no banner without a reason", () => {
    show();
    expect(screen.queryByTestId("billing-plans-panel-over-limit")).toBeNull();
  });
});

describe("BillingPlansPanel — contact card", () => {
  const contact = {
    labelKey: "plan.enterprise.label",
    benefits: [{ labelKey: "plan.enterprise.benefit" }],
    actionLabelKey: "plan.enterprise.action",
    href: "mailto:sales@example.com",
  };

  test("renders as the last card without a price row, with benefits and a link", () => {
    show({ contact });
    const card = planCard("plan.enterprise.label");
    expect(card.parentElement?.lastElementChild).toBe(card);
    expect(screen.queryByTestId("billing-plan-card-contact-price-unavailable")).toBeNull();
    screen.getByText("plan.enterprise.benefit");
    const link = screen.getByTestId("billing-plan-card-contact-cta");
    expect(link.tagName).toBe("A");
    expect(link.getAttribute("href")).toBe("mailto:sales@example.com");
    expect(link.getAttribute("target")).toBeNull();
  });

  test("an https link opens in a new tab with noopener", () => {
    show({ contact: { ...contact, href: "https://example.com/contact" } });
    const link = screen.getByTestId("billing-plan-card-contact-cta");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  });

  test.each<[string, Partial<BillingPlansResult>]>([
    ["the caller cannot purchase", { canPurchase: false }],
    ["billing is disabled", { enabled: false }],
  ])("stays visible when %s", (_name, overrides) => {
    show({ contact, ...overrides });
    planCard("plan.enterprise.label");
  });

  test.each<[string, Partial<BillingPlansResult>]>([
    ["without contact", {}],
    ["for an unsafe href", { contact: { ...contact, href: "javascript:alert(1)" } }],
  ])("renders no card %s", (_name, overrides) => {
    show(overrides);
    expect(queryPlanCard("plan.enterprise.label")).toBeNull();
  });
});

describe("BillingPlansPanel", () => {
  test("shows a loading banner while the catalog query is in flight", () => {
    renderPanel();
    screen.getByTestId("billing-plans-panel-loading");
  });

  test("shows an error banner translated via the dispatcher error's i18nKey", () => {
    queryState = {
      data: null,
      loading: false,
      error: dispatcherError("internal", 500, "billing-foundation.errors.unexpected"),
    };
    renderPanel();
    screen.getByTestId("billing-plans-panel-error");
    screen.getByText("billing-foundation.errors.unexpected");
  });

  test("renders one column per catalog plan with its price and benefits", () => {
    show();
    planCard("plan.pro.label");
    screen.getByText("$9.99");
  });

  test("billing disabled renders the banner and only the current-tier card", () => {
    show({
      enabled: false,
      plans: [plan({ action: BillingPlanActions.unavailable, price: null })],
    });
    screen.getByTestId("billing-plans-panel-disabled");
    planCard("plan.free.label");
    expect(screen.queryByRole("button")).toBeNull();
  });

  test("billing disabled, current tier in the catalog: its card has no price row", () => {
    show({ enabled: false, plans: [{ ...currentPlan(), price: null }] });
    screen.getByTestId("billing-plans-panel-disabled");
    planCard("plan.pro.label");
    expect(queryPlanCard("plan.free.label")).toBeNull();
    expect(screen.queryByText("Price not available")).toBeNull();
  });

  test("current tier outside the catalog gets a synthetic card beside every plan", () => {
    show({
      currentTier: { tier: "free", labelKey: "plan.free.label", benefits: [] },
      plans: [plan({ tier: "pro", isCurrent: false, action: BillingPlanActions.checkout })],
    });
    planCard("plan.free.label");
    planCard("plan.pro.label");
  });

  test("canPurchase=false renders the purchaseNotAllowed banner and no cta at all", () => {
    show({ canPurchase: false, plans: [plan({ action: BillingPlanActions.unavailable })] });
    screen.getByTestId("billing-plans-panel-readonly");
    expect(screen.queryByRole("button")).toBeNull();
  });

  test("current plan with no active subscription renders no action button", () => {
    show({ plans: [currentPlan()] });
    expect(screen.queryByRole("button")).toBeNull();
  });

  test("current plan with a switchable subscription opens the portal from the invoices row", async () => {
    show({ subscription: subscription(), plans: [currentPlan()] });
    fireEvent.click(screen.getByTestId("billing-subscription-view-invoices"));
    await expectRedirect("https://billing-portal.example.com/session");
    expect(portalMutate).toHaveBeenCalledWith({});
  });

  test("checkout action dispatches start-plan-checkout with the tier and redirects", async () => {
    show();
    fireEvent.click(screen.getByRole("button"));
    await expectRedirect("https://checkout.example.com/session");
    expect(checkoutMutate).toHaveBeenCalledWith({ tier: "pro" });
  });

  test("switch action dispatches switch-plan instead of start-plan-checkout", async () => {
    show({
      subscription: subscription({ tier: "basic" }),
      plans: [plan({ action: BillingPlanActions.switch })],
    });
    clickProCta();
    await waitFor(() => {
      expect(switchMutate).toHaveBeenCalledWith({ tier: "pro" });
    });
    expect(checkoutMutate).not.toHaveBeenCalled();
  });

  test("clicking a checkout CTA disables every CTA until the mutation settles", async () => {
    let resolveCheckout: (value: WriteResult<{ readonly url: string }>) => void = () => {};
    checkoutMutate.mockImplementation(
      () =>
        new Promise<WriteResult<{ readonly url: string }>>((resolve) => {
          resolveCheckout = resolve;
        }),
    );
    show({
      plans: [plan({ tier: "pro" }), plan({ tier: "business", labelKey: "plan.business.label" })],
    });
    const buttons = screen.getAllByRole("button") as HTMLButtonElement[];
    const [firstButton] = buttons;
    if (!firstButton) throw new Error("expected at least one plan cta button");
    fireEvent.click(firstButton);
    await waitFor(() => {
      expect(buttons.every((button) => button.disabled)).toBe(true);
    });
    resolveCheckout(checkoutResult);
    await expectRedirect("https://checkout.example.com/session");
  });

  test("a failed manage-subscription call re-enables the button", async () => {
    portalResult = {
      isSuccess: false,
      error: dispatcherError("internal", 500, "billing-foundation.errors.unexpected"),
    };
    show({ subscription: subscription(), plans: [currentPlan()] });
    const button = ctaButton("billing-subscription-view-invoices");
    fireEvent.click(button);
    await waitFor(() => {
      expect(button.disabled).toBe(false);
    });
    expect(window.location.assign).not.toHaveBeenCalled();
  });

  test("paymentPending shows the still-completing hint and no cta button", () => {
    show({
      subscription: subscription({ status: "incomplete" }),
      plans: [plan({ action: BillingPlanActions.paymentPending })],
    });
    screen.getByText("billing-foundation.plans.paymentPending");
    expect(screen.queryByTestId("billing-plan-card-pro-cta")).toBeNull();
  });

  test("a scheduled cancellation says when it ends and offers to take it back", () => {
    show({
      subscription: subscription({ cancelAt: "2024-03-01T00:00:00Z" }),
      plans: [currentPlan()],
    });
    const banner = screen.getByTestId("billing-plans-panel-cancel-scheduled");
    expect(banner.textContent).toContain("billing-foundation.plans.cancelScheduled");
    screen.getByTestId("billing-subscription-reactivate");
    expect(screen.queryByTestId("billing-plans-cancel-contract")).toBeNull();
  });

  test("names the next charge only when the provider reports it", () => {
    show({ subscription: subscription(), plans: [currentPlan()] });
    expect(screen.queryByTestId("billing-subscription-next-charge")).toBeNull();
    cleanup();

    show({
      subscription: subscription(),
      plans: [currentPlan()],
      billing: {
        nextCharge: { amount: 2900, currency: "eur", atIso: "2024-02-01T00:00:00Z" },
      },
    });
    screen.getByTestId("billing-subscription-next-charge");
  });

  test("ended plan names its losses from the list of the cancel panel, not from the note", () => {
    show({
      subscription: subscription({ terminal: true, status: "canceled" }),
      endedNoteKey: "app:ended.note",
      endedEffects: {
        titleKey: "app:ended.title",
        items: [
          { effect: "stays", labelKey: "app:ended.page" },
          { effect: "stops", labelKey: "app:ended.domain" },
          { effect: "changes", labelKey: "app:ended.limits" },
        ],
      },
    });
    const box = screen.getByTestId("billing-subscription");
    const effects = within(box).getAllByRole("listitem");
    expect(effects.map((item) => item.textContent)).toEqual([
      "app:ended.page",
      "app:ended.domain",
      "app:ended.limits",
    ]);
    expect(box.textContent).not.toContain("app:ended.note");
  });

  test("an ended subscription says so and can be booked again", () => {
    show({ subscription: subscription({ terminal: true, status: "canceled" }) });
    screen.getByTestId("billing-subscription-ended");
    expect(screen.queryByTestId("billing-plans-cancel-contract")).toBeNull();
    screen.getByTestId("billing-subscription-book-again");
  });

  test("past_due status renders the past-due banner", () => {
    show({ subscription: subscription({ status: "past_due" }), plans: [currentPlan()] });
    screen.getByTestId("billing-plans-panel-past-due");
  });

  test("price=null renders the price-unavailable fallback and a disabled cta", () => {
    show({ plans: [plan({ price: null, action: BillingPlanActions.unavailable })] });
    screen.getByText("Price not available");
    const cta = screen.getByRole("button") as HTMLButtonElement;
    expect(cta.disabled).toBe(true);
  });

  describe("with consumerProtection", () => {
    const consumerProtection: NonNullable<BillingPlansResult["consumerProtection"]> = {
      consentTexts: {
        de: {
          earlyPerformance: "DE early performance",
          withdrawalLoss: "DE withdrawal loss",
          consentTextVersion: "version-de",
        },
        en: {
          earlyPerformance: "EN early performance",
          withdrawalLoss: "EN withdrawal loss",
          consentTextVersion: "version-en",
        },
      },
      legalLinks: {
        de: { terms: "/legal/agb", withdrawal: "/legal/widerruf", privacy: "/datenschutz" },
        en: { terms: "/legal/terms", withdrawal: "/legal/withdrawal", privacy: "/privacy" },
      },
    };

    function openConsentDialog(): void {
      show({ consumerProtection });
      fireEvent.click(screen.getByRole("button", { name: "billing-foundation.plans.choose" }));
    }

    function orderButton(): HTMLButtonElement {
      return ctaButton("checkout-consent-order");
    }

    function tickBothConsents(): void {
      fireEvent.click(screen.getByLabelText("EN early performance"));
      fireEvent.click(screen.getByLabelText("EN withdrawal loss"));
    }

    test("the checkout CTA opens the consent dialog instead of calling the mutation", () => {
      openConsentDialog();
      screen.getByTestId("checkout-consent-dialog");
      expect(checkoutMutate).not.toHaveBeenCalled();
      expect(summaryText("checkout-consent-summary")).toContain("$9.99");
      expect(summaryText("checkout-consent-summary")).toContain(
        "billing-foundation.consent.cancelAnytime",
      );
      expect(legalHref("terms")).toBe("/legal/terms");
      expect(legalHref("withdrawal")).toBe("/legal/withdrawal");
      expect(legalHref("privacy")).toBe("/privacy");
    });

    test("the order button stays disabled until both consents are ticked", () => {
      openConsentDialog();
      expect(orderButton().disabled).toBe(true);
      fireEvent.click(screen.getByLabelText("EN early performance"));
      expect(orderButton().disabled).toBe(true);
      fireEvent.click(screen.getByLabelText("EN withdrawal loss"));
      expect(orderButton().disabled).toBe(false);
    });

    test("the order panel names the next steps and why the button is still grey", () => {
      show({ consumerProtection });
      clickProCta();
      const steps = summaryText("checkout-next-steps");
      expect(steps).toContain("billing-foundation.consent.step.chargeNow");
      expect(steps).toContain("billing-foundation.consent.step.planApplies");
      screen.getByTestId("checkout-consent-missing");
    });

    test("during a trial the panel names the first charge instead of charging today", () => {
      show({ consumerProtection, firstChargeAtIso: "2024-03-01T00:00:00Z" });
      clickProCta();
      expect(summaryText("checkout-next-steps")).toContain(
        "billing-foundation.consent.step.chargeLater",
      );
    });

    test("ordering sends consent with the server's text version and locale, redirects", async () => {
      openConsentDialog();
      tickBothConsents();
      fireEvent.click(orderButton());
      await expectRedirect("https://checkout.example.com/session");
      expect(checkoutMutate).toHaveBeenCalledWith({
        tier: "pro",
        consent: {
          earlyPerformanceRequested: true,
          withdrawalLossAcknowledged: true,
          consentTextVersion: "version-en",
          locale: "en",
        },
      });
    });

    test("a UI locale outside de/en falls back to the english consent texts", async () => {
      uiLocale = "fr-FR";
      openConsentDialog();
      tickBothConsents();
      fireEvent.click(orderButton());
      await waitFor(() => expect(checkoutMutate).toHaveBeenCalled());
      expect(checkoutMutate).toHaveBeenCalledWith({
        tier: "pro",
        consent: expect.objectContaining({ consentTextVersion: "version-en", locale: "en" }),
      });
    });

    test("a german UI shows the german legal links", () => {
      uiLocale = "de";
      openConsentDialog();
      expect(legalHref("terms")).toBe("/legal/agb");
    });

    test("the consent dialog title is rendered once", () => {
      openConsentDialog();
      expect(screen.getAllByText("billing-foundation.consent.title")).toHaveLength(1);
    });

    test("the cancel-contract button is hidden once a cancellation is scheduled", () => {
      show({
        consumerProtection,
        subscription: subscription({ cancelAt: "2024-03-01T00:00:00Z" }),
        plans: [currentPlan()],
      });
      expect(screen.queryByTestId("billing-plans-cancel-contract")).toBeNull();
    });

    test("consent_text_outdated shows the error, clears the boxes and refetches", async () => {
      checkoutResult = {
        isSuccess: false,
        error: dispatcherError(
          "consent_text_outdated",
          422,
          "billing-foundation.errors.consentTextOutdated",
        ),
      };
      openConsentDialog();
      tickBothConsents();
      fireEvent.click(orderButton());
      await waitFor(() => {
        expect(screen.getByTestId("checkout-consent-error").textContent).toContain(
          "billing-foundation.errors.consentTextOutdated",
        );
      });
      expect(refetchPlans).toHaveBeenCalledTimes(1);
      expect(orderButton().disabled).toBe(true);
      expect(window.location.assign).not.toHaveBeenCalled();
    });

    test("without consumerProtection the CTA calls the mutation directly", async () => {
      show();
      fireEvent.click(screen.getByRole("button"));
      await waitFor(() => expect(checkoutMutate).toHaveBeenCalledWith({ tier: "pro" }));
      expect(screen.queryByTestId("checkout-consent-dialog")).toBeNull();
      expect(screen.queryByTestId("billing-plans-cancel-contract")).toBeNull();
    });

    function openCancelDialog(): void {
      show({ consumerProtection, subscription: subscription(), plans: [currentPlan()] });
      fireEvent.click(screen.getByTestId("billing-plans-cancel-contract"));
    }

    test("the cancel dialog title is rendered once", () => {
      openCancelDialog();
      expect(screen.getAllByText("billing-foundation.cancel.title")).toHaveLength(1);
    });

    test("an ordinary cancellation shows plan and end date and takes one confirmation", async () => {
      openCancelDialog();
      expect(summaryText("cancel-contract-summary")).toContain("billing-foundation.cancel.endsOn|");
      expect(summaryText("cancel-contract-summary")).toContain("February 1, 2024");
      expect(terminateMutate).not.toHaveBeenCalled();
      fireEvent.click(screen.getByTestId("cancel-contract-submit"));
      await waitFor(() => screen.getByTestId("cancel-contract-receipt"));
      expect(terminateMutate).toHaveBeenCalledWith({
        declarationType: "termination",
        terminationKind: "ordinary",
      });
      const receiptText = summaryText("cancel-contract-receipt");
      expect(receiptText).toContain("Jan 15, 2024");
      expect(receiptText).toContain("Feb 1, 2024");
      expect(receiptText).toContain("billing-foundation.cancel.emailConfirmation");
      expect(refetchPlans).toHaveBeenCalledTimes(1);
    });

    test("a receipt that was closed does not come back with the next opening", async () => {
      openCancelDialog();
      fireEvent.click(screen.getByTestId("cancel-contract-submit"));
      await waitFor(() => screen.getByTestId("cancel-contract-receipt"));
      fireEvent.click(screen.getByTestId("cancel-contract-done"));
      fireEvent.click(screen.getByTestId("billing-plans-cancel-contract"));
      screen.getByTestId("cancel-contract-summary");
      expect(screen.queryByTestId("cancel-contract-receipt")).toBeNull();
    });

    test("an extraordinary termination needs a reason, which survives closing the panel", () => {
      openCancelDialog();
      fireEvent.click(screen.getByTestId("cancel-other-extraordinary"));
      expect(ctaButton("cancel-contract-submit").disabled).toBe(true);
      fireEvent.change(screen.getByRole("textbox"), {
        target: { value: "Provider changed the terms" },
      });
      expect(ctaButton("cancel-contract-submit").disabled).toBe(false);
      fireEvent.click(screen.getByTestId("cancel-contract-back"));
      fireEvent.click(screen.getByTestId("cancel-contract-back"));
      fireEvent.click(screen.getByTestId("billing-plans-cancel-contract"));
      screen.getByTestId("cancel-contract-summary");
      fireEvent.click(screen.getByTestId("cancel-other-extraordinary"));
      expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe(
        "Provider changed the terms",
      );
      expect(terminateMutate).not.toHaveBeenCalled();
    });

    test("a withdrawal is sent without a reason", async () => {
      openCancelDialog();
      fireEvent.click(screen.getByTestId("cancel-other-withdrawal"));
      fireEvent.click(screen.getByTestId("cancel-contract-submit"));
      await waitFor(() => expect(terminateMutate).toHaveBeenCalledTimes(1));
      expect(terminateMutate).toHaveBeenCalledWith({
        declarationType: "withdrawal",
        terminationKind: "ordinary",
      });
    });
  });
});

describe("BillingPlansPanel — providers", () => {
  function proAt(unitAmount: number): BillingPlanView[] {
    const price = { unitAmount, currency: "eur", interval: "month", intervalCount: 1 } as const;
    return [plan({ tier: "pro", price })];
  }
  const stripePlans = proAt(999);
  const paddlePlans = proAt(1990);
  const stripeProvider: BillingProviderView = {
    name: "stripe",
    displayName: "Stripe",
    plans: stripePlans,
  };
  const paddleProvider: BillingProviderView = {
    name: "paddle",
    displayName: "Paddle",
    note: { de: "DE Paddle Hinweis", en: "EN Paddle note" },
    plans: paddlePlans,
  };
  const twoProviders = [stripeProvider, paddleProvider];

  function showProviders(): void {
    show({ plans: stripePlans, providers: twoProviders });
  }

  test("cards show the cheapest price with a prefix when the providers disagree", () => {
    showProviders();
    const card = planCard("plan.pro.label").textContent ?? "";
    expect(card).toContain("billing-foundation.plans.priceFrom");
    expect(card).toContain("€9.99");
  });

  test("cards show the plain price when the providers agree", () => {
    const sameAsStripe: BillingProviderView = { ...paddleProvider, plans: stripePlans };
    show({ plans: stripePlans, providers: [stripeProvider, sameAsStripe] });
    expect(planCard("plan.pro.label").textContent).not.toContain(
      "billing-foundation.plans.priceFrom",
    );
  });

  test("with several providers choose opens the dialog, the first is preselected", () => {
    showProviders();
    clickProCta();
    expect(checkoutMutate).not.toHaveBeenCalled();
    screen.getByTestId("checkout-consent-dialog");
    expect((screen.getByRole("radio", { name: /Stripe/ }) as HTMLInputElement).checked).toBe(true);
    expect(summaryText("checkout-consent-summary")).toContain("€9.99");
    expect(screen.getByRole("radio", { name: /Paddle/ }).closest("label")?.textContent).toContain(
      "EN Paddle note",
    );
  });

  test("the other provider sets price and order, no consent without consumerProtection", async () => {
    showProviders();
    clickProCta();
    fireEvent.click(screen.getByRole("radio", { name: /Paddle/ }));
    expect(summaryText("checkout-consent-summary")).toContain("€19.90");
    const order = ctaButton("checkout-consent-order");
    expect(order.disabled).toBe(false);
    fireEvent.click(order);
    await waitFor(() => expect(checkoutMutate).toHaveBeenCalled());
    expect(checkoutMutate).toHaveBeenCalledWith({ tier: "pro", providerName: "paddle" });
  });

  test("a single provider with a note and no consumerProtection checks out directly", async () => {
    show({ plans: paddlePlans, providers: [paddleProvider] });
    clickProCta();
    await waitFor(() => expect(checkoutMutate).toHaveBeenCalled());
    expect(checkoutMutate).toHaveBeenCalledWith({ tier: "pro", providerName: "paddle" });
  });

  test("a single provider's note shows under the price line in the consent dialog", () => {
    const texts = { earlyPerformance: "a", withdrawalLoss: "b", consentTextVersion: "v" };
    const links = { terms: "/t", withdrawal: "/w", privacy: "/p" };
    show({
      plans: paddlePlans,
      providers: [paddleProvider],
      consumerProtection: {
        consentTexts: { de: texts, en: texts },
        legalLinks: { de: links, en: links },
      },
    });
    clickProCta();
    expect(screen.getByTestId("checkout-consent-note").textContent).toBe("EN Paddle note");
    expect(screen.queryByTestId("checkout-provider-choice")).toBeNull();
  });

  test("without providers no providerName is sent", async () => {
    show();
    clickProCta();
    await waitFor(() => expect(checkoutMutate).toHaveBeenCalled());
    expect(checkoutMutate).toHaveBeenCalledWith({ tier: "pro" });
  });
});

describe("BillingPlansPanel — in-app plan switch", () => {
  const consumerProtection: NonNullable<BillingPlansResult["consumerProtection"]> = {
    consentTexts: {
      de: { earlyPerformance: "DE early", withdrawalLoss: "DE loss", consentTextVersion: "v-de" },
      en: { earlyPerformance: "EN early", withdrawalLoss: "EN loss", consentTextVersion: "v-en" },
    },
    legalLinks: {
      de: { terms: "/agb", withdrawal: "/widerruf", privacy: "/datenschutz" },
      en: { terms: "/terms", withdrawal: "/withdrawal", privacy: "/privacy" },
    },
  };

  const switchOverrides: Partial<BillingPlansResult> = {
    subscription: subscription({ tier: "basic" }),
    plans: [plan({ action: BillingPlanActions.switch })],
  };

  function openSwitchDialog(previewExtras: Partial<PlanSwitchPreview> = {}): void {
    previewState = {
      data: {
        preview: {
          amountDueNow: 667,
          tax: 106,
          currency: "eur",
          credit: 333,
          effectiveAt: "2026-11-01T10:00:00Z",
          ...previewExtras,
        },
        target: {
          tier: "pro",
          unitAmount: 1990,
          currency: "eur",
          interval: "month",
          intervalCount: 1,
        },
      },
      loading: false,
      error: null,
    };
    show({ ...switchOverrides, inAppPlanSwitch: true, consumerProtection });
    clickProCta();
  }

  test("the switch CTA opens the confirm dialog with the preview, no switch-plan yet", () => {
    openSwitchDialog();
    expect(switchMutate).not.toHaveBeenCalled();
    const summary = summaryText("plan-switch-summary");
    expect(summary).toContain("€6.67");
    expect(summary).toContain("€1.06");
    expect(summary).toContain("€3.33");
    expect(summary).toContain("€19.90");
  });

  test("the recurring line shows the provider's gross amount with tax from the preview", () => {
    openSwitchDialog({ recurringAmount: 2368, recurringTax: 378 });
    const summary = summaryText("plan-switch-summary");
    expect(summary).toContain("€23.68");
    expect(summary).toContain("€3.78");
    expect(summary).not.toContain("€19.90");
  });

  test("the recurring line falls back to the catalog price without a provider amount", () => {
    openSwitchDialog();
    expect(summaryText("plan-switch-summary")).toContain("€19.90");
  });

  test("confirm needs both consents, then applies with the consent and shows the banner", async () => {
    switchResult = { isSuccess: true, data: { applied: true } };
    openSwitchDialog();
    const confirm = ctaButton("plan-switch-confirm-order");
    expect(confirm.disabled).toBe(true);
    fireEvent.click(screen.getByLabelText("EN early"));
    expect(confirm.disabled).toBe(true);
    fireEvent.click(screen.getByLabelText("EN loss"));
    expect(confirm.disabled).toBe(false);
    fireEvent.click(confirm);
    await waitFor(() => screen.getByTestId("billing-plans-panel-switch-requested"));
    expect(switchMutate).toHaveBeenCalledWith({
      tier: "pro",
      consent: {
        earlyPerformanceRequested: true,
        withdrawalLossAcknowledged: true,
        consentTextVersion: "v-en",
        locale: "en",
      },
    });
    expect(screen.queryByTestId("plan-switch-confirm-dialog")).toBeNull();
    expect(refetchPlans).toHaveBeenCalledTimes(1);
  });

  test("a hosted-switch provider still calls switch-plan right away", async () => {
    show(switchOverrides);
    clickProCta();
    await waitFor(() => expect(switchMutate).toHaveBeenCalledWith({ tier: "pro" }));
    expect(screen.queryByTestId("plan-switch-confirm-dialog")).toBeNull();
  });
});
