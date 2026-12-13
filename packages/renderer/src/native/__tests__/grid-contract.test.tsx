import { afterEach, describe, expect, spyOn, test } from "bun:test";
import type { ComponentType } from "react";
import type { GridCellProps, GridProps, TextProps } from "../../primitives.tsx";
import { render, screen } from "../../web/__tests__/test-utils.tsx";
import { defaultPrimitives } from "../../web/primitives/index.tsx";

await import("../test-setup/react-native-web-alias.ts");
const reactNative = await import("react-native");
const { NativeGrid, NativeGridCell } = await import("../grid.tsx");
const { NativeText } = await import("../text.tsx");

const PHONE_WIDTH = 390;
const TABLET_WIDTH = 820;

type Binding = {
  readonly Grid: ComponentType<GridProps>;
  readonly GridCell: ComponentType<GridCellProps>;
  readonly Text: ComponentType<TextProps>;
};

function describeGridContract(name: string, { Grid, GridCell, Text }: Binding): void {
  describe(`Grid contract: ${name}`, () => {
    test("all cells show their children and the grid its testId", () => {
      render(
        <Grid columns={2} testId="grid">
          <GridCell>
            <Text>First</Text>
          </GridCell>
          <GridCell span={2}>
            <Text>Second</Text>
          </GridCell>
        </Grid>,
      );
      screen.getByTestId("grid");
      screen.getByText("First");
      screen.getByText("Second");
    });

    test("auto columns, list, flow and facts layouts keep every child", () => {
      render(
        <>
          <Grid columns="auto" tight>
            <Text>Chip A</Text>
            <Text>Chip B</Text>
          </Grid>
          <Grid columns={1} list>
            <Text>Row A</Text>
            <Text>Row B</Text>
          </Grid>
          <Grid columns={3} flow>
            <GridCell width="full">
              <Text>Wide field</Text>
            </GridCell>
            <GridCell width="number">
              <Text>Number field</Text>
            </GridCell>
          </Grid>
          <Grid columns={3} facts>
            <Text>Fact A</Text>
            <Text>Fact B</Text>
          </Grid>
        </>,
      );
      for (const text of [
        "Chip A",
        "Chip B",
        "Row A",
        "Row B",
        "Wide field",
        "Number field",
        "Fact A",
        "Fact B",
      ]) {
        screen.getByText(text);
      }
    });

    test("legend shows each term with its explanation", () => {
      render(
        <Grid columns={2} legend>
          <Text>Term one</Text>
          <Text>Explained one</Text>
          <Text>Term two</Text>
          <Text>Explained two</Text>
        </Grid>,
      );
      for (const text of ["Term one", "Explained one", "Term two", "Explained two"]) {
        screen.getByText(text);
      }
    });

    test("ariaLabelledBy makes the grid a group named by that element", () => {
      render(
        <>
          <span id="choices-label">Choices</span>
          <Grid columns={1} ariaLabelledBy="choices-label">
            <Text>Option</Text>
          </Grid>
        </>,
      );
      screen.getByRole("group", { name: "Choices" });
    });
  });
}

describeGridContract("web", {
  Grid: defaultPrimitives.Grid,
  GridCell: defaultPrimitives.GridCell,
  Text: defaultPrimitives.Text,
});
describeGridContract("native", { Grid: NativeGrid, GridCell: NativeGridCell, Text: NativeText });

describe("GridCell native layout by window width", () => {
  let windowSize: { mockRestore: () => void } | undefined;
  afterEach(() => windowSize?.mockRestore());

  function showWindowOfWidth(width: number): void {
    windowSize = spyOn(reactNative.Dimensions, "get").mockReturnValue({
      width,
      height: 900,
      scale: 1,
      fontScale: 1,
    });
  }

  function renderHideOnNarrowGrid(): void {
    render(
      <NativeGrid columns={2}>
        <NativeGridCell hideOnNarrow>
          <NativeText>Secondary column</NativeText>
        </NativeGridCell>
        <NativeGridCell>
          <NativeText>Main column</NativeText>
        </NativeGridCell>
      </NativeGrid>,
    );
  }

  test("hideOnNarrow hides the cell on a phone", () => {
    showWindowOfWidth(PHONE_WIDTH);
    renderHideOnNarrowGrid();
    screen.getByText("Main column");
    expect(screen.queryByText("Secondary column")).toBeNull();
  });

  test("form fields stay one column on an iPad, so neighbours share one card", () => {
    showWindowOfWidth(TABLET_WIDTH);
    const os = reactNative.Platform.OS;
    Object.defineProperty(reactNative.Platform, "OS", { value: "ios", configurable: true });
    try {
      renderHideOnNarrowGrid();
      const cell = screen.getByText("Main column").parentElement;
      expect(cell?.style.width).toBe("");
    } finally {
      Object.defineProperty(reactNative.Platform, "OS", { value: os, configurable: true });
    }
  });

  test("hideOnNarrow shows the cell on a tablet", () => {
    showWindowOfWidth(TABLET_WIDTH);
    renderHideOnNarrowGrid();
    screen.getByText("Main column");
    screen.getByText("Secondary column");
  });
});
