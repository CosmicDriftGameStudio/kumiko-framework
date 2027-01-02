// What the page behind a tapped row shows: one line per column, its link, its actions and its sub-rows.

import { cardColumnRoles } from "@cosmicdrift/kumiko-framework/ui-types";
import type { NavApi } from "../app/nav.tsx";
import { fileIdsOf } from "../file-ids-of.ts";
import { EMPTY_VALUE_PLACEHOLDER, type ListRowViewModel } from "../headless/index.ts";
import { shownText } from "../headless/shown-text.ts";
import type { useTranslation } from "../i18n.tsx";
import type { DataTableProps, DataTableRowAction } from "../primitives.tsx";
import { formattedPhoneHref } from "./contact-link.ts";
import {
  detailText,
  fileDisplayOf,
  isUndrawableCell,
  rowStatusTone,
  statusToneOf,
} from "./data-table-text.ts";
import { offeredActions } from "./row-actions.ts";
import { rowButtonOf } from "./row-button.tsx";
import type { RowDetail, RowDetailEntry } from "./row-detail-store.ts";
import type { SystemMenuPreview } from "./system-controls.ts";

export function stringValueOf(row: ListRowViewModel, field: string | undefined): string {
  const value = field === undefined ? undefined : row.values[field];
  return typeof value === "string" ? value : "";
}

/** `stringValueOf` as the user reads it; the raw value stays for ids, tones and lookups. */
export function shownValueOf(
  t: ReturnType<typeof useTranslation>,
  row: ListRowViewModel,
  field: string | undefined,
): string {
  return shownText(t, stringValueOf(row, field)).trim();
}

// Formats draw an empty value as one dash or another (placeholder, en dash, hyphen); none of them is worth a preview line.
const DASH_ONLY = /^[\s\u2014\u2013-]*$/;

export function detailEntriesOf(
  props: Pick<DataTableProps, "columns">,
  row: ListRowViewModel,
  locale: string | undefined,
  t: ReturnType<typeof useTranslation>,
  nowMs: number,
): readonly RowDetailEntry[] {
  const titleField = (cardColumnRoles(props.columns).title ?? props.columns[0])?.field;
  // The title is the page's large title, so it gets no line of its own.
  // A narrow-only column is the card's short form of a full column with the same label; the page has room for the full one.
  const fullLabels = new Set(
    props.columns
      .filter((col) => col.hideOnNarrow === true && !isUndrawableCell(row, col))
      .map((col) => col.label),
  );
  return props.columns
    .filter(
      (col) =>
        col.field !== titleField &&
        !(col.showOnNarrowOnly === true && fullLabels.has(col.label)) &&
        !isUndrawableCell(row, col),
    )
    .flatMap((col) => {
      const fileIds = fileDisplayOf(col) === undefined ? [] : fileIdsOf(row.values[col.field]);
      const contactHref = formattedPhoneHref(col.renderer, row.values[col.field]);
      const text = [
        detailText(row, col, locale, t, nowMs),
        shownValueOf(t, row, col.badgeDetailField),
      ]
        .filter((part) => part !== "")
        .join(" · ");
      // A column the narrow list leaves out is secondary, so the phone's page drops it while empty.
      if (col.hideOnNarrow === true && fileIds.length === 0 && DASH_ONLY.test(text)) return [];
      return {
        field: col.field,
        label: col.label,
        value: text || EMPTY_VALUE_PLACEHOLDER,
        tone:
          col.type === "select" || col.badgeToneField !== undefined
            ? statusToneOf(row, col)
            : undefined,
        ...(fileIds.length > 0 && { fileIds }),
        ...(contactHref !== undefined && { contactHref }),
      };
    });
}

const PREVIEW_ROWS = 5;

/** The card above the row's hold menu: its title and the first filled columns, which the row itself cuts off. */
export function rowPreviewOf(
  title: string,
  entries: readonly RowDetailEntry[],
): SystemMenuPreview | undefined {
  const rows = entries
    .filter((entry) => entry.fileIds === undefined && !DASH_ONLY.test(entry.value))
    .slice(0, PREVIEW_ROWS)
    .map(({ label, value }) => ({ label, value }));
  return rows.length === 0 ? undefined : { title, rows };
}

