import {
  createStaticLocaleResolver,
  type EmbeddedListColumn,
  type EmbeddedListInputProps,
  kumikoDefaultTranslations,
  LocaleProvider,
} from "../../../index.ts";
import { PHONE } from "../../__tests__/_table-stage.tsx";
import {
  fireEvent,
  render,
  screen,
  setViewportWidth,
  within,
} from "../../__tests__/test-utils.tsx";
import { EmbeddedListInput } from "../embedded-list-input.tsx";

export function column(
  field: string,
  label: string,
  type: EmbeddedListColumn["type"],
  extra: Partial<EmbeddedListColumn> = {},
): EmbeddedListColumn {
  return { field, label, type, required: false, derived: false, ...extra };
}

/** The default list: two editable columns and a derived amount. */
export const COLUMNS: readonly EmbeddedListColumn[] = [
  column("description", "Description", "text", { required: true }),
  column("quantity", "Qty", "number", { required: true }),
  column("amount", "Amount", "money", { derived: true }),
];
export const ONE_ROW = [{ description: "A", quantity: 1, amount: 100 }];

/** Props of a list with id and testId `lines`. */
export function listProps(overrides: Partial<EmbeddedListInputProps> = {}): EmbeddedListInputProps {
  return {
    id: "lines",
    testId: "lines",
    columns: COLUMNS,
    rows: ONE_ROW,
    onCellChange: () => {},
    onAddRow: () => {},
    onRemoveRow: () => {},
    onDuplicateRow: () => {},
    onMoveRow: () => {},
    addLabel: "Add row",
    actionsLabel: "Actions",
    removeLabel: "Remove row",
    duplicateLabel: "Duplicate row",
    moveUpLabel: "Move up",
    moveDownLabel: "Move down",
    emptyLabel: "No lines yet",
    emptyCtaLabel: "Add first line",
    ...overrides,
  };
}

export function mountList(props: Partial<EmbeddedListInputProps> = {}, locale = "en") {
  return render(
    <LocaleProvider
      resolver={createStaticLocaleResolver({ locale })}
      fallbackBundles={[kumikoDefaultTranslations]}
    >
      <EmbeddedListInput {...listProps(props)} />
    </LocaleProvider>,
  );
}

/** Mounts the card layout; the file must call `restoreViewportWidthAfterEach()`. */
export function mountPhoneList(props: Partial<EmbeddedListInputProps> = {}) {
  setViewportWidth(PHONE);
  return mountList(props);
}

export const desktop = () => within(screen.getByTestId("lines-desktop"));

/** The element marked as this cell, e.g. `0-amount`; null when the row hides the cell. */
export const cell = (cellId: string) => document.querySelector(`[data-cell-id="lines-${cellId}"]`);

/** The control inside a desktop cell, e.g. `0-amount`. */
export function control(cellId: string, selector = "input"): HTMLElement {
  const found = desktop().getByTestId(`lines-cell-${cellId}`).querySelector<HTMLElement>(selector);
  if (found === null) throw new Error(`expected ${selector} inside cell ${cellId}`);
  return found;
}

export const pressKey = (element: HTMLElement, key: "Tab" | "Enter") =>
  fireEvent.keyDown(element, { key, code: key });
