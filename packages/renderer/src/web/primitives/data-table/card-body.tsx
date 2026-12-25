import { type cardColumnRoles, cardMetaLines } from "@cosmicdrift/kumiko-framework/ui-types";
import { Sparkles } from "lucide-react";
import { Fragment, type ReactNode } from "react";
import {
  isEmptyCellValue,
  isMoneyValue,
  NUMERIC_COLUMN_TYPES,
} from "../../../headless/cell-text.ts";
import { telHref } from "../../../headless/format/phone.ts";
import type {
  ListColumnHintViewModel,
  ListColumnViewModel,
  ListRowViewModel,
} from "../../../headless/index.ts";
import { cn } from "../../lib/cn.ts";
import {
  CellPill,
  cellLinkProp,
  DataTableCell,
  hasEmptyLabelFormat,
  isBadgeColumn,
  isPhoneRenderer,
  isUnlabeledFalse,
  showsBareCheckMark,
} from "../data-table-cell.tsx";
import { CardLeadingImage } from "../file-thumbnail.tsx";
import { columnCellPresentationProps } from "./data-cell-props.ts";
import { keepsOwnLine } from "./hint-cell.tsx";
import { isDateColumn, RowNote } from "./table-data-cell.tsx";
import { showFullTextOnHover } from "./table-footer.tsx";
import type { DataTableModel } from "./use-data-table-state.ts";

type ContactPart = { readonly field: string; readonly text: string };

export type CardRoles = ReturnType<typeof cardColumnRoles<ListColumnViewModel>> & {
  /** Hint detail, plain text columns and the number, read as one grey line. */
  readonly contactLine?: readonly ContactPart[];
};

export type CardCall = { readonly label: string; readonly number: string; readonly href: string };

function textValue(row: ListRowViewModel, field: string): string | undefined {
  const value = row.values[field];
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}

function joinsContactLine(row: ListRowViewModel, col: ListColumnViewModel): boolean {
  return (
    col.type === "text" &&
    col.renderer === undefined &&
    col.hint === undefined &&
    col.pillField === undefined &&
    col.cardLabel !== true &&
    col.cardAbove !== true &&
    col.narrowInline !== true &&
    col.emphasis !== true &&
    col.multiline !== true &&
    !isBadgeColumn(col) &&
    !hasCardLink(row, col) &&
    textValue(row, col.field)?.includes("\n") === false
  );
}

// A card with a phone number reads like the compact overview row: one contact line and a call button.
export function splitCardContact(
  row: ListRowViewModel,
  roles: CardRoles,
): { readonly roles: CardRoles; readonly call: CardCall | undefined } {
  const phone = roles.meta.find(
    (col) =>
      isPhoneRenderer(col.renderer) && telHref(textValue(row, col.field) ?? "") !== undefined,
  );
  if (phone === undefined) return { roles, call: undefined };
  const number = textValue(row, phone.field) ?? "";
  const href = telHref(number);
  if (href === undefined) return { roles, call: undefined };

  let title = roles.title;
  const parts: ContactPart[] = [];
  if (title?.hint !== undefined) {
    const { detailField, narrowDetailField, ...hint } = title.hint;
    const field = narrowDetailField ?? detailField;
    const detail = field === undefined ? undefined : textValue(row, field);
    if (field !== undefined && detail !== undefined && !keepsOwnLine(title.hint, detail)) {
      parts.push({ field, text: detail });
      title = { ...title, hint };
    }
  }
  const joined = roles.meta.filter((col) => col !== phone && joinsContactLine(row, col));
  for (const col of joined) {
    parts.push({ field: col.field, text: textValue(row, col.field) ?? "" });
  }
  parts.push({ field: phone.field, text: number });
  return {
    roles: {
      ...roles,
      title,
      meta: roles.meta.filter((col) => col !== phone && !joined.includes(col)),
      contactLine: parts,
    },
    call: { label: phone.label, number, href },
  };
}

function renderContactLine(row: ListRowViewModel, parts: readonly ContactPart[]): ReactNode {
  return (
    <div
      data-testid={`card-contact-${row.id}`}
      className="min-w-0 break-words text-[12.5px] leading-5 tabular-nums text-muted-foreground"
    >
      {parts.map((part, index) => (
        <Fragment key={part.field}>
          {index > 0 && ", "}
          <span data-testid={cellTestIdOf(row, part.field)}>{part.text}</span>
        </Fragment>
      ))}
    </div>
  );
}

// The phone card shows the sentence and its (narrow) detail; the reason toggle stays a table feature.
function cardHint(hint: ListColumnHintViewModel): ListColumnHintViewModel {
  const {
    reasonField: _reason,
    reasonOpenField: _reasonOpen,
    reasonTitleField: _reasonTitle,
    detailField: _detail,
    detailPlacement: _placement,
    narrowDetailField,
    narrowField: _narrowField,
    ...rest
  } = hint;
  const detailField = narrowDetailField ?? _detail;
  return { ...rest, ...(detailField !== undefined && { detailField }) };
}

