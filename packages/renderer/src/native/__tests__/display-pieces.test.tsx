import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import { type ReactNode, useState } from "react";
import type { ConfigCascadeViewProps } from "../../primitives.tsx";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { Linking } = await import("react-native");
const { NativeConfigCascadeView, NativeConfigSourceBadge } = await import("../config-display.tsx");
const { NativeJsonView } = await import("../json-view.tsx");
const { NativeMetricBand } = await import("../metric-band.tsx");
const { NativeMetric } = await import("../metric.tsx");
const { NativeSecretReveal, NativePromoPanel } = await import("../share-panels.tsx");
const { NativeMonthInput, NativeRangeInput, monthAndYearText } = await import(
  "../month-range-input.tsx"
);
const { FieldLabelContext } = await import("../field-context.ts");
const { createGapCollector } = await import("../gaps.ts");
const { GapCollectorProvider } = await import("../placeholders.tsx");
const { finishModalCloseAnimation } = await import("./modal-animation.ts");

afterEach(() => {
  cleanup();
});

describe("ConfigSourceBadge native", () => {
  test("shows the label of the source", () => {
    render(<NativeConfigSourceBadge source="tenant-row" />);
    expect(screen.getByTestId("config-source-badge").textContent).toBe("Tenant");
  });

  test("a tenant screen hides operator sources behind the default label", () => {
    render(<NativeConfigSourceBadge source="system-row" screenScope="tenant" />);
    expect(screen.getByTestId("config-source-badge").textContent).toBe("Default");
  });

  test("a system screen keeps the operator source", () => {
    render(<NativeConfigSourceBadge source="app-override" screenScope="system" />);
    expect(screen.getByTestId("config-source-badge").textContent).toBe("App override");
  });
});

const TENANT_CASCADE: ConfigCascadeViewProps["cascade"] = {
  value: 5,
  source: "tenant-row",
  levels: [
    { label: "Tenant", value: 5, source: "tenant-row", isActive: true, hasValue: true },
    { label: "System", value: undefined, source: "system-row", isActive: false, hasValue: false },
    { label: "Default", value: 3, source: "default", isActive: false, hasValue: true },
  ],
};

describe("ConfigCascadeView native", () => {
  test("names the origin, lists the levels and marks the one in use", () => {
    render(<NativeConfigCascadeView cascade={TENANT_CASCADE} screenScope="tenant" />);
    expect(screen.getByTestId("config-cascade-origin").textContent).toBe(
      "Set for this tenant. Default is 3.",
    );
    const own = screen.getByTestId("config-cascade-level-tenant-row");
    expect(own.textContent).toContain("5");
    expect(own.textContent).toContain("in use");
    const fallback = screen.getByTestId("config-cascade-level-default");
    expect(fallback.textContent).toContain("3");
    expect(fallback.textContent).not.toContain("in use");
  });

  test("reset hands key and scope back; without a key there is no reset", async () => {
    const user = userEvent.setup();
    const onReset = mock((_key: string, _scope: string) => {});
    const { rerender } = render(
      <NativeConfigCascadeView
        cascade={TENANT_CASCADE}
        screenScope="tenant"
        onReset={onReset}
        qualifiedKey="app.limit"
      />,
    );
    await user.click(screen.getByRole("button", { name: "Reset to default" }));
    expect(onReset).toHaveBeenCalledWith("app.limit", "tenant");
    rerender(<NativeConfigCascadeView cascade={TENANT_CASCADE} screenScope="tenant" />);
    expect(screen.queryByTestId("config-cascade-reset")).toBeNull();
  });

  test("an unset required key says so; compact drops the level list", () => {
    const empty: ConfigCascadeViewProps["cascade"] = {
      value: undefined,
      source: "missing",
      levels: [
        {
          label: "Tenant",
          value: undefined,
          source: "tenant-row",
          isActive: false,
          hasValue: false,
        },
        { label: "Missing", value: undefined, source: "missing", isActive: true, hasValue: false },
      ],
    };
    render(<NativeConfigCascadeView cascade={empty} screenScope="tenant" required />);
    expect(screen.getByTestId("config-cascade-origin").textContent).toBe("Not set. Required.");
    cleanup();
    render(<NativeConfigCascadeView cascade={TENANT_CASCADE} screenScope="tenant" compact />);
    expect(screen.queryByTestId("config-cascade-level-tenant-row")).toBeNull();
  });
});

