import { describe, expect, mock, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import { DataTable } from "./_primitives-helpers.tsx";
import { render, screen, setViewportWidth } from "./test-utils.tsx";

const columns = [{ field: "name", label: "Name", type: "string", sortable: false }] as never;
const rows = [{ id: "r1", values: { id: "r1", name: "Alpha" } }] as never;

describe("param filter chip", () => {
  test("shows the filter name and the value text, and its cross removes that filter", async () => {
    const user = userEvent.setup();
    const onRemove = mock((_field: string) => {});
    render(
      <DataTable
        columns={columns}
        rows={rows}
        testId="dt"
        paramFilters={[{ field: "tokenId", label: "Token", valueText: "n8n Wachstumsteam" }]}
        onParamFilterRemove={onRemove}
      />,
    );
    const remove = screen.getByRole("button", { name: /Token/ });
    expect(remove.parentElement?.textContent).toBe("Token:n8n Wachstumsteam");
    await user.click(remove);
    expect(onRemove).toHaveBeenCalledWith("tokenId");
  });

  test("no chip without a param filter", () => {
    render(<DataTable columns={columns} rows={rows} testId="dt" />);
    expect(screen.queryByRole("button", { name: /Token/ })).toBeNull();
  });

  test("on a phone the chip stays visible next to the filter toggle and its cross removes the filter", async () => {
    const user = userEvent.setup();
    const onRemove = mock((_field: string) => {});
    const originalWidth = window.innerWidth;
    setViewportWidth(390);
    try {
      render(
        <DataTable
          columns={columns}
          rows={rows}
          testId="dt"
          scrollBody
          toolbarStart={<input aria-label="search" />}
          paramFilters={[{ field: "tokenId", label: "Token", valueText: "n8n Wachstumsteam" }]}
          onParamFilterRemove={onRemove}
        />,
      );
      const remove = screen.getByRole("button", { name: /Token/ });
      expect(remove.parentElement?.textContent).toBe("Token:n8n Wachstumsteam");
      await user.click(remove);
      expect(onRemove).toHaveBeenCalledWith("tokenId");
    } finally {
      setViewportWidth(originalWidth);
    }
  });
});