function withoutPill(col: ListColumnViewModel): ListColumnViewModel {
  const { pillField: _pill, pillToneField: _pillTone, ...rest } = col;
  return rest;
}

type CardCellOptions = { readonly linksAllowed: boolean; readonly omitPill?: boolean };

const DEFAULT_CARD_CELL_OPTIONS: CardCellOptions = { linksAllowed: false };

function cardCell(
  m: DataTableModel,
  row: ListRowViewModel,
  col: ListColumnViewModel,
  { linksAllowed, omitPill }: CardCellOptions = DEFAULT_CARD_CELL_OPTIONS,
): ReactNode {
  const { onCellChange } = m;
  const opensRow = m.rowOpener(row) !== undefined;
  // A bare check mark in the subtitle line says nothing without its column.
  if (showsBareCheckMark(col.type, row.values[col.field], col.renderer)) return col.label;
  const shortSentence =
    col.hint?.narrowField === undefined ? undefined : row.values[col.hint.narrowField];
  return (
    <DataTableCell
      value={isEmptyCellValue(shortSentence) ? row.values[col.field] : shortSentence}
      row={row.values}
      field={col.field}
      type={col.type}
      renderer={col.renderer}
      translate={m.tableTranslate}
      locale={m.tableLocale}
      {...columnCellPresentationProps(omitPill === true ? withoutPill(col) : col)}
      {...(col.hint !== undefined && { hint: cardHint(col.hint) })}
      {...(col.fileDisplay !== undefined && { fileDisplay: col.fileDisplay, compactFile: true })}
      {...(onCellChange !== undefined && {
        onChange: (value: unknown) => onCellChange(row.id, col.field, value),
      })}
      {...cellLinkProp(col, row, linksAllowed || !opensRow)}
    />
  );
}

function cellTestIdOf(row: ListRowViewModel, field: string): string {
  return `cell-${row.id}-${field}`;
}

function hasCardLink(row: ListRowViewModel, col: ListColumnViewModel): boolean {
  if (isEmptyCellValue(row.values[col.field])) return false;
  const { link, referenceFileId } = cellLinkProp(col, row, true);
  return link !== undefined || referenceFileId !== undefined;
}

function needsControlOutsideOpener(row: ListRowViewModel, col: ListColumnViewModel): boolean {
  return hasCardLink(row, col);
}

// A link inside the row's opener button would be an <a> or <button> in a
// <button>, so such columns of an openable card move out of the body and render below it.
export function splitLinkColumns(
  m: DataTableModel,
  row: ListRowViewModel,
  roles: CardRoles,
): { readonly bodyRoles: CardRoles; readonly linkColumns: readonly ListColumnViewModel[] } {
  if (m.rowOpener(row) === undefined) return { bodyRoles: roles, linkColumns: [] };
  const lead = roles.lead;
  const leadColumn = lead !== undefined && needsControlOutsideOpener(row, lead) ? lead : undefined;
  const linkMeta = roles.meta.filter((col) => needsControlOutsideOpener(row, col));
  if (leadColumn === undefined && linkMeta.length === 0) {
    return { bodyRoles: roles, linkColumns: [] };
  }
  return {
    bodyRoles: {
      ...roles,
      lead: leadColumn === undefined ? lead : undefined,
      meta: roles.meta.filter((col) => !linkMeta.includes(col)),
    },
    linkColumns: [...(leadColumn !== undefined ? [leadColumn] : []), ...linkMeta],
  };
}

export function renderCardLinks(
  m: DataTableModel,
  row: ListRowViewModel,
  linkColumns: readonly ListColumnViewModel[],
): ReactNode {
  return (
    <div
      data-testid={`card-links-${row.id}`}
      className="flex flex-wrap items-center gap-x-3 text-[13px] font-medium leading-5 text-primary"
    >
      {linkColumns.map((col) => (
        <span key={col.field} data-testid={cellTestIdOf(row, col.field)}>
          {cardCell(m, row, col, { linksAllowed: true })}
        </span>
      ))}
    </div>
  );
}