describe("JsonView native", () => {
  test("pretty-prints with the given indent", () => {
    render(<NativeJsonView testId="json" value={{ name: "x", list: [1, 2] }} indent={4} />);
    expect(screen.getByTestId("json").textContent).toContain('{\n    "name": "x"');
  });

  test("a circular reference and a BigInt do not throw", () => {
    const loop: Record<string, unknown> = { id: 1n };
    loop["self"] = loop;
    render(<NativeJsonView testId="json" value={loop} />);
    const text = screen.getByTestId("json").textContent ?? "";
    expect(text).toContain('"id": "1n"');
    expect(text).toContain("[Circular]");
  });
});

describe("MetricBand native", () => {
  test("shows subtitle, lead and every metric", () => {
    render(
      <NativeMetricBand testId="band" lead={<span>Lead</span>} subtitle="Q3 overview" tiles>
        <NativeMetric tile label="Revenue" value="12" />
        <NativeMetric tile label="Orders" value="7" />
      </NativeMetricBand>,
    );
    const band = screen.getByTestId("band");
    for (const text of ["Lead", "Q3 overview", "Revenue", "12", "Orders", "7"]) {
      expect(band.textContent).toContain(text);
    }
  });

  test("a band without metrics shows only its subtitle", () => {
    render(
      <NativeMetricBand testId="band" subtitle="Only text">
        {null}
      </NativeMetricBand>,
    );
    expect(screen.getByTestId("band").textContent).toBe("Only text");
  });
});

const SECRETS = [
  { label: "Token", value: "hunter2", copyable: true, multiline: false },
  { label: "Codes", value: "aaa\nbbb", copyable: false, multiline: true },
];

describe("SecretReveal native", () => {
  test("values are masked until the row is pressed, and masked again by a second press", async () => {
    const user = userEvent.setup();
    render(<NativeSecretReveal values={SECRETS} copyLabel="Copy" copiedLabel="Copied" />);
    expect(screen.queryByText("hunter2")).toBeNull();
    await user.click(screen.getByRole("button", { name: /(Show|Hide): Token/ }));
    screen.getByText("hunter2");
    expect(screen.queryByText(/aaa/)).toBeNull();
    await user.click(screen.getByRole("button", { name: /(Show|Hide): Token/ }));
    expect(screen.queryByText("hunter2")).toBeNull();
  });

  test("a copyable value without a clipboard binding draws no copy control and reports no gap", () => {
    const collector = createGapCollector();
    render(
      <GapCollectorProvider collector={collector}>
        <NativeSecretReveal values={SECRETS} copyLabel="Copy" copiedLabel="Copied" />
      </GapCollectorProvider>,
    );
    expect(collector.names()).toEqual([]);
    expect(screen.queryByRole("button", { name: /^Copy/ })).toBeNull();
  });
});

