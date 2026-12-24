import { expect, mock, test } from "bun:test";
import { mountTable, WIDE } from "./_table-stage.tsx";
import { click, restoreViewportWidthAfterEach, screen } from "./test-utils.tsx";

restoreViewportWidthAfterEach();

const toolbar = { scrollBody: true, toolbarStart: <input aria-label="search" /> };

test.each([
  ["a wide screen", WIDE, {}],
  ["a phone, next to the filter toggle,", 390, toolbar],
])("on %s the chip names filter and value and its cross removes it", async (_on, width, props) => {
  const onRemove = mock((_field: string) => {});
  mountTable(
    {
      ...props,
      paramFilters: [{ field: "tokenId", label: "Token", valueText: "n8n Wachstumsteam" }],
      onParamFilterRemove: onRemove,
    },
    width,
  );
  const remove = screen.getByRole("button", { name: /Token/ });
  expect(remove.parentElement?.textContent).toBe("Token:n8n Wachstumsteam");
  await click(remove);
  expect(onRemove).toHaveBeenCalledWith("tokenId");
});

test("no chip without a param filter", () => {
  mountTable();
  expect(screen.queryByRole("button", { name: /Token/ })).toBeNull();
});