function renderMetaCell(
  m: DataTableModel,
  row: ListRowViewModel,
  col: ListColumnViewModel,
  inheritLineHeight = false,
): ReactNode {
  // A labeled amount on its own line reads like the totals card: name left, figure right-aligned.
  // Inline values (narrowInline) share a line, so they keep "Label: value".
  const labeledAmount =
    col.cardLabel === true && col.narrowInline !== true && NUMERIC_COLUMN_TYPES.has(col.type);
  return (
    <div
      key={col.field}
      data-testid={cellTestIdOf(row, col.field)}
      className={`${labeledAmount ? "flex w-full items-baseline justify-between gap-3 " : ""}${col.cardTotal === true ? "mt-1 border-t border-foreground/40 pt-1 font-semibold text-foreground " : ""}min-w-0 max-w-full ${inheritLineHeight ? "leading-[inherit]" : "leading-5"} ${col.ellipsis === true ? "truncate" : "break-words"}${col.multiline === true ? " whitespace-pre-line" : ""}${col.emphasis === true ? " font-semibold text-foreground" : ""}`}
      onPointerEnter={showFullTextOnHover}
    >
      {isBadgeColumn(col) ? (
        <span className="inline-flex align-middle">{cardCell(m, row, col)}</span>
      ) : labeledAmount ? (
        <>
          <span className="min-w-0 truncate">{col.label}</span>
          <span className="shrink-0 whitespace-nowrap text-foreground">
            {cardCell(m, row, col)}
          </span>
        </>
      ) : col.cardLabel === true ? (
        <>
          {`${col.label}: `}
          {/* A date breaks below its label as one piece, never between date and time. */}
          <span
            className={cn(
              "inline-block max-w-full break-words align-top text-foreground",
              isDateColumn(col) && "whitespace-nowrap",
            )}
          >
            {cardCell(m, row, col)}
          </span>
        </>
      ) : (
        cardCell(m, row, col)
      )}
    </div>
  );
}

function isDateRangeLine(
  line: readonly ListColumnViewModel[],
  placement: "above" | "below",
): boolean {
  return (
    placement === "above" &&
    line.length === 2 &&
    line.every((col) => isDateColumn(col) && col.cardLabel !== true)
  );
}

function renderCardMeta(
  m: DataTableModel,
  row: ListRowViewModel,
  metaColumns: readonly ListColumnViewModel[],
  placement: "above" | "below" = "below",
): ReactNode {
  const plain = m.plainPhoneCards === true;
  const lines = cardMetaLines(metaColumns);
  return (
    // One column per line, truncated on its own line.
    <div className="min-w-0">
      <div
        data-testid={placement === "above" ? `card-above-${row.id}` : `card-meta-${row.id}`}
        className={`flex min-w-0 flex-col text-[12.5px] leading-5 tabular-nums text-muted-foreground`}
      >
        {lines.map((line, lineIndex) =>
          line[0]?.narrowInline === true ? (
            <div
              key={line.map((col) => col.field).join("|")}
              data-testid={`card-vals-${row.id}-${line[0].field}`}
              className={cn(
                "mt-1 flex min-w-0 max-w-full flex-wrap items-center gap-y-0.5 text-[12.5px] leading-5",
                plain ? (isDateRangeLine(line, placement) ? "gap-x-0" : "gap-x-1") : "gap-x-3",
              )}
            >
              {line.map((col, colIndex) => {
                const isRange = isDateRangeLine(line, placement);
                // The comma rides inside the front value's item, so a wider column gap set by
                // the app lands after it, never on both sides.
                const commaAfter = plain && !isRange && colIndex < line.length - 1;
                return (
                  <Fragment key={col.field}>
                    {colIndex > 0 && isRange && <span>–</span>}
                    {commaAfter ? (
                      <div className="flex min-w-0 max-w-full items-baseline">
                        {renderMetaCell(m, row, col, true)}
                        <span aria-hidden="true">,</span>
                      </div>
                    ) : (
                      renderMetaCell(m, row, col)
                    )}
                  </Fragment>
                );
              })}
            </div>
          ) : (
            <div
              key={line.map((col) => col.field).join("|")}
              className={cn(
                "flex min-h-5 min-w-0 max-w-full items-center",
                plain &&
                  placement === "below" &&
                  lineIndex === lines.length - 1 &&
                  "text-foreground",
              )}
            >
              {line.map((col) => renderMetaCell(m, row, col))}
            </div>
          ),
        )}
      </div>
    </div>
  );
}

// Header line of the card: the "to do" sentence (primary with a sparkle when the column is `emphasis`)
// on the left, the column's extra pill on the right.
function renderCardLead(
  m: DataTableModel,
  row: ListRowViewModel,
  lead: ListColumnViewModel | undefined,
): ReactNode {
  if (lead === undefined || isEmptyCellValue(row.values[lead.field])) return null;
  const emphasized =
    lead.emphasis === true && m.rowMuted?.(row) !== true && m.rowStruck?.(row) !== true;
  const pill = (
    <CellPill row={row.values} pillField={lead.pillField} pillToneField={lead.pillToneField} />
  );
  return (
    <div className="flex min-w-0 items-center justify-between gap-2">
      <div
        data-testid={cellTestIdOf(row, lead.field)}
        className={`flex min-w-0 items-start gap-1.5 text-xs leading-5 ${emphasized ? "font-medium text-primary [&_span]:text-primary" : "font-medium text-muted-foreground"}`}
      >
        {emphasized && <Sparkles className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />}
        {cardCell(m, row, lead, { linksAllowed: false, omitPill: true })}
      </div>
      {pill !== null && <span className="shrink-0">{pill}</span>}
    </div>
  );
}

