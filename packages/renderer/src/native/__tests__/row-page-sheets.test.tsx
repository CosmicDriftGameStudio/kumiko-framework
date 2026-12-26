import { describe, expect, mock, test } from "bun:test";
import { act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ComponentProps, type ReactNode, useState } from "react";
import { screen } from "../../web/__tests__/test-utils.tsx";
import { headerSheet, leftItem, onSheetStage, settle, showInStack, tap } from "./_sheet-stage.tsx";

const { useSheetStack } = await import("../system-sheet.tsx");
const { RowDetailScreen } = await import("../row-detail-screen.tsx");
const { createRowDetailStore } = await import("../row-detail-store.ts");

onSheetStage();

const goBack = mock(() => {});
const setOptions = mock((_options: Record<string, unknown>) => {});

function pressEditInHeader(): void {
  const items = setOptions.mock.calls
    .map(([options]) => options["unstable_headerRightItems"])
    .filter((factory) => typeof factory === "function")
    .at(-1)?.();
  act(() => items[0].onPress());
}

function ListWithRowPage(): ReactNode {
  const [open, setOpen] = useState<"action" | "add">();
  const sheets = useSheetStack();
  const [rowDetails] = useState(createRowDetailStore);
  const [detailKey] = useState(() =>
    rowDetails.put({
      title: "Product",
      row: { id: "p1", values: {} },
      entries: [],
      actions: [
        { id: "move", label: "Move", opensDrawer: true, onTrigger: () => setOpen("action") },
        {
          id: "edit",
          label: "Edit",
          icon: "pencil",
          opensDrawer: true,
          onTrigger: () => setOpen("action"),
        },
      ],
      origin: { nav: undefined, sheets },
    }),
  );
  const props = {
    route: { params: { detailKey } },
    navigation: { setOptions, isFocused: () => true, goBack },
    rowDetails,
  } as unknown as ComponentProps<typeof RowDetailScreen>;
  return (
    <>
      <RowDetailScreen {...props} />
      <button type="button" onClick={() => setOpen("add")}>
        Add sub-row
      </button>
      {headerSheet({
        visible: open !== undefined,
        onClose: () => setOpen(undefined),
        children: (
          <button type="button" onClick={() => setOpen(undefined)}>
            Save
          </button>
        ),
      })}
    </>
  );
}

describe("the sheets over a row's page", () => {
  async function openMove() {
    goBack.mockClear();
    await showInStack(<ListWithRowPage />);
    await userEvent.click(screen.getByTestId("row-detail-action-move"));
    await settle();
  }

  test("a saved action leaves the page", async () => {
    await openMove();
    await tap("button", "Save");
    await settle();
    expect(goBack).toHaveBeenCalledTimes(1);
  });

  test("the edit button in the header opens its sheet over the page and leaves only once saved", async () => {
    goBack.mockClear();
    await showInStack(<ListWithRowPage />);
    pressEditInHeader();
    await settle();
    expect(goBack).not.toHaveBeenCalled();
    await tap("button", "Save");
    await settle();
    expect(goBack).toHaveBeenCalledTimes(1);
  });

  test("a cancelled action keeps it, also after a sub-row was added next", async () => {
    await openMove();
    const left = leftItem();
    if (left?.type !== "button") throw new Error("the sheet has no left button");
    act(() => left.onPress());
    await tap("button", "Add sub-row");
    await settle();
    await tap("button", "Save");
    await settle();
    expect(goBack).not.toHaveBeenCalled();
  });
});
