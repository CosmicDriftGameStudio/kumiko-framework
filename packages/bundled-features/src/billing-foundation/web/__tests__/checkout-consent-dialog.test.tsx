import { describe, expect, mock, test } from "bun:test";
import {
  createStaticLocaleResolver,
  kumikoDefaultTranslations,
  LocaleProvider,
  PrimitivesProvider,
} from "@cosmicdrift/kumiko-renderer";
import { defaultPrimitives } from "@cosmicdrift/kumiko-renderer/web";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import type { BillingPlansResult } from "../../types.ts";
import { CheckoutConsentDialog, type CheckoutConsentPayload } from "../checkout-consent-dialog.tsx";

const consumerProtection: NonNullable<BillingPlansResult["consumerProtection"]> = {
  consentTexts: {
    de: { earlyPerformance: "DE early", withdrawalLoss: "DE loss", consentTextVersion: "v-de" },
    en: { earlyPerformance: "EN early", withdrawalLoss: "EN loss", consentTextVersion: "v-en" },
  },
  legalLinks: {
    de: { terms: "/legal/agb", withdrawal: "/legal/widerruf", privacy: "/datenschutz" },
    en: { terms: "/legal/terms", withdrawal: "/legal/withdrawal", privacy: "/privacy" },
  },
};

function Wrapper({ children }: { readonly children: ReactNode }): ReactNode {
  return (
    <LocaleProvider
      resolver={createStaticLocaleResolver({ locale: "en" })}
      fallbackBundles={[kumikoDefaultTranslations]}
    >
      <PrimitivesProvider value={defaultPrimitives}>{children}</PrimitivesProvider>
    </LocaleProvider>
  );
}

describe("CheckoutConsentDialog for a charge without redirect", () => {
  test("passes the consent payload to onOrder and calls onOrdered after success, with no url in the answer", async () => {
    const onOrder = mock(async (_consent: CheckoutConsentPayload | undefined) => ({
      isSuccess: true as const,
      data: { consentId: "c-1" },
    }));
    const onOrdered = mock(() => {});
    render(
      <Wrapper>
        <CheckoutConsentDialog
          open
          onOpenChange={() => {}}
          planName="Additional app"
          price={{ amount: "$5.00" }}
          consumerProtection={consumerProtection}
          onOrder={onOrder}
          onOrdered={onOrdered}
          onConsentTextOutdated={() => {}}
        />
      </Wrapper>,
    );

    fireEvent.click(screen.getByLabelText("EN early"));
    fireEvent.click(screen.getByLabelText("EN loss"));
    fireEvent.click(screen.getByTestId("checkout-consent-order"));

    await waitFor(() => expect(onOrdered).toHaveBeenCalledTimes(1));
    expect(onOrder).toHaveBeenCalledWith({
      earlyPerformanceRequested: true,
      withdrawalLossAcknowledged: true,
      consentTextVersion: "v-en",
      locale: "en",
    });
  });

  test("clears both consent boxes after a successful charge, so a second charge needs a fresh consent", async () => {
    const onOrder = mock(async (_consent: CheckoutConsentPayload | undefined) => ({
      isSuccess: true as const,
      data: { consentId: "c-1" },
    }));
    const onOrdered = mock(() => {});
    render(
      <Wrapper>
        <CheckoutConsentDialog
          open
          onOpenChange={() => {}}
          planName="Additional app"
          price={{ amount: "$5.00" }}
          consumerProtection={consumerProtection}
          onOrder={onOrder}
          onOrdered={onOrdered}
          onConsentTextOutdated={() => {}}
        />
      </Wrapper>,
    );

    fireEvent.click(screen.getByLabelText("EN early"));
    fireEvent.click(screen.getByLabelText("EN loss"));
    fireEvent.click(screen.getByTestId("checkout-consent-order"));
    await waitFor(() => expect(onOrdered).toHaveBeenCalledTimes(1));

    expect(screen.getByLabelText("EN early").getAttribute("aria-checked")).toBe("false");
    expect(screen.getByLabelText("EN loss").getAttribute("aria-checked")).toBe("false");
    expect((screen.getByTestId("checkout-consent-order") as HTMLButtonElement).disabled).toBe(true);
  });
});
