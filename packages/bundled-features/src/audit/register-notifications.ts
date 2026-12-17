import type { FeatureRegistrar } from "@cosmicdrift/kumiko-framework/engine";
import { tokenAlertTemplate } from "./token-alerts.ts";

const ONE_DAY_MINUTES = 24 * 60;

export function registerAuditNotifications(r: FeatureRegistrar<"audit">): void {
  r.notification({
    name: "token-alert",
    catalog: {
      kind: "notice",
      category: "token-alerts",
      channels: { inApp: "on" },
      timeToLiveMinutes: ONE_DAY_MINUTES,
    },
    templates: {
      inApp: tokenAlertTemplate,
    },
  });
}
