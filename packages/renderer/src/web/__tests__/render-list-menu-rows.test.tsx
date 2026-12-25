import { describe, expect, test } from "bun:test";
import { mountList } from "./_render-list-stage.tsx";
import { screen } from "./test-utils.tsx";

const menu = {
  columns: [{ field: "title", hint: { detailField: "note" } }],
  fields: { title: { type: "text" }, note: { type: "text" } },
  rows: [{ id: "t1", title: "Welcome", note: "First contact" }],
};

describe("RenderList with a single two-line column", () => {
  test("has no table header and marks clickable rows with a chevron", () => {
    mountList({ ...menu, onRowClick: () => {} });
    expect(screen.queryByRole("columnheader")).toBeNull();
    expect(screen.getByTestId("cell-t1-title").querySelector("svg")).not.toBeNull();
  });

  test("a hidden row-click action is no menu, so the header stays off", () => {
    const edit = { id: "edit", label: "Edit", onTrigger: () => {}, rowClick: true, inMenu: false };
    mountList({ ...menu, rowActions: [edit], onRowClick: () => {} });
    expect(screen.queryByRole("columnheader")).toBeNull();
    expect(screen.getByTestId("cell-t1-title").querySelector("svg")).not.toBeNull();
  });

  test("keeps the header as soon as a second column is shown", () => {
    mountList({ ...menu, columns: [...menu.columns, "note"] });
    expect(screen.queryAllByRole("columnheader")).not.toHaveLength(0);
  });
});