const OUTLINED_NEUTRAL_PILL_CLASS =
  "[&_span]:border [&_span]:border-border-strong [&_span]:bg-transparent [&_span]:text-muted-foreground";

function renderCardStatus(
  m: DataTableModel,
  row: ListRowViewModel,
  status: ListColumnViewModel,
): ReactNode {
  const cell = cardCell(m, row, status);
  return (
    <span data-testid={cellTestIdOf(row, status.field)} className="shrink-0">
      {status.cardBadge === true ? (
        isBadgeColumn(status) ? (
          <span className={`inline-flex ${OUTLINED_NEUTRAL_PILL_CLASS}`}>{cell}</span>
        ) : (
          <span className="inline-flex rounded-full border border-border-strong px-2 py-0.5 text-xs text-muted-foreground">
            {cell}
          </span>
        )
      ) : (
        cell
      )}
    </span>
  );
}

function renderCardHeading(m: DataTableModel, row: ListRowViewModel, roles: CardRoles): ReactNode {
  const { title: cardTitleColumn, status: cardStatusColumn } = roles;
  const showStatus =
    cardStatusColumn !== undefined && !isEmptyCellValue(row.values[cardStatusColumn.field]);
  const note = m.rowNote?.(row);
  return (
    <div className="flex w-full min-w-0 flex-wrap items-start justify-between gap-x-2 gap-y-1">
      {cardTitleColumn !== undefined && (
        <span
          data-testid={cellTestIdOf(row, cardTitleColumn.field)}
          className="min-w-0 max-w-full truncate text-[14.5px] font-semibold text-foreground"
          onPointerEnter={showFullTextOnHover}
        >
          {cardCell(m, row, cardTitleColumn)}
        </span>
      )}
      {note !== undefined && (
        <span className="mr-auto shrink-0">
          <RowNote note={note} />
        </span>
      )}
      {showStatus && renderCardStatus(m, row, cardStatusColumn)}
    </div>
  );
}

function isBlankCardValue(value: unknown): boolean {
  return isEmptyCellValue(value) || (Array.isArray(value) && value.length === 0);
}

function isZeroFigure(value: unknown): boolean {
  return value === 0 || (isMoneyValue(value) && value.amount === 0);
}

export type CardBodyParts = {
  readonly top: ReactNode;
  readonly heading: ReactNode;
  readonly meta: ReactNode;
};

export function cardBodyParts(
  m: DataTableModel,
  row: ListRowViewModel,
  roles: CardRoles,
): CardBodyParts {
  const shownMeta = roles.meta.filter(
    (col) =>
      (!isBlankCardValue(row.values[col.field]) || hasEmptyLabelFormat(col.renderer)) &&
      !isUnlabeledFalse(col.type, row.values[col.field], col.renderer) &&
      !(col.cardHideZero === true && isZeroFigure(row.values[col.field])),
  );
  const aboveColumns = shownMeta.filter((col) => col.cardAbove === true);
  const metaColumns = shownMeta.filter((col) => col.cardAbove !== true);
  const lead = renderCardLead(m, row, roles.lead);
  return {
    top:
      lead === null && aboveColumns.length === 0 ? null : (
        <>
          {lead}
          {aboveColumns.length > 0 && renderCardMeta(m, row, aboveColumns, "above")}
        </>
      ),
    heading: renderCardHeading(m, row, roles),
    meta:
      metaColumns.length === 0 && roles.contactLine === undefined ? null : (
        <>
          {metaColumns.length > 0 && renderCardMeta(m, row, metaColumns)}
          {roles.contactLine !== undefined && renderContactLine(row, roles.contactLine)}
        </>
      ),
  };
}

export function renderCardBody(
  m: DataTableModel,
  row: ListRowViewModel,
  roles: CardRoles,
): ReactNode {
  const { image: cardImageColumn } = roles;
  const { top, heading, meta } = cardBodyParts(m, row, roles);
  return (
    <>
      {cardImageColumn?.fileDisplay !== undefined && (
        <div data-testid={`card-image-${row.id}`} className="shrink-0">
          <CardLeadingImage
            value={row.values[cardImageColumn.field]}
            display={cardImageColumn.fileDisplay}
          />
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        {top}
        {heading}
        {meta}
      </div>
    </>
  );
}
