import type { BootRuleTable } from "@cosmicdrift/kumiko-framework/engine";

export const LIFECYCLE_MAILS_BOOT_RULES = {
  unknownNotificationType: {
    id: "lifecycle-mails/unknown-notification-type",
    summary:
      "The notificationType of every step and announcement is registered by a mounted feature.",
    fix: "Register the type with r.notification in an app feature, or correct the qualified name.",
  },
  announcementRequiresOptIn: {
    id: "lifecycle-mails/announcement-requires-opt-in",
    summary: "An announcement's notificationType does not carry requiresOptIn.",
    fix: "Announcements are contract and service notices for every customer: drop requiresOptIn, or send marketing as a step of the series.",
  },
  announcementUnsubscribable: {
    id: "lifecycle-mails/announcement-unsubscribable",
    summary: "An announcement's notificationType does not carry unsubscribe.",
    fix: "Announcements are contract and service notices that an unsubscribe must not hold back: drop unsubscribe from the type, or send marketing as a step of the series.",
  },
} as const satisfies BootRuleTable;
