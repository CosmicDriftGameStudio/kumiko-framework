import { afterEach, describe, expect, mock, test } from "bun:test";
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

const { IosSplit, IosSplitInset } = await import("../ios-split.tsx");

afterEach(cleanup);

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
});
