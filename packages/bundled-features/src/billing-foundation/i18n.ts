import { handlerTranslationKeys } from "@cosmicdrift/kumiko-framework/engine";

// English-only, per convention (see cap-overview/i18n.ts) — de/es coverage
// lives exclusively in the locale-de/locale-es packages' harvested
// strings.ts, not inline here.
type LocalizedString = { readonly en: string };

export const BILLING_FOUNDATION_I18N: Readonly<Record<string, LocalizedString>> = {
  "billing-foundation:feature.label": { en: "Billing" },
  "billing-foundation:notify.contract-confirmation.label": { en: "Contract confirmation" },
  "billing-foundation:notify.contract-termination-receipt.label": { en: "Termination receipt" },
  "billing-foundation:notify.contract-termination-operator-notice.label": {
    en: "Termination notice to operator",
  },
  "screen:billing-plans.title": { en: "Billing" },
  "billing-foundation.plans.heading": { en: "Plans" },
  "billing-foundation.subscription.freeNote": {
    en: "It is free and has no end date. There is no subscription and nothing is charged.",
  },
  "billing-foundation.subscription.changePlan": { en: "Change plan" },
  "billing-foundation.subscription.current": { en: "You are on the {plan} plan." },
  "billing-foundation.subscription.nextCharge": { en: "The next charge is {amount} on {date}." },
  "billing-foundation.subscription.paymentMethod": { en: "Payment method" },
  "billing-foundation.subscription.paymentMethodCard": { en: "{brand}, ends in {last4}" },
  "billing-foundation.subscription.change": { en: "Change" },
  "billing-foundation.subscription.changePaymentMethod": { en: "Change payment method" },
  "billing-foundation.subscription.invoices": { en: "Invoices" },
  "billing-foundation.subscription.lastInvoice": { en: "Last one on {date}" },
  "billing-foundation.subscription.openInvoice": { en: "From {date}, still open" },
  "billing-foundation.subscription.view": { en: "View" },
  "billing-foundation.subscription.cancel": { en: "Cancel" },
  "billing-foundation.subscription.cancelAt": { en: "As of {date}" },
  "billing-foundation.subscription.cancelAtThenFree": {
    en: "As of {date}. After that the free {plan} plan applies.",
  },
  "billing-foundation.subscription.keepsRunning": { en: "Your {plan} plan keeps running." },
  "billing-foundation.subscription.cancellationReceived": {
    en: "We received your cancellation on {date}.",
  },
  "billing-foundation.subscription.unchangedUntilEnd": {
    en: "Until then everything stays as it is, and nothing more is charged.",
  },
  "billing-foundation.subscription.switchAfterWithdraw": {
    en: "Take back your cancellation first, then you can change the plan.",
  },
  "billing-foundation.subscription.endedOn": { en: "Your subscription ended on {date}." },
  "billing-foundation.subscription.nowPlan": {
    en: "The {plan} plan applies now, nothing more is charged.",
  },
  "billing-foundation.subscription.bookAgain": { en: "Book {plan} again" },
  "billing-foundation.subscription.paymentOpen": { en: "{amount} from {date} is open." },
  "billing-foundation.subscription.paymentFix": {
    en: "Change the payment method so your {plan} plan keeps running.",
  },
  "billing-foundation.plans.billingDisabled": {
    en: "Booking and switching plans is not possible right now.",
  },
  "billing-foundation.plans.billingDisabledReason": {
    en: "This is on our side: we have switched off payment for now. The other plans appear here again as soon as booking works.",
  },
  "billing-foundation.gate.current": { en: "Your plan" },
  "billing-foundation.gate.required": { en: "Needed" },
  "billing-foundation.gate.requiredWithPrice": { en: "{plan}, {price}" },
  "billing-foundation.gate.view": { en: "View the {plan} plan" },
  "billing-foundation.gate.askAdmin": { en: "An admin can change the plan." },
  "billing-foundation.plans.nativeHint": { en: "You manage your plan and billing on the web." },
  "billing-foundation.plans.currentPlan": { en: "Current plan" },
  "billing-foundation.plans.perInterval.day": { en: "/ day" },
  "billing-foundation.plans.perInterval.week": { en: "/ week" },
  "billing-foundation.plans.perInterval.month": { en: "/ month" },
  "billing-foundation.plans.perInterval.year": { en: "/ year" },
  "billing-foundation.plans.everyInterval.day": { en: "every {count} days" },
  "billing-foundation.plans.everyInterval.week": { en: "every {count} weeks" },
  "billing-foundation.plans.everyInterval.month": { en: "every {count} months" },
  "billing-foundation.plans.everyInterval.year": { en: "every {count} years" },
  "billing-foundation.plans.choose": { en: "Choose {plan}" },
  "billing-foundation.plans.switch": { en: "Switch to {plan}" },
  "billing-foundation.plans.planSwitchRequested": {
    en: "Plan switch requested. It becomes active once the payment is confirmed.",
  },
  "billing-foundation.planSwitch.title": { en: "Confirm plan switch" },
  "billing-foundation.planSwitch.summary": { en: "{from} to {to}" },
  "billing-foundation.planSwitch.dueNow": { en: "Due now: {amount}" },
  "billing-foundation.planSwitch.includesTax": { en: "including {tax} VAT" },
  "billing-foundation.planSwitch.credit": { en: "Credit for the unused time: {amount}" },
  "billing-foundation.planSwitch.recurring": { en: "New recurring price: {amount}" },
  "billing-foundation.planSwitch.effective": { en: "Effective immediately" },
  "billing-foundation.planSwitch.pendingNote": {
    en: "The switch becomes active after payment confirmation.",
  },
  "billing-foundation.planSwitch.order": { en: "Switch with obligation to pay" },
  "billing-foundation.plans.reactivate": { en: "Take back cancellation" },
  "billing-foundation.plans.cancelScheduled": { en: "Your {plan} plan ends on {date}." },
  "billing-foundation.plans.paymentPending": {
    en: "Payment is still being completed.",
  },
  "billing-foundation.plans.pastDue": { en: "Your last payment failed." },
  "billing-foundation.plans.priceUnavailable": { en: "Price not available" },
  "billing-foundation.plans.purchaseNotAllowed": {
    en: "Only administrators can change the plan.",
  },
  "billing-foundation.plans.subscriptionPending": {
    en: "Your plan change is being processed.",
  },
  "billing-foundation.plans.blockedByStockCap": {
    en: "You use {used} {label}, this plan allows {limit}.",
  },
  "billing-foundation.plans.overLimit": {
    en: "Your usage exceeds the limits of your current plan. Adding more is blocked until you reduce it or switch to a larger plan.",
  },
  "billing-foundation.consent.title": { en: "Review your order" },
  "billing-foundation.consent.cancelAnytime": {
    en: "You can cancel at any time, effective at the end of the current period.",
  },
  "billing-foundation.consent.renews.day": { en: "Renews every day until cancelled." },
  "billing-foundation.consent.renews.week": { en: "Renews every week until cancelled." },
  "billing-foundation.consent.renews.month": { en: "Renews every month until cancelled." },
  "billing-foundation.consent.renews.year": { en: "Renews every year until cancelled." },
  "billing-foundation.consent.renewsEvery.day": {
    en: "Renews every {count} days until cancelled.",
  },
  "billing-foundation.consent.renewsEvery.week": {
    en: "Renews every {count} weeks until cancelled.",
  },
  "billing-foundation.consent.renewsEvery.month": {
    en: "Renews every {count} months until cancelled.",
  },
  "billing-foundation.consent.renewsEvery.year": {
    en: "Renews every {count} years until cancelled.",
  },
  "billing-foundation.consent.link.terms": { en: "Terms" },
  "billing-foundation.consent.link.withdrawal": { en: "Withdrawal policy" },
  "billing-foundation.consent.link.privacy": { en: "Privacy policy" },
  "billing-foundation.consent.link.refund": { en: "Refund policy" },
  "billing-foundation.consent.order": { en: "Order with obligation to pay" },
  "billing-foundation.plans.priceFrom": { en: "from" },
  "billing-foundation.consent.chooseProvider": { en: "Payment provider" },
  "billing-foundation.consent.back": { en: "Back" },
  "billing-foundation.consent.checkBoxesFirst": { en: "Tick all boxes first." },
  "billing-foundation.consent.nextStepsHeading": { en: "What happens after you click" },
  "billing-foundation.consent.step.paymentDetails": {
    en: "You enter your payment method with the payment provider.",
  },
  "billing-foundation.consent.step.chargeNow": {
    en: "The first payment is taken right away, then at the start of each new period.",
  },
  "billing-foundation.consent.step.chargeLater": {
    en: "Nothing is charged today. The first payment is taken from {date}.",
  },
  "billing-foundation.consent.step.planApplies": {
    en: "The {plan} plan applies once your order is confirmed. You find your invoices under billing.",
  },
  "billing-foundation.cancel.open": { en: "Cancel contract here" },
  "billing-foundation.cancel.title": { en: "Cancel contract" },
  "billing-foundation.cancel.declaration.termination": { en: "Termination" },
  "billing-foundation.cancel.declaration.withdrawal": { en: "Withdrawal" },
  "billing-foundation.cancel.withdrawalHint": {
    en: "A withdrawal is only possible within the statutory withdrawal period.",
  },
  "billing-foundation.cancel.kind.ordinary": { en: "Ordinary" },
  "billing-foundation.cancel.kind.extraordinary": { en: "Extraordinary (for cause)" },
  "billing-foundation.cancel.reason": { en: "Reason" },
  "billing-foundation.cancel.back": { en: "Back" },
  "billing-foundation.cancel.endsOn": { en: "Your {plan} plan then ends on {date}." },
  "billing-foundation.cancel.otherOptions": { en: "Want something else?" },
  "billing-foundation.cancel.extraordinaryHint": {
    en: "You state the reason. We confirm by email when it takes effect.",
  },
  "billing-foundation.cancel.reasonMissing": { en: "Write the reason first." },
  "billing-foundation.cancel.onlyThisClick": {
    en: "Nothing is sent before this click. You get a confirmation by email.",
  },
  "billing-foundation.cancel.close": { en: "Close" },
  "billing-foundation.cancel.submit": { en: "Cancel now" },
  "billing-foundation.cancel.receivedAt": { en: "We received your declaration on {date}." },
  "billing-foundation.cancel.effectiveAt": { en: "It takes effect on {date}." },
  "billing-foundation.cancel.effectiveUnknown": {
    en: "We will confirm the effective date by email.",
  },
  "billing-foundation.cancel.reference": { en: "Reference number: {reference}" },
  "billing-foundation.cancel.emailConfirmation": {
    en: "You will receive a confirmation by email.",
  },
  "billing-foundation.errors.redirectOriginNotAllowed": {
    en: "This redirect URL is not allowed for this app.",
  },
  "billing-foundation.errors.providerCustomerUnknown": {
    en: "The billing account for this subscription no longer exists. Subscribe again to continue.",
  },
  "billing-foundation.errors.providerHasNoPriceCatalog": {
    en: "This provider has no known prices configured.",
  },
  "billing-foundation.errors.unknownPrice": { en: "This price is not recognized." },
  "billing-foundation.errors.foreignProviderCustomer": {
    en: "This customer account does not belong to your tenant.",
  },
  "billing-foundation.errors.subscriptionExists": {
    en: "This tenant already has an active subscription. Switch plans instead.",
  },
  "billing-foundation.errors.noActiveSubscription": {
    en: "This tenant has no active subscription to switch.",
  },
  "billing-foundation.errors.cancellationScheduled": {
    en: "This subscription is scheduled to end. Take back the cancellation before switching plans.",
  },
  "billing-foundation.errors.alreadyOnPlan": { en: "This tenant is already on that plan." },
  "billing-foundation.errors.planSwitchPending": {
    en: "A plan switch is already being processed. Wait a moment for it to complete.",
  },
  "billing-foundation.errors.planSwitchWithQuantities": {
    en: "Switching plans with booked add-on positions is not available online. Please contact support.",
  },
  "billing-foundation.errors.planSwitchNotSupported": {
    en: "This provider does not support switching plans.",
  },
  "billing-foundation.errors.planTiersShareProduct": {
    en: "Each plan needs its own Stripe product. Contact support.",
  },
  "billing-foundation.errors.providerMismatch": {
    en: "This tenant's subscription is on a different provider than the plan catalog. Contact support to migrate.",
  },
  "billing-foundation.errors.providerNotOffered": {
    en: "This payment provider is not available right now.",
  },
  "billing-foundation.errors.providerRequired": {
    en: "Choose a payment provider to continue.",
  },
  "billing-foundation.errors.priceUnavailable": {
    en: "This plan's price is temporarily unavailable.",
  },
  "billing-foundation.errors.planDoesNotFit": {
    en: "You use {used} {label}, this plan allows {limit}.",
  },
  "billing-foundation.errors.consentRequired": {
    en: "Confirm both consent boxes before you continue.",
  },
  "billing-foundation.errors.consentTextOutdated": {
    en: "The consent text has changed. Reload the page and confirm again.",
  },
  "billing-foundation.errors.termsUnavailable": {
    en: "The terms are temporarily unavailable. Please try again later.",
  },
};

