import type { BootRuleTable } from "./boot-rule.ts";

export const CARD_ROLES_RULES = {
  cardTitleMultiple: {
    id: "list/card-title-multiple",
    summary: "A list marks at most one column cardTitle.",
    fix: "Keep cardTitle on one column.",
  },
  cardTimeMultiple: {
    id: "list/card-time-multiple",
    summary: "A list marks at most one column cardTime.",
    fix: "Keep cardTime on one column.",
  },
  cardTimeOnTitleOrBadge: {
    id: "list/card-time-on-title-or-badge",
    summary:
      "A cardTime column is neither the cardTitle nor a cardBadge column, or the card has no time role.",
    fix: "Move cardTime to its own column.",
  },
} as const satisfies BootRuleTable;
