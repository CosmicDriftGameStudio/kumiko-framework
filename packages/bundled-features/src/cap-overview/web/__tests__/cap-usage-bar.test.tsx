import { describe, expect, test } from "bun:test";
import {
  createStaticLocaleResolver,
  LocaleProvider,
  PrimitivesProvider,
} from "@cosmicdrift/kumiko-renderer";
import { defaultPrimitives } from "@cosmicdrift/kumiko-renderer/web";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import type { CapUsage } from "../../types.ts";
import { CapUsageBar } from "../cap-usage-bar.tsx";

function Wrapper({ children }: { readonly children: ReactNode }): ReactNode {
  return (
    <LocaleProvider resolver={createStaticLocaleResolver()}>
      <PrimitivesProvider value={defaultPrimitives}>{children}</PrimitivesProvider>
    </LocaleProvider>
  );
}

function renderBar(usage: CapUsage, showLabel = true) {
  return render(
    <Wrapper>
      <CapUsageBar usage={usage} showLabel={showLabel} />
    </Wrapper>,
  );
}

function fillClass(): string | undefined {
  return screen.getByTestId("cap-usage-bar").firstElementChild?.className;
}

describe("CapUsageBar", () => {
  test("renders the not-measured text instead of a bar when used is null", () => {
    renderBar({ used: null, limit: 100, fraction: 0 }, false);

    expect(screen.queryByTestId("cap-usage-bar")).toBeNull();
    expect(screen.getByTestId("cap-usage-not-measured").textContent).toBe(
      "cap-overview.notMeasured",
    );
  });

  test.each<[string, CapUsage, string, readonly string[]]>([
    [
      "over the limit",
      { used: 120, limit: 100, fraction: 1.2 },
      "bg-status-critical",
      ["bg-primary"],
    ],
    [
      "exactly at the limit",
      { used: 5, limit: 5, fraction: 1 },
      "bg-status-warn",
      ["bg-status-critical"],
    ],
    [
      "well under the limit",
      { used: 4, limit: 100, fraction: 0.04 },
      "bg-primary",
      ["bg-status-critical"],
    ],
    [
      "in the warn zone",
      { used: 85, limit: 100, fraction: 0.85 },
      "bg-status-warn",
      ["bg-primary", "bg-status-critical"],
    ],
  ])("usage %s picks the fill class", (_zone, usage, wanted, forbidden) => {
    renderBar(usage, false);

    expect(fillClass()).toContain(wanted);
    for (const other of forbidden) expect(fillClass()).not.toContain(other);
  });

  test("renders the raw used count instead of a bar when limit is null (unlimited)", () => {
    renderBar({ used: 165, limit: null, fraction: 0 });

    expect(screen.queryByTestId("cap-usage-bar")).toBeNull();
    expect(screen.getByTestId("cap-usage-unlimited").textContent).toBe("cap-overview.unlimited");
  });

  test("renders nothing for an unlimited cap when showLabel is false", () => {
    renderBar({ used: 165, limit: null, fraction: 0 }, false);

    expect(screen.queryByTestId("cap-usage-bar")).toBeNull();
    expect(screen.queryByTestId("cap-usage-unlimited")).toBeNull();
  });

  test("not-measured wins over unlimited when both used and limit are null", () => {
    renderBar({ used: null, limit: null, fraction: 0 });

    screen.getByTestId("cap-usage-not-measured");
    expect(screen.queryByTestId("cap-usage-unlimited")).toBeNull();
  });

  test("limit 0 with usage above zero shows the used amount next to not-included", () => {
    renderBar({ used: 5, limit: 0, fraction: 0 });

    expect(screen.getByTestId("cap-usage-not-included-used").textContent).toContain(
      "cap-overview.notIncludedButUsed",
    );
    expect(screen.queryByTestId("cap-usage-not-included")).toBeNull();
  });

  test.each([null, 0])("limit 0 with used %p renders not-included", (used) => {
    renderBar({ used, limit: 0, fraction: 0 });

    expect(screen.getByTestId("cap-usage-not-included").textContent).toBe(
      "cap-overview.notIncluded",
    );
    expect(screen.queryByTestId("cap-usage-bar")).toBeNull();
    expect(screen.queryByTestId("cap-usage-not-measured")).toBeNull();
  });

  test("formats used and limit by unit and groups plain numbers", () => {
    const { unmount } = renderBar({ used: 1536, limit: 102400, fraction: 0.015, unit: "mb" });
    screen.getByText(/1\.5.GB \/ 100.GB/);
    unmount();

    renderBar({ used: 1500, limit: 150000, fraction: 0.01, unit: "count" });
    screen.getByText(/1,500 \/ 150,000/);
  });
});
