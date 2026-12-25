import { Fragment, type ReactNode } from "react";
import type { ListRowViewModel } from "../../../headless/index.ts";
import type { DataTableRowAction } from "../../../index.ts";
import { Icon } from "../../icons.tsx";
import { cn } from "../../lib/cn.ts";
import { CallButton } from "../call-button.tsx";
import { RowActionsCell } from "../row-actions.tsx";
import { cardFillClass, cardToneClass } from "../row-tone-classes.ts";
import {
  type CardRoles,
  cardBodyParts,
  renderCardBody,
  renderCardLinks,
  splitCardContact,
  splitLinkColumns,
} from "./card-body.tsx";
import {
  ASSISTANT_FOCUS_CARD_CLASS,
  CARD_SURFACE_CLASS,
  hasSeparateCardRows,
} from "./card-frame.ts";
import { ARRANGE_ROW_CLASS } from "./row-arrange.tsx";
import { rowClickHandler } from "./row-click-guard.ts";
import { renderArrangeGrip, renderExpandToggle, renderExpansion } from "./row-render-parts.tsx";
import { readsAsMenu } from "./table-data-cell.tsx";
import type { DataTableModel } from "./use-data-table-state.ts";

// The card's <li> opens the row on click; controls inside must not reach it.
function renderStopPropagation(className: string, testId: string | undefined, children: ReactNode) {
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: stopPropagation only — not a control
    <div
      className={className}
      data-testid={testId}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      {children}
    </div>
  );
}

function renderCardMenu(
  m: DataTableModel,
  row: ListRowViewModel,
  menuActions: NonNullable<DataTableModel["menuActions"]>,
  besideTitle: boolean,
): ReactNode {
  // Beside the title the phone's 44px tap target overlaps the card padding instead of
  // making the title line taller than the title.
  return renderStopPropagation(
    cn("shrink-0", besideTitle && "max-md:-my-3"),
    undefined,
    <RowActionsCell
      row={row}
      actions={menuActions}
      mode={m.rowActionMode}
      rowIsLink={m.onRowClick !== undefined}
      compact
    />,
  );
}

function renderCardOpenButton(openRow: () => void, body: ReactNode): ReactNode {
  return (
    <button
      type="button"
      className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 bg-transparent p-0 text-left"
      onClick={(e) => {
        // The card's click guard skips clicks on buttons, so this one opens the row itself.
        e.stopPropagation();
        openRow();
      }}
      onKeyDown={(e) => {
        if (e.key !== "Enter") return;
        e.preventDefault();
        e.stopPropagation();
        openRow();
      }}
    >
      {body}
    </button>
  );
}

const CARD_BUTTON_DISPLAYS: ReadonlySet<DataTableRowAction["display"]> = new Set([
  "button",
  "link",
  "text",
  "responsive",
]);

// The footer line: the AI chip (a `responsive` action) on the left, the other actions and link columns on the right.
function renderCardFooter(
  m: DataTableModel,
  row: ListRowViewModel,
  buttonActions: readonly DataTableRowAction[],
  links: ReactNode,
): ReactNode {
  const aiActions = buttonActions.filter((a) => a.display === "responsive");
  const otherActions = buttonActions.filter((a) => a.display !== "responsive");
  return renderStopPropagation(
    "flex items-center justify-between gap-3",
    `row-${row.id}-card-buttons`,
    <>
      {aiActions.length > 0 && (
        <RowActionsCell row={row} actions={aiActions} mode={m.rowActionMode} compact small />
      )}
      <div className={cn("flex items-center gap-3", aiActions.length > 0 && "ml-auto")}>
        {links}
        {otherActions.length > 0 && (
          <RowActionsCell row={row} actions={otherActions} mode={m.rowActionMode} compact small />
        )}
      </div>
    </>,
  );
}

function cardLeftPadding(compact: boolean): string {
  return compact ? "pl-2" : "pl-4";
}

