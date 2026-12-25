import type {
  EntityDefinition,
  EntityListScreenDefinition,
  ListColumnHint,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { normalizeListColumn } from "@cosmicdrift/kumiko-framework/ui-types";
import type { ListColumnHintViewModel, ListColumnViewModel, Translate } from "../headless/index.ts";

const HINT_EMPTY_LABEL_KEY = "kumiko.list.hint.empty";
const HINT_REASON_LABEL_KEY = "kumiko.list.hint.reason";

/** The hint's tone falls back to the list's `rowToneField`. */
export function hintViewModel(
  hint: ListColumnHint,
  rowToneField: string | undefined,
  translate: Translate,
): ListColumnHintViewModel {
  const toneField = hint.toneField ?? rowToneField;
  return {
    emptyLabel: translate(hint.emptyLabel ?? HINT_EMPTY_LABEL_KEY),
    reasonLabel: translate(HINT_REASON_LABEL_KEY),
    ...(hint.reasonField !== undefined && { reasonField: hint.reasonField }),
    ...(hint.reasonOpenField !== undefined && { reasonOpenField: hint.reasonOpenField }),
    ...(hint.reasonTitleField !== undefined && { reasonTitleField: hint.reasonTitleField }),
    ...(hint.detailField !== undefined && { detailField: hint.detailField }),
    ...(hint.detailPlacement !== undefined && { detailPlacement: hint.detailPlacement }),
    ...(hint.narrowDetailField !== undefined && { narrowDetailField: hint.narrowDetailField }),
    ...(hint.narrowField !== undefined && { narrowField: hint.narrowField }),
    ...(hint.plainSentence === true && { plainSentence: true }),
    ...(toneField !== undefined && { toneField }),
  };
}

// Only "badge" and "due" are drawn by list tables; "button" is boot-rejected there (a row button is a rowAction) and "bar"/"datetime" are dashboard-only.
export function withDisplayColumns(
  columns: readonly ListColumnViewModel[],
  screen: EntityListScreenDefinition,
): readonly ListColumnViewModel[] {
  const specs = new Map(
    screen.columns.map((spec) => {
      const column = normalizeListColumn(spec);
      return [column.field, column] as const;
    }),
  );
  return columns.map((col) => {
    const spec = specs.get(col.field);
    if (spec?.display === "due") return { ...col, display: spec.display };
    if (spec?.display !== "badge") return col;
    return {
      ...col,
      display: spec.display,
      ...(spec.badgeToneField !== undefined && { badgeToneField: spec.badgeToneField }),
      ...(spec.badgeDot !== undefined && { badgeDot: spec.badgeDot }),
      ...(spec.badgeDetailField !== undefined && { badgeDetailField: spec.badgeDetailField }),
    };
  });
}

// The icon rides along with the pill step: both are optional row-field decorations of a cell.
function withIconColumns(
  columns: readonly ListColumnViewModel[],
  screen: EntityListScreenDefinition,
): readonly ListColumnViewModel[] {
  const specs = new Map(
    screen.columns.map((spec) => [normalizeListColumn(spec).field, normalizeListColumn(spec)]),
  );
  return columns.map((col) => {
    const spec = specs.get(col.field);
    if (spec?.iconField === undefined) return col;
    return {
      ...col,
      iconField: spec.iconField,
      ...(spec.iconToneField !== undefined && { iconToneField: spec.iconToneField }),
    };
  });
}

export function withPillColumns(
  columns: readonly ListColumnViewModel[],
  screen: EntityListScreenDefinition,
): readonly ListColumnViewModel[] {
  const specs = new Map(
    screen.columns.map((spec) => [normalizeListColumn(spec).field, normalizeListColumn(spec)]),
  );
  return withIconColumns(
    columns.map((col) => {
      const spec = specs.get(col.field);
      if (spec?.pillField === undefined) return col;
      return {
        ...col,
        pillField: spec.pillField,
        ...(spec.pillToneField !== undefined && { pillToneField: spec.pillToneField }),
      };
    }),
    screen,
  );
}

export function withEmptyPlaceholderColumns(
  columns: readonly ListColumnViewModel[],
  screen: EntityListScreenDefinition,
): readonly ListColumnViewModel[] {
  const placeholders = new Map<string, string | false>(
    screen.columns.flatMap((spec): [string, string | false][] => {
      const column = normalizeListColumn(spec);
      return column.emptyPlaceholder === undefined ? [] : [[column.field, column.emptyPlaceholder]];
    }),
  );
  if (placeholders.size === 0) return columns;
  return columns.map((col) => {
    const emptyPlaceholder = placeholders.get(col.field);
    return emptyPlaceholder === undefined ? col : { ...col, emptyPlaceholder };
  });
}

function cardRoleFlagsOf(
  spec: ReturnType<typeof normalizeListColumn>,
): Pick<ListColumnViewModel, "cardTime" | "cardAvatar" | "cardSymbol"> {
  const { cardTime, cardAvatar, cardSymbol } = spec;
  return {
    ...(cardTime !== undefined && { cardTime }),
    ...(cardAvatar !== undefined && { cardAvatar }),
    ...(cardSymbol !== undefined && { cardSymbol }),
  };
}

export function withCellStyleColumns(
  columns: readonly ListColumnViewModel[],
  screen: EntityListScreenDefinition,
): readonly ListColumnViewModel[] {
  const specs = new Map(
    screen.columns.map((spec) => [normalizeListColumn(spec).field, normalizeListColumn(spec)]),
  );
  return columns.map((col) => {
    const spec = specs.get(col.field);
    if (spec === undefined) return col;
    const {
      ellipsis,
      copyable,
      concealed,
      multiline,
      cardAbove,
      cardLabel,
      emphasis,
      dateOnlyAfterDays,
      tone,
      cardBadge,
      cardTitle,
    } = spec;
    return {
      ...col,
      ...(ellipsis !== undefined && { ellipsis }),
      ...(copyable !== undefined && { copyable }),
      ...(concealed !== undefined && { concealed }),
      ...(multiline !== undefined && { multiline }),
      ...(cardAbove !== undefined && { cardAbove }),
      ...(cardLabel !== undefined && { cardLabel }),
      ...(emphasis !== undefined && { emphasis }),
      ...(dateOnlyAfterDays !== undefined && { dateOnlyAfterDays }),
      ...(tone !== undefined && { tone }),
      ...(cardBadge !== undefined && { cardBadge }),
      ...(cardTitle !== undefined && { cardTitle }),
      ...cardRoleFlagsOf(spec),
    };
  });
}

export function withNarrowOnlyColumns(
  columns: readonly ListColumnViewModel[],
  screen: EntityListScreenDefinition,
): readonly ListColumnViewModel[] {
  const narrowOnly = new Set(
    screen.columns.flatMap((spec) => {
      const column = normalizeListColumn(spec);
      return column.showOnNarrowOnly === true ? [column.field] : [];
    }),
  );
  if (narrowOnly.size === 0) return columns;
  return columns.map((col) =>
    narrowOnly.has(col.field) ? { ...col, showOnNarrowOnly: true } : col,
  );
}

export function withNarrowInlineColumns(
  columns: readonly ListColumnViewModel[],
  screen: EntityListScreenDefinition,
): readonly ListColumnViewModel[] {
  const inline = new Set(
    screen.columns.flatMap((spec) => {
      const column = normalizeListColumn(spec);
      return column.narrowInline === true ? [column.field] : [];
    }),
  );
  if (inline.size === 0) return columns;
  return columns.map((col) => (inline.has(col.field) ? { ...col, narrowInline: true } : col));
}

// The hint cell owns its rendering: DataTableCell ignores the column's renderer and links once a hint is set.
export function withHintColumns(
  columns: readonly ListColumnViewModel[],
  screen: EntityListScreenDefinition,
  translate: Translate,
  fields: EntityDefinition["fields"],
): readonly ListColumnViewModel[] {
  const isLongText = (field: string | undefined) =>
    field !== undefined && fields[field]?.type === "longText";
  const hints = new Map<string, NonNullable<ReturnType<typeof normalizeListColumn>["hint"]>>();
  const normalized = new Map<string, ReturnType<typeof normalizeListColumn>>();
  for (const spec of screen.columns) {
    const column = normalizeListColumn(spec);
    if (column.hint === undefined) continue;
    hints.set(column.field, column.hint);
    normalized.set(column.field, column);
  }
  if (hints.size === 0) return columns;
  return columns.map((col) => {
    const hint = hints.get(col.field);
    if (hint === undefined) return col;
    const { width, minWidth } = normalized.get(col.field) ?? {};
    return {
      ...col,
      hint: {
        ...hintViewModel(hint, screen.rowToneField, translate),
        ...((isLongText(hint.detailField) || isLongText(hint.narrowDetailField)) && {
          detailLongText: true as const,
        }),
      },
      ...(width !== undefined && { width }),
      ...(minWidth !== undefined && { minWidth }),
    };
  });
}
