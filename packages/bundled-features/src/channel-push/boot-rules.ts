import type { BootRuleTable } from "@cosmicdrift/kumiko-framework/engine";

export const CHANNEL_PUSH_BOOT_RULES = {
  catalogPushNeedsTemplate: {
    id: "channel-push/catalog-push-needs-template",
    summary:
      "A notification with a catalog entry that allows the push channel declares templates.push.",
    fix: "Add templates.push with a short text that carries no names, amounts or bank data: the general title would show on the lock screen.",
  },
} as const satisfies BootRuleTable;