function cardRowBaseClass(m: DataTableModel): string {
  return hasSeparateCardRows(m)
    ? `flex min-h-[72px] items-center gap-2 py-3 ${CARD_SURFACE_CLASS}`
    : "flex min-h-[72px] items-center gap-2 border-b border-border-row py-3";
}

function splitCardActions(m: DataTableModel, row: ListRowViewModel, opensRow: boolean) {
  const menuMode = m.rowActionMode === "menu";
  // "menu" mode keeps every action in the table's kebab; a phone card opens the row instead,
  // unless the row cannot be opened, then the actions would be unreachable.
  const cardActions = menuMode && opensRow ? [] : (m.menuActions ?? []);
  return {
    buttonActions: cardActions.filter(
      (a) =>
        !menuMode &&
        (a.display === "button" ||
          a.display === "link" ||
          a.display === "text" ||
          a.display === "responsive") &&
        (a.isVisible === undefined || a.isVisible(row)),
    ),
    menuActions: cardActions.filter((a) => menuMode || !CARD_BUTTON_DISPLAYS.has(a.display)),
  };
}

function renderCardContent(
  m: DataTableModel,
  row: ListRowViewModel,
  main: ReactNode,
  buttonActions: ReturnType<typeof splitCardActions>["buttonActions"],
  linkColumns: ReturnType<typeof splitLinkColumns>["linkColumns"],
): ReactNode {
  const hasButtons = buttonActions.length > 0;
  if (linkColumns.length === 0 && !hasButtons) return main;
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-2">
      {main}
      {hasButtons
        ? renderCardFooter(
            m,
            row,
            buttonActions,
            linkColumns.length > 0 ? renderCardLinks(m, row, linkColumns) : null,
          )
        : renderCardLinks(m, row, linkColumns)}
    </div>
  );
}

// The title and emphasized lines set their own colour, so a wrapper colour alone does not reach them.
const CARD_MUTED_TEXT = "text-muted-foreground [&_.text-foreground]:text-muted-foreground";

// `contents`: the wrapper has no box, so a change of look never moves the card's parts. It draws no decoration itself, and inline-block/flex parts (pills, emphasized lead) do not inherit one, so every descendant is struck.
function cardTextLook(m: DataTableModel, row: ListRowViewModel): string | undefined {
  if (m.rowStruck?.(row) === true) return cn("contents **:line-through", CARD_MUTED_TEXT);
  if (m.rowMuted?.(row) !== true) return undefined;
  return cn("contents", CARD_MUTED_TEXT, m.rowNote?.(row) !== undefined && "*:grayscale");
}

type CardSectionsInput = {
  readonly bodyRoles: CardRoles;
  readonly openRow: (() => void) | undefined;
  readonly buttonActions: ReturnType<typeof splitCardActions>["buttonActions"];
  readonly linkColumns: ReturnType<typeof splitLinkColumns>["linkColumns"];
  readonly menuBesideTitle: boolean;
};

// With the menu beside the title line only, the lines above and below the title keep the
// full card width instead of sharing it with the menu.
function cardSections(
  m: DataTableModel,
  row: ListRowViewModel,
  input: CardSectionsInput,
): { readonly top: ReactNode; readonly content: ReactNode; readonly below: ReactNode } {
  const { bodyRoles, openRow, buttonActions, linkColumns } = input;
  const withOpener = (body: ReactNode): ReactNode =>
    openRow !== undefined ? renderCardOpenButton(openRow, body) : body;
  const look = cardTextLook(m, row);
  // Only the card text changes its look; the actions stay readable, so they are never wrapped.
  // An empty part stays empty: a wrapper around it would open an extra line.
  const withLook = (body: ReactNode): ReactNode =>
    look === undefined || body === null ? body : <div className={look}>{body}</div>;
  if (!input.menuBesideTitle) {
    const main = withOpener(withLook(renderCardBody(m, row, bodyRoles)));
    return {
      top: null,
      content: renderCardContent(m, row, main, buttonActions, linkColumns),
      below: null,
    };
  }
  const parts = cardBodyParts(m, row, bodyRoles);
  const below = renderCardContent(m, row, withLook(parts.meta), buttonActions, linkColumns);
  return {
    top: parts.top !== null && (
      <div className="flex min-w-0 basis-full flex-col gap-1">{withLook(parts.top)}</div>
    ),
    content: <div className="flex min-w-0 flex-1">{withOpener(withLook(parts.heading))}</div>,
    below: below !== null && <div className="flex min-w-0 basis-full">{below}</div>,
  };
}

