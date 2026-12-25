// One list of leases for the native list tests; a test only names what it changes.
import { mock } from "bun:test";
import { act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps, ReactElement } from "react";
import type { DataTableProps } from "../../primitives.tsx";
import { screen } from "../../web/__tests__/test-utils.tsx";
import type { HeaderButtonSpec, HeaderMenuEntrySpec, HeaderSpec } from "../header-bridge.ts";
import { LEASE_COLUMNS, LEASE_ROWS } from "../test-setup/lease-fixture.ts";
import { type NativeProviders, recordedHeader, renderNative } from "./native-test-utils.tsx";

const { NativeDataTable } = await import("../data-table.tsx");
const { NativeButton } = await import("../button.tsx");
const { NativeDialog } = await import("../dialog.tsx");
const { NativeBanner } = await import("../banner.tsx");
const { ToolbarActionView } = await import("../../components/render-list-toolbar-action.tsx");
const { ScreenTitleContext } = await import("../screen-title-context.ts");

export type TableProps = Partial<DataTableProps>;

export function leaseTable(props: TableProps = {}): ReactElement {
  return <NativeDataTable columns={LEASE_COLUMNS} rows={LEASE_ROWS} {...props} />;
}

export function renderTable(props: TableProps = {}, providers: NativeProviders = {}) {
  const view = renderNative(leaseTable(props), providers);
  return { ...view, update: (next: TableProps) => view.update(leaseTable(next)) };
}

export const tap = (testId: string) => userEvent.setup().click(screen.getByTestId(testId));

export const isDisabled = (element: HTMLElement): boolean =>
  element.hasAttribute("disabled") || element.getAttribute("aria-disabled") === "true";

export function toolbarAction(action: ComponentProps<typeof ToolbarActionView>["action"]) {
  return (
    <ToolbarActionView
      action={action}
      Button={NativeButton}
      Dialog={NativeDialog}
      Banner={NativeBanner}
    />
  );
}

/** The list is the screen "Leases"; the returned functions read and press its navigation bar. */
export function renderAsScreen(props: TableProps = {}) {
  const { specs, setSpec } = recordedHeader();
  const titles: string[] = [];
  const enableLargeTitle = mock(() => {});
  renderNative(
    <ScreenTitleContext value="Leases">
      {leaseTable({
        toolbarTitle: "Leases",
        // The fixture alone is too short for search and filter; a further page makes it a long list.
        ...(props.rows === undefined && { hasMore: true }),
        ...props,
      })}
    </ScreenTitleContext>,
    { header: { setSpec, enableLargeTitle, setTitle: (title) => void titles.push(title) } },
  );
  const bar = (): HeaderSpec => specs.at(-1) ?? {};
  const button = (key: string): HeaderButtonSpec => {
    const found = bar().buttons?.find((candidate) => candidate.key === key);
    if (found === undefined) throw new Error(`the bar has no button ${key}`);
    return found;
  };
  const menu = (key: string): readonly HeaderMenuEntrySpec[] =>
    bar().buttons?.find((candidate) => candidate.key === key)?.menu ?? [];
  const entry = (buttonKey: string, entryKey: string): HeaderMenuEntrySpec => {
    const found = menu(buttonKey).find((candidate) => candidate.key === entryKey);
    if (found === undefined) throw new Error(`the menu ${buttonKey} has no entry ${entryKey}`);
    return found;
  };
  return {
    bar,
    button,
    menu,
    entry,
    press: (key: string) => act(() => button(key).onPress()),
    pick: (buttonKey: string, entryKey: string) => act(() => entry(buttonKey, entryKey).onPress()),
    titles,
    enableLargeTitle,
  };
}
