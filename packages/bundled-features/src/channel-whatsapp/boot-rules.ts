import type { BootRuleTable } from "@cosmicdrift/kumiko-framework/engine";

export const CHANNEL_WHATSAPP_BOOT_RULES = {
  catalogWhatsappNeedsTemplate: {
    id: "channel-whatsapp/catalog-whatsapp-needs-template",
    summary:
      "A notification with a catalog entry that allows the whatsapp channel declares templates.whatsapp.",
    fix: "Add templates.whatsapp returning { template: { name, language, parameters? } } with the name of a template Meta approved.",
  },
} as const satisfies BootRuleTable;