describe("PromoPanel native", () => {
  test("shows eyebrow, title, content and runs the action", async () => {
    const user = userEvent.setup();
    const onClick = mock(() => {});
    render(
      <NativePromoPanel
        testId="promo"
        eyebrow="Offer"
        title="Create an account"
        action={{ label: "Sign up", onClick }}
      >
        <span>Keep your data</span>
      </NativePromoPanel>,
    );
    const panel = screen.getByTestId("promo");
    for (const text of ["Offer", "Create an account", "Keep your data"]) {
      expect(panel.textContent).toContain(text);
    }
    await user.click(screen.getByRole("button", { name: "Sign up" }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  test("a link action opens the address", async () => {
    const user = userEvent.setup();
    const open = spyOn(Linking, "openURL").mockResolvedValue(undefined);
    render(<NativePromoPanel title="T" action={{ label: "Go", href: "https://example.test/x" }} />);
    await user.click(screen.getByRole("button", { name: "Go" }));
    expect(open).toHaveBeenCalledWith("https://example.test/x");
    open.mockRestore();
  });
});

function MonthHarness({
  initial,
  onChange,
}: {
  readonly initial: string;
  readonly onChange?: (next: string) => void;
}): ReactNode {
  const [value, setValue] = useState(initial);
  return (
    <FieldLabelContext.Provider value="Period">
      <NativeMonthInput
        kind="month"
        id="period"
        name="period"
        value={value}
        onChange={(next) => {
          setValue(next);
          onChange?.(next);
        }}
      />
    </FieldLabelContext.Provider>
  );
}

describe("month input native", () => {
  test("month and year follow the order of the locale", () => {
    expect(monthAndYearText("de", { year: 2026, month: 1 })).toBe("Januar 2026");
    expect(monthAndYearText("en", { year: 2026, month: 1 })).toBe("January 2026");
  });

  test("an empty value shows the placeholder word, a set one shows the year", () => {
    const { unmount } = render(<MonthHarness initial="" />);
    expect(screen.getByRole("combobox", { name: "Period" }).textContent).toContain("None");
    unmount();
    render(<MonthHarness initial="2026-03" />);
    expect(screen.getByRole("combobox", { name: "Period" }).textContent).toContain("2026");
  });

  test("picking a month emits yyyy-mm and closes the sheet", async () => {
    const user = userEvent.setup();
    const onChange = mock((_next: string) => {});
    render(<MonthHarness initial="2026-01" onChange={onChange} />);
    await user.click(screen.getByRole("combobox", { name: "Period" }));
    expect(screen.getAllByRole("option")).toHaveLength(12);
    expect(screen.getAllByRole("option")[0]?.getAttribute("aria-selected")).toBe("true");
    await user.click(screen.getAllByRole("option")[2] as HTMLElement);
    expect(onChange).toHaveBeenCalledWith("2026-03");
    await finishModalCloseAnimation();
    expect(screen.queryByRole("option")).toBeNull();
  });

  test("the year switcher moves the months to another year", async () => {
    const user = userEvent.setup();
    const onChange = mock((_next: string) => {});
    render(<MonthHarness initial="2026-01" onChange={onChange} />);
    await user.click(screen.getByRole("combobox", { name: "Period" }));
    await user.click(screen.getByRole("button", { name: "Next year" }));
    screen.getByRole("heading", { name: "2027" });
    expect(screen.getAllByRole("option")[0]?.getAttribute("aria-selected")).not.toBe("true");
    await user.click(screen.getAllByRole("option")[11] as HTMLElement);
    expect(onChange).toHaveBeenCalledWith("2027-12");
  });

  test("a disabled month field opens nothing", async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    render(
      <FieldLabelContext.Provider value="Period">
        <NativeMonthInput kind="month" id="p" name="p" value="" onChange={() => {}} disabled />
      </FieldLabelContext.Provider>,
    );
    await user.click(screen.getByRole("combobox", { name: "Period" }));
    expect(screen.queryByRole("option")).toBeNull();
  });
});

function RangeHarness({
  onChange,
  ...rest
}: {
  readonly min: number;
  readonly max: number;
  readonly step?: number;
  readonly initial: number;
  readonly onChange?: (next: number) => void;
  readonly disabled?: boolean;
}): ReactNode {
  const [value, setValue] = useState(rest.initial);
  return (
    <NativeRangeInput
      kind="range"
      id="volume"
      name="volume"
      min={rest.min}
      max={rest.max}
      {...(rest.step !== undefined && { step: rest.step })}
      {...(rest.disabled !== undefined && { disabled: rest.disabled })}
      value={value}
      onChange={(next) => {
        setValue(next);
        onChange?.(next);
      }}
    />
  );
}

describe("range input native", () => {
  test("plus and minus move by the step", async () => {
    const user = userEvent.setup();
    const onChange = mock((_next: number) => {});
    render(<RangeHarness min={0} max={10} step={2} initial={4} onChange={onChange} />);
    await user.click(screen.getByRole("button", { name: "Increase" }));
    expect(onChange).toHaveBeenLastCalledWith(6);
    await user.click(screen.getByRole("button", { name: "Decrease" }));
    await user.click(screen.getByRole("button", { name: "Decrease" }));
    expect(onChange).toHaveBeenLastCalledWith(4 - 2);
    expect(screen.getByTestId("volume-value").textContent).toBe("2");
  });

  test("the bounds disable the button that would leave them", () => {
    const { unmount } = render(<RangeHarness min={1} max={3} initial={1} />);
    expect(screen.getByRole("button", { name: "Decrease" }).getAttribute("aria-disabled")).toBe(
      "true",
    );
    expect(screen.getByRole("button", { name: "Increase" }).getAttribute("aria-disabled")).not.toBe(
      "true",
    );
    unmount();
    render(<RangeHarness min={1} max={3} initial={3} />);
    expect(screen.getByRole("button", { name: "Increase" }).getAttribute("aria-disabled")).toBe(
      "true",
    );
  });

  test("a fractional step does not drift", async () => {
    const user = userEvent.setup();
    const onChange = mock((_next: number) => {});
    render(<RangeHarness min={0} max={1} step={0.1} initial={0.2} onChange={onChange} />);
    await user.click(screen.getByRole("button", { name: "Increase" }));
    expect(onChange).toHaveBeenCalledWith(0.3);
  });

  test("a disabled range cannot be changed", () => {
    render(<RangeHarness min={0} max={10} initial={5} disabled />);
    expect(screen.getByRole("button", { name: "Increase" }).getAttribute("aria-disabled")).toBe(
      "true",
    );
    expect(screen.getByRole("button", { name: "Decrease" }).getAttribute("aria-disabled")).toBe(
      "true",
    );
  });
});
