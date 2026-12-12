import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";

const hostProps: Record<string, unknown>[] = [];
function MockSplitHost({ children, ...props }: { readonly children: ReactNode }): ReactNode {
  hostProps.push(props);
  return <div data-testid="split-host">{children}</div>;
}
function MockColumn({ children }: { readonly children: ReactNode }): ReactNode {
  return <div data-testid="split-column">{children}</div>;
}
const safeAreaEdges: unknown[] = [];
function MockSafeArea({
  children,
  edges,
}: {
  readonly children: ReactNode;
  readonly edges: unknown;
}): ReactNode {
  safeAreaEdges.push(edges);
  return <div data-testid="safe-area">{children}</div>;
}
mock.module("react-native-screens/experimental", () => ({
  Split: { Host: MockSplitHost, Column: MockColumn, Inspector: MockColumn },
  SafeAreaView: MockSafeArea,
}));

await import("../../native/test-setup/react-native-web-alias.ts");
const { Dimensions } = await import("react-native");
const { IosSplit, IosSplitInset } = await import("../ios-split.tsx");

let windowSpy: { mockRestore(): void } | undefined;
afterEach(() => {
  windowSpy?.mockRestore();
  windowSpy = undefined;
  cleanup();
});

describe("IosSplitInset", () => {
  test("keeps a detail screen clear of the sidebar on both sides", () => {
    render(
      <IosSplitInset>
        <i data-testid="content" />
      </IosSplitInset>,
    );
    expect(screen.getByTestId("safe-area").querySelector('[data-testid="content"]')).toBeTruthy();
    expect(safeAreaEdges.at(-1)).toEqual({ left: true, right: true });
  });
});

describe("IosSplit", () => {
  test("lays the sidebar in the first column and the detail in the second, with the sidebar beside it", () => {
    render(<IosSplit sidebar={<i data-testid="side" />} detail={<i data-testid="main" />} />);
    const columns = screen.getAllByTestId("split-column");
    expect(columns).toHaveLength(2);
    expect(columns[0]?.querySelector('[data-testid="side"]')).toBeTruthy();
    expect(columns[1]?.querySelector('[data-testid="main"]')).toBeTruthy();
    expect(hostProps.at(-1)).toMatchObject({
      primaryBackgroundStyle: "sidebar",
      preferredSplitBehavior: "tile",
      preferredDisplayMode: "oneBesideSecondary",
      displayModeButtonVisibility: "always",
    });
  });

  test("reports whether the system left the sidebar shown or folded it away", () => {
    const seen: boolean[] = [];
    render(
      <IosSplit
        sidebar={<i />}
        detail={<i />}
        onSidebarVisibleChange={(shown) => seen.push(shown)}
      />,
    );
    const { onDisplayModeWillChange } = hostProps.at(-1) ?? {};
    if (typeof onDisplayModeWillChange !== "function") throw new Error("no display mode callback");
    onDisplayModeWillChange({ nativeEvent: { nextDisplayMode: "secondaryOnly" } });
    onDisplayModeWillChange({ nativeEvent: { nextDisplayMode: "oneBesideSecondary" } });
    expect(seen).toEqual([false, true]);
  });

  test("a portrait window narrows the sidebar to about 270 points, landscape keeps the wide one", () => {
    const sized = (width: number, height: number): void => {
      windowSpy?.mockRestore();
      windowSpy = spyOn(Dimensions, "get").mockReturnValue({
        width,
        height,
        scale: 2,
        fontScale: 1,
      });
    };
    sized(820, 1180);
    render(<IosSplit sidebar={<i />} detail={<i />} />);
    expect(hostProps.at(-1)?.["columnMetrics"]).toMatchObject({
      maximumPrimaryColumnWidth: 280,
      preferredPrimaryColumnWidthOrFraction: 270,
    });
    cleanup();
    sized(1180, 820);
    render(<IosSplit sidebar={<i />} detail={<i />} />);
    expect(hostProps.at(-1)?.["columnMetrics"]).toMatchObject({ maximumPrimaryColumnWidth: 400 });
  });
});
