import { describe, expect, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import type { NavApi } from "../../app/nav.tsx";
import { buildProjectionRowActions } from "../../app/row-actions.ts";
import type { Dispatcher } from "../../headless/index.ts";
import { DataTable } from "./_primitives-helpers.tsx";
import { render, screen } from "./test-utils.tsx";

const nav: NavApi = {
  route: undefined,
  navigate: () => {},
  replace: () => {},
  hrefFor: () => "",
  searchParams: {},
  setSearchParams: () => {},
};

const columns = [{ field: "name", label: "Name", type: "string", sortable: false }] as never;
const rows = [
  { id: "r1", values: { id: "r1", name: "Alpha GmbH" } },
  { id: "r2", values: { id: "r2", name: "Beta <b>AG</b>" } },
] as never;

// Stand-in for app i18n: interpolates `{name}` like the real translator.
const translate = (key: string, params?: Readonly<Record<string, unknown>>): string =>
  key === "confirm.revoke" ? `Revoke access of ${String(params?.["name"])}?` : key;

describe("row action confirm with row fields", () => {
  const rowActions = buildProjectionRowActions({
    rowActions: [
      {
        kind: "writeHandler",
        id: "revoke",
        label: "actions.revoke",
        handler: "access:write:grant:revoke",
        style: "danger",
        confirm: { key: "confirm.revoke", params: { name: "name" } },
      },
    ],
    translate,
    dispatcher: {} as Dispatcher,
    nav,
    refetch: async () => {},
    host: undefined,
    clientActions: { handlers: undefined, notify: () => {} },
  });

  test("the dialog of each row names that row", async () => {
    const user = userEvent.setup();
    render(
      <DataTable columns={columns} rows={rows} testId="dt" rowActions={rowActions as never} />,
    );
    await user.click(screen.getByTestId("row-r1-action-revoke"));
    const dialog = screen.getByTestId("row-r1-action-revoke-dialog");
    expect(dialog.textContent).toContain("Revoke access of Alpha GmbH?");
  });

  test("markup in a row value is shown as text, not rendered", async () => {
    const user = userEvent.setup();
    render(
      <DataTable columns={columns} rows={rows} testId="dt" rowActions={rowActions as never} />,
    );
    await user.click(screen.getByTestId("row-r2-action-revoke"));
    const dialog = screen.getByTestId("row-r2-action-revoke-dialog");
    expect(dialog.textContent).toContain("Revoke access of Beta <b>AG</b>?");
    expect(dialog.querySelector("b")).toBeNull();
  });
});
