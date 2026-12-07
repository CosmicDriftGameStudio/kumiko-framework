import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { cleanup, fireEvent, screen } from "@testing-library/react";
import type { ComponentType } from "react";
import { type NavApi, NavProvider } from "../../app/nav.tsx";
import type {
  BannerProps,
  EmptyStateProps,
  KeyValueListProps,
  LinkProps,
  MetricProps,
  ProgressProps,
  StatusBadgeProps,
} from "../../primitives.tsx";
import { render } from "../../web/__tests__/test-utils.tsx";
import { defaultPrimitives } from "../../web/primitives/index.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { Linking } = await import("react-native");
const { NativeBanner } = await import("../banner.tsx");
const { NativeEmptyState } = await import("../empty-state.tsx");
const { NativeKeyValueList } = await import("../key-value-list.tsx");
const { NativeLink } = await import("../link.tsx");
const { NativeMetric } = await import("../metric.tsx");
const { NativeProgress } = await import("../progress.tsx");
const { NativeStatusBadge } = await import("../status-badge.tsx");
const { createGapCollector } = await import("../gaps.ts");
const { GapCollectorProvider } = await import("../placeholders.tsx");

afterEach(() => {
  cleanup();
  mock.restore();
});

function describeBannerContract(name: string, Banner: ComponentType<BannerProps>): void {
  describe(`Banner contract: ${name}`, () => {
    test("shows title, text and action; the action calls its callback", () => {
      const onReload = mock(() => {});
      render(
        <Banner
          variant="warning"
          title="Offline"
          actions={
            <button type="button" onClick={onReload}>
              Reload
            </button>
          }
        >
          Changes are kept
        </Banner>,
      );
      screen.getByText("Offline");
      screen.getByText("Changes are kept");
      fireEvent.click(screen.getByText("Reload"));
      expect(onReload).toHaveBeenCalledTimes(1);
    });

    test("an error is announced as an alert, an info is not", () => {
      render(<Banner variant="error">Conflict</Banner>);
      screen.getByRole("alert");
      cleanup();
      render(<Banner variant="info">Nothing</Banner>);
      expect(screen.queryByRole("alert")).toBeNull();
    });

    test("parts render their texts", () => {
      render(
        <Banner parts={[{ text: "Saved " }, { text: "3 rows", strong: true }, { text: "." }]} />,
      );
      screen.getByText("3 rows");
    });
  });
}

function describeStatusBadgeContract(name: string, Badge: ComponentType<StatusBadgeProps>): void {
  describe(`StatusBadge contract: ${name}`, () => {
    test("the value text is shown, whatever the tone", () => {
      render(<Badge value="Overdue" tone="bad" testId="badge" />);
      screen.getByText("Overdue");
      screen.getByTestId("badge");
    });
  });
}

function describeEmptyStateContract(
  name: string,
  EmptyState: ComponentType<EmptyStateProps>,
): void {
  describe(`EmptyState contract: ${name}`, () => {
    test("title, description and action are shown; the action calls its callback", () => {
      const onBack = mock(() => {});
      render(
        <EmptyState
          icon="not-found"
          title="Not found"
          description="It was removed"
          testId="empty"
          actions={
            <button type="button" onClick={onBack}>
              Back
            </button>
          }
        />,
      );
      screen.getByText("Not found");
      screen.getByText("It was removed");
      screen.getByTestId("empty-title");
      fireEvent.click(screen.getByText("Back"));
      expect(onBack).toHaveBeenCalledTimes(1);
    });
  });
}

function describeKeyValueListContract(
  name: string,
  KeyValueList: ComponentType<KeyValueListProps>,
): void {
  describe(`KeyValueList contract: ${name}`, () => {
    test("every row shows its label and value, long values included", () => {
      const long = "A very long address line that has to wrap instead of being cut off";
      render(
        <KeyValueList
          rows={[
            { key: "city", label: "City", value: "Berlin" },
            { key: "addr", label: "Address", value: long, emphasize: true },
          ]}
        />,
      );
      screen.getByText("City");
      screen.getByText("Berlin");
      screen.getByText("Address");
      screen.getByText(long);
    });
  });
}

function describeProgressContract(name: string, Progress: ComponentType<ProgressProps>): void {
  describe(`Progress contract: ${name}`, () => {
    test("exposes role, name and the value as a percentage", () => {
      render(<Progress value={0.4} ariaLabel="Upload" />);
      const bar = screen.getByRole("progressbar", { name: "Upload" });
      expect(bar.getAttribute("aria-valuenow")).toBe("40");
      expect(bar.getAttribute("aria-valuemin")).toBe("0");
      expect(bar.getAttribute("aria-valuemax")).toBe("100");
    });

    test("clamps out-of-range and non-finite values", () => {
      render(<Progress value={3} testId="over" />);
      expect(screen.getByTestId("over").getAttribute("aria-valuenow")).toBe("100");
      render(<Progress value={Number.NaN} testId="nan" />);
      expect(screen.getByTestId("nan").getAttribute("aria-valuenow")).toBe("0");
    });
  });
}

