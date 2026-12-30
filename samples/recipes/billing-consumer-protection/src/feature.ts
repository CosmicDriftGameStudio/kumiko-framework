import {
  createBillingFoundationFeature,
  createContractTerminationRoutes,
  createSubscriptionWebhookRoute,
} from "@cosmicdrift/kumiko-bundled-features/billing-foundation";

export const billingFeature = createBillingFoundationFeature({
  baseUrl: "https://app.example.com",
  catalog: {
    plans: ["pro"],
    tierLabelKey: (tier) => `plan.${tier}.label`,
    benefits: (tier) => [{ labelKey: `plan.${tier}.benefit.core` }],
    resolveCurrentTier: async () => "free",
    viewRoles: ["TenantAdmin"],
    successPath: "/billing/success",
    cancelPath: "/billing/cancel",
  },
  consumerProtection: {
    termsTextBlock: "billing-terms",
    vatNote: { de: "Preise inkl. USt.", en: "Prices include VAT." },
    operatorEmail: "billing@example.com",
    legalLinks: { terms: "/legal/terms", withdrawal: "/legal/withdrawal", privacy: "/legal/privacy" },
    // #region provider-texts
    providerTexts: {
      paddle: {
        checkoutNote: {
          de: "Vertragspartner ist Paddle.",
          en: "Your contract partner is Paddle.",
        },
        vatNote: { de: "Paddle weist die Umsatzsteuer aus.", en: "Paddle charges the VAT." },
      },
    },
    // #endregion provider-texts
  },
});

export const billingRoutes = [
  createSubscriptionWebhookRoute(),
  ...createContractTerminationRoutes(),
];
