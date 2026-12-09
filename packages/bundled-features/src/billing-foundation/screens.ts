import type { DashboardCustomPanel, ScreenDefinition } from "@cosmicdrift/kumiko-framework/engine";
import { BILLING_PLANS_PANEL_COMPONENT, BILLING_PLANS_SCREEN_ID } from "./web/constants.ts";

/** The billing-plans panel, meant to be dropped into an app's own dashboard
 *  screen alongside its own panels — not just the dormant single-panel
 *  screen below. */
export function billingPlansPanel(
  options: Pick<DashboardCustomPanel, "visibleWhen"> = {},
): DashboardCustomPanel {
  return {
    kind: "custom",
    id: "billing-plans",
    ...(options.visibleWhen !== undefined && { visibleWhen: options.visibleWhen }),
    component: {
      react: { __component: BILLING_PLANS_PANEL_COMPONENT },
      native: { hint: "billing-foundation.plans.nativeHint" },
    },
  };
}

/** Dormant dashboard wrapping just the billing-plans panel — apps that
 *  don't compose their own dashboard can nav straight to this screen. */
export function createBillingPlansScreen(viewRoles: readonly string[]): ScreenDefinition {
  return {
    id: BILLING_PLANS_SCREEN_ID,
    type: "dashboard",
    panels: [billingPlansPanel()],
    access: { roles: viewRoles },
    dormant: true,
  };
}
