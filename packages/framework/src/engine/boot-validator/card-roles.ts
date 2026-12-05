import type { ListColumnSpec } from "@cosmicdrift/kumiko-types/screen";
import { normalizeListColumn } from "../screen-helpers.ts";
import { bootRuleError } from "./boot-rule.ts";
import { CARD_ROLES_RULES } from "./card-roles-rules.ts";

// cardColumnRoles drops a time column that is also the title, status or lead column, never
// shows a hideOnNarrow column, and takes the first of several title columns; reject the
// declarations that would silently lose a role. Not covered: a cardTitle/cardTime on an image
// column and a cardTime on an implicit status select, both depend on the entity field type.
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
  const hiddenTitle = titles.find((col) => col.hideOnNarrow === true);
  if (hiddenTitle !== undefined) {
    throw bootRuleError(CARD_ROLES_RULES.cardTitleHiddenOnNarrow, {
      message: `${where} column "${hiddenTitle.field}" sets cardTitle together with hideOnNarrow — the card drops the column, so it is no title. Remove one of them.`,
    });
  }
  const hiddenTime = times.find((col) => col.hideOnNarrow === true);
  if (hiddenTime !== undefined) {
    throw bootRuleError(CARD_ROLES_RULES.cardTimeHiddenOnNarrow, {
      message: `${where} column "${hiddenTime.field}" sets cardTime together with hideOnNarrow — the card drops the column, so it has no time role. Remove one of them.`,
    });
  }
  const clash = times.find(
    (col) =>
      col.cardTitle === true ||
      col.cardBadge === true ||
      col.hint !== undefined ||
      col.emphasis === true,
  );
  if (clash !== undefined) {
    throw bootRuleError(CARD_ROLES_RULES.cardTimeOnOtherRole, {
      message: `${where} column "${clash.field}" sets cardTime together with cardTitle, cardBadge, hint or emphasis — the card then has no time role. Give the time its own column.`,
    });
  }
}