export const BILLING_FOUNDATION_HANDLER_I18N = handlerTranslationKeys("billing-foundation", {
  writes: {
    "create-checkout-session": {
      title: { en: "Start checkout" },
      fields: {
        providerName: { en: "Payment provider" },
        priceId: { en: "Price" },
        lineItems: { en: "Line items" },
        automaticTax: { en: "Automatic tax" },
        successUrl: { en: "Success page" },
        cancelUrl: { en: "Cancel page" },
        providerCustomerId: { en: "Provider customer" },
        mode: { en: "Mode" },
        consent: { en: "Consent" },
      },
    },
    "request-contract-termination": {
      title: { en: "Declare contract termination" },
      fields: {
        declarationType: { en: "Declaration" },
        terminationKind: { en: "Termination type" },
        reason: { en: "Reason" },
        name: { en: "Name" },
        email: { en: "Email" },
        customerReference: { en: "Customer reference" },
        contractReference: { en: "Contract" },
        locale: { en: "Language" },
      },
    },
    "revoke-contract-termination": {
      title: { en: "Revoke contract termination" },
      fields: {
        requestId: { en: "Request" },
        token: { en: "Token" },
        tenantId: { en: "Account" },
        preview: { en: "Preview only" },
      },
    },
    "terminate-contract": {
      title: { en: "Terminate contract" },
      fields: {
        declarationType: { en: "Declaration" },
        terminationKind: { en: "Termination type" },
        reason: { en: "Reason" },
      },
    },
    "create-portal-session": { title: { en: "Open billing portal" } },
    "start-plan-checkout": {
      title: { en: "Start plan checkout" },
      fields: {
        tier: { en: "Plan" },
        providerName: { en: "Payment provider" },
        consent: { en: "Consent" },
      },
    },
    "switch-plan": {
      title: { en: "Switch plan" },
      fields: { tier: { en: "Plan" }, consent: { en: "Consent" } },
    },
  },
});