// The row's own opener is no menu entry, so on the detail page it becomes the first action.
function openerActionOf(
  props: DataTableProps,
  menuActions: readonly DataTableRowAction[],
  opener: () => void,
  label: string,
): readonly DataTableRowAction[] {
  const rowClickAction = props.rowActions?.find((action) => action.rowClick === true);
  if (rowClickAction !== undefined)
    return menuActions.includes(rowClickAction) ? [] : [rowClickAction];
  // ponytail: the app-wide row click opens the entity's edit screen, so an "edit" action is the same target; compare real targets once actions expose them
  if (menuActions.some((action) => action.id === "edit")) return [];
  return [{ id: "open", label, onTrigger: opener }];
}

function detailLinkOf(
  props: DataTableProps,
  row: ListRowViewModel,
  nav: NavApi | undefined,
  t: ReturnType<typeof useTranslation>,
): RowDetail["link"] {
  const link = props.phoneRow?.link;
  if (link === undefined || nav === undefined) return undefined;
  const entityId = stringValueOf(row, link.entityIdField);
  if (entityId === "") return undefined;
  const status = cardColumnRoles(props.columns).status;
  return {
    title: shownValueOf(t, row, link.titleField),
    detail: shownValueOf(t, row, link.detailField),
    tone: rowStatusTone(props.columns, row, status, props.rowTone),
    icon: link.icon,
    open: () => nav.navigate({ screenId: link.screen, entityId }),
  };
}

function parentEntryOf(
  parent: { readonly title: string | undefined; readonly isBelow: boolean },
  label: string,
): readonly RowDetailEntry[] {
  if (parent.title === undefined || parent.title.trim() === "") return [];
  const { title: value, isBelow: leadsBack } = parent;
  return [{ field: "row-parent", label, value, tone: undefined, leadsBack }];
}

export function rowDetailOf({
  props,
  row,
  title,
  text: { locale, t },
  origin,
  menuActions,
  opener,
  subRows,
  parent,
}: {
  readonly props: DataTableProps;
  readonly row: ListRowViewModel;
  readonly title: string;
  readonly text: {
    readonly locale: string | undefined;
    readonly t: ReturnType<typeof useTranslation>;
  };
  readonly origin: NonNullable<RowDetail["origin"]>;
  readonly menuActions: readonly DataTableRowAction[];
  /** What a tap on the row does without a page. */
  readonly opener: (() => void) | undefined;
  /** Set when the row's sub-rows move to its page. */
  readonly subRows:
    | Pick<NonNullable<RowDetail["related"]>, "content" | "openDetail" | "arrange">
    | undefined;
  /** The row whose opened content holds this one. */
  readonly parent: { readonly title: string | undefined; readonly isBelow: boolean };
}): RowDetail {
  const add =
    subRows === undefined ? undefined : rowButtonOf(offeredActions(menuActions, row), false);
  const link = detailLinkOf(props, row, origin.nav, t);
  const { status } = cardColumnRoles(props.columns);
  const statusText = shownValueOf(t, row, props.phoneRow?.pageStatusField);
  const hidden = [
    ...(props.phoneRow?.hidesOnPage ?? []),
    ...(statusText === "" || status === undefined ? [] : [status.field]),
  ];
  return {
    title,
    row,
    origin,
    ...(statusText !== "" && {
      status: { text: statusText, tone: rowStatusTone(props.columns, row, status, props.rowTone) },
    }),
    ...(link !== undefined && { link }),
    ...(subRows !== undefined && {
      related: { ...subRows, title: props.expandedRowsTitle, add },
    }),
    entries: [
      ...parentEntryOf(parent, t("kumiko.list.row.parent")),
      ...detailEntriesOf(props, row, locale, t, Date.now()).filter(
        (entry) => !hidden.includes(entry.field),
      ),
    ],
    actions: [
      ...(opener === undefined
        ? []
        : openerActionOf(props, menuActions, opener, t("kumiko.dashboard.list.open-row"))),
      ...menuActions,
    ].filter((action) => action.id !== add?.id),
  };
}
