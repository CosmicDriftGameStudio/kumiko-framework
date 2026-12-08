import { afterEach, describe, expect, mock, test } from "bun:test";
import type { ComponentProps } from "react";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { RowDetailScreen } = await import("../row-detail-screen.tsx");
const { createRowDetailStore } = await import("../row-detail-store.ts");

afterEach(cleanup);

describe("the stack route of a row's detail page", () => {
  test("the edit action reaches the navigation bar as a right item and is no row", () => {
    const onEdit = mock(() => {});
    const rowDetails = createRowDetailStore();
    const detailKey = rowDetails.put({
      title: "Public API",
      row: { id: "m1", values: {} },
      entries: [],
      actions: [{ id: "edit", label: "Bearbeiten", icon: "pencil", onTrigger: onEdit }],
    });
    const setOptions = mock((_options: Record<string, unknown>) => {});
    const navigation = { setOptions, isFocused: () => true, goBack: () => {} };
    render(
      <RowDetailScreen
        {...({
          route: { key: "r", name: "rowDetail", params: { detailKey } },
          navigation,
          rowDetails,
        } as unknown as ComponentProps<typeof RowDetailScreen>)}
      />,
    );
    expect(screen.queryByTestId("row-detail-action-edit")).toBeNull();
    const items = setOptions.mock.calls
      .map(([options]) => options["unstable_headerRightItems"])
      .filter((factory) => typeof factory === "function");
    const shown = (items.at(-1) as () => { label: string }[])();
    expect(shown.map((item) => item.label)).toEqual(["Edit"]);
  });
});