function describeMetricContract(name: string, Metric: ComponentType<MetricProps>): void {
  describe(`Metric contract: ${name}`, () => {
    test.each([false, true])("label, value and sub line are shown (tile %p)", (tile) => {
      render(<Metric label="Open" value="12" sub="of 40" tile={tile} testId="metric" />);
      screen.getByText("Open");
      screen.getByText("12");
      screen.getByText("of 40");
    });

    test("a press calls onPress", () => {
      const onPress = mock(() => {});
      render(<Metric label="Open" value="12" onPress={onPress} />);
      fireEvent.click(screen.getByText("12"));
      expect(onPress).toHaveBeenCalledTimes(1);
    });
  });
}

function describeLinkContract(name: string, Link: ComponentType<LinkProps>): void {
  describe(`Link contract: ${name}`, () => {
    test("is a link with its text, found by role and name", () => {
      render(<Link href="/settings">Settings</Link>);
      screen.getByRole("link", { name: "Settings" });
    });

    test("onPress is called on a tap", () => {
      const onPress = mock(() => {});
      render(
        <Link href="/settings" onPress={onPress}>
          Settings
        </Link>,
      );
      fireEvent.click(screen.getByRole("link", { name: "Settings" }));
      expect(onPress).toHaveBeenCalledTimes(1);
    });
  });
}

describeBannerContract("web", defaultPrimitives.Banner);
describeBannerContract("native", NativeBanner);
describeStatusBadgeContract("web", defaultPrimitives.StatusBadge);
describeStatusBadgeContract("native", NativeStatusBadge);
describeEmptyStateContract("web", defaultPrimitives.EmptyState);
describeEmptyStateContract("native", NativeEmptyState);
describeKeyValueListContract("web", defaultPrimitives.KeyValueList);
describeKeyValueListContract("native", NativeKeyValueList);
describeProgressContract("web", defaultPrimitives.Progress);
describeProgressContract("native", NativeProgress);
describeMetricContract("web", defaultPrimitives.Metric);
describeMetricContract("native", NativeMetric);
describeLinkContract("web", defaultPrimitives.Link);
describeLinkContract("native", NativeLink);

function fakeNav(navigate: NavApi["navigate"]): NavApi {
  return {
    route: undefined,
    navigate,
    replace: () => {},
    hrefFor: () => "",
    searchParams: {},
    setSearchParams: () => {},
  };
}

describe("NativeLink targets", () => {
  test("an external address opens through Linking", () => {
    const open = spyOn(Linking, "openURL").mockResolvedValue();
    render(<NativeLink href="https://kumiko.rocks/docs">Docs</NativeLink>);
    fireEvent.click(screen.getByRole("link", { name: "Docs" }));
    expect(open).toHaveBeenCalledWith("https://kumiko.rocks/docs");
  });

  test("an internal path navigates inside the app and does not open Linking", () => {
    const open = spyOn(Linking, "openURL").mockResolvedValue();
    const navigate = mock(() => {});
    render(
      <NavProvider value={fakeNav(navigate)}>
        <NativeLink href="/task-edit/abc?tab=notes">Task</NativeLink>
      </NavProvider>,
    );
    fireEvent.click(screen.getByRole("link", { name: "Task" }));
    expect(navigate).toHaveBeenCalledWith(
      { screenId: "task-edit", entityId: "abc" },
      { searchParams: { tab: "notes" } },
    );
    expect(open).not.toHaveBeenCalled();
  });

  test("an unsafe address is neither opened nor navigated", () => {
    const scheme = "javascript";
    const open = spyOn(Linking, "openURL").mockResolvedValue();
    const navigate = mock(() => {});
    render(
      <NavProvider value={fakeNav(navigate)}>
        <NativeLink href={`${scheme}:alert(1)`}>Bad</NativeLink>
      </NavProvider>,
    );
    fireEvent.click(screen.getByRole("link", { name: "Bad" }));
    expect(open).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });
});

describe("gaps of the native display primitives", () => {
  function reported(node: React.ReactNode): readonly string[] {
    const collector = createGapCollector();
    render(<GapCollectorProvider collector={collector}>{node}</GapCollectorProvider>);
    return collector.names();
  }

  test("a prop without a native form is reported, not dropped silently", () => {
    expect(reported(<NativeBanner icon="check">x</NativeBanner>)).toEqual(["Banner icon"]);
    expect(reported(<NativeMetric label="a" value="1" icon="check" />)).toEqual(["Metric icon"]);
    expect(reported(<NativeEmptyState icon="not-found" title="t" />)).toEqual(["EmptyState icon"]);
  });

  test("a copyable row without a clipboard binding draws no copy control and reports no gap", () => {
    expect(
      reported(
        <NativeKeyValueList
          rows={[{ key: "k", label: "l", value: "v", copyable: { label: "c", copiedLabel: "d" } }]}
        />,
      ),
    ).toEqual([]);
    expect(screen.queryByRole("button")).toBeNull();
  });

  test("props that are drawn report nothing", () => {
    expect(reported(<NativeBanner>x</NativeBanner>)).toEqual([]);
  });
});
