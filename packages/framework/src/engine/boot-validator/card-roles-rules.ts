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
  cardTitleHiddenOnNarrow: {
    id: "list/card-title-hidden-on-narrow",
    summary: "A cardTitle column is not hideOnNarrow, or the card drops it and has no such title.",
    fix: "Remove hideOnNarrow or cardTitle.",
  },
  cardTimeHiddenOnNarrow: {
    id: "list/card-time-hidden-on-narrow",
    summary: "A cardTime column is not hideOnNarrow, or the card drops it and has no time role.",
    fix: "Remove hideOnNarrow or cardTime.",
  },
  cardTimeOnOtherRole: {
    id: "list/card-time-on-other-role",
    summary:
      "A cardTime column is not also the card title, status badge or lead (hint, emphasis), or the card has no time role.",
    fix: "Move cardTime to its own column.",
  },
} as const satisfies BootRuleTable;
