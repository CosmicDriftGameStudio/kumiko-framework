import type { BootRuleTable } from "@cosmicdrift/kumiko-framework/engine";

export const LIFECYCLE_MAILS_BOOT_RULES = {
  unknownNotificationType: {
    id: "lifecycle-mails/unknown-notification-type",
    summary: "Every step's notificationType is registered by a mounted feature.",
    fix: "Register the type with r.notification in an app feature, or correct the qualified name in the step.",
  },
} as const satisfies BootRuleTable;