function cardRowClassName(
  m: DataTableModel,
  row: ListRowViewModel,
  layout: {
    readonly menuBesideTitle: boolean;
    readonly hasMenu: boolean;
    readonly leadingControls: boolean;
  },
): string {
  const { rowTone } = m;
  // In a list with row tones every card carries a stripe (neutral = grey) so the cards align.
  const fills = m.rowFill?.(row) === true;
  const toneClass = fills
    ? ""
    : cardToneClass(rowTone === undefined ? undefined : (rowTone(row) ?? "neutral"));
  const toned = toneClass !== "";
  return cn(
    cardRowBaseClass(m),
    layout.menuBesideTitle && "flex-wrap gap-y-1",
    toneClass,
    fills && cardFillClass(rowTone?.(row)),
    m.rowNote?.(row) !== undefined && "row-hatch",
    m.focusedRowId === row.id && ASSISTANT_FOCUS_CARD_CLASS,
    // A toned card already pads past its inner 4px stripe (see cardToneClass); a later pl-* would override it.
    !toned && cardLeftPadding(layout.leadingControls),
    layout.hasMenu ? "pr-2" : "pr-4",
    m.density.card,
  );
}

export function renderCard(m: DataTableModel, row: ListRowViewModel, roles: CardRoles): ReactNode {
  const { rowTone } = m;
  const openRow = m.rowOpener(row);
  const { buttonActions, menuActions } = splitCardActions(m, row, openRow !== undefined);
  const hasMenu = menuActions.length > 0;
  const contact = splitCardContact(row, roles);
  const { bodyRoles, linkColumns } = splitLinkColumns(m, row, contact.roles);
  const leadingControls = m.leadColumnWidth > 0 || m.selection.active;
  const menuBesideTitle =
    hasMenu &&
    contact.call === undefined &&
    bodyRoles.image?.fileDisplay === undefined &&
    !leadingControls;
  const sections = cardSections(m, row, {
    bodyRoles,
    openRow,
    buttonActions,
    linkColumns,
    menuBesideTitle,
  });
  const rowItem = (
    <li
      key={row.id}
      data-testid={m.rowTestId(row)}
      data-tone={rowTone?.(row)}
      className={cn(
        cardRowClassName(m, row, { menuBesideTitle, hasMenu, leadingControls }),
        m.arrange !== undefined && ARRANGE_ROW_CLASS,
      )}
      {...m.arrange?.rowProps(row.id)}
      {...(openRow !== undefined && { onClick: rowClickHandler(openRow) })}
    >
      {sections.top}
      {m.arrange !== undefined && renderArrangeGrip(m, row, bodyRoles.title ?? m.columns[0])}
      {m.selection.cardCheckbox(row)}
      {renderExpandToggle(m, row, bodyRoles.title ?? m.columns[0])}
      {sections.content}
      {contact.call !== undefined &&
        renderStopPropagation("shrink-0", undefined, <CallButton {...contact.call} />)}
      {openRow !== undefined && !hasMenu && contact.call === undefined && readsAsMenu(m) && (
        <Icon name="chevron-right" className="size-4 shrink-0 text-muted-foreground" />
      )}
      {hasMenu && renderCardMenu(m, row, menuActions, menuBesideTitle)}
      {sections.below}
    </li>
  );
  if (m.expansion === undefined) return rowItem;
  // The expansion is a sibling <li>, outside the row's click target, so
  // clicks in the sub-area never navigate the parent row.
  return (
    <Fragment key={row.id}>
      {rowItem}
      {renderExpansion(m, row, "item", 0)}
    </Fragment>
  );
}
