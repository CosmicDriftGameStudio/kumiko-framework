import type { ListColumnSpec } from "@cosmicdrift/kumiko-types/screen";
import { normalizeListColumn } from "../screen-helpers.ts";
import { bootRuleError } from "./boot-rule.ts";
import { CARD_ROLES_RULES } from "./card-roles-rules.ts";

// cardColumnRoles drops a time column that is also the title or status column, and takes the
// first of several title columns; reject the declarations that would silently lose a role.
export function validateCardRoleColumns(where: string, columns: readonly ListColumnSpec[]): void {
  const normalized = columns.map(normalizeListColumn);
  const titles = normalized.filter((col) => col.cardTitle === true);
  if (titles.length > 1) {
    throw bootRuleError(CARD_ROLES_RULES.cardTitleMultiple, {
      message: `${where} marks ${titles.length} columns cardTitle (${titles.map((c) => c.field).join(", ")}) — keep it on one.`,
    });
  }
  const times = normalized.filter((col) => col.cardTime === true);
  if (times.length > 1) {
    throw bootRuleError(CARD_ROLES_RULES.cardTimeMultiple, {
      message: `${where} marks ${times.length} columns cardTime (${times.map((c) => c.field).join(", ")}) — keep it on one.`,
    });
  }
  const clash = times.find((col) => col.cardTitle === true || col.cardBadge === true);
  if (clash !== undefined) {
    throw bootRuleError(CARD_ROLES_RULES.cardTimeOnTitleOrBadge, {
      message: `${where} column "${clash.field}" sets cardTime together with cardTitle or cardBadge — the card then has no time role. Give the time its own column.`,
    });
  }
}
