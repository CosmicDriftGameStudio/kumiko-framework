// projectionDetail chart section (with a threshold line) and copyable detail fields / action-form facts.

import { afterEach, describe, expect, test } from "bun:test";
import type {
  ActionFormScreenDefinition,
  ProjectionDetailScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import userEvent from "@testing-library/user-event";
import type { FeatureSchema, NavApi } from "../../index.ts";
import { DispatcherProvider, KumikoScreen, NavProvider } from "../../index.ts";
import { day1, dayPoints, windowEndMs } from "./_dashboard-test-helpers.tsx";
import { createMockDispatcher, render, screen, waitFor } from "./test-utils.tsx";

const navApi: NavApi = {
  route: undefined,
  navigate: () => {},
  replace: () => {},
  hrefFor: () => "",
  searchParams: {},
  setSearchParams: () => {},
};

const written: string[] = [];
const originalClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");

function stubClipboard(): void {
  written.length = 0;
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: async (text: string) => void written.push(text) },
  });
}

afterEach(() => {
  if (originalClipboard) Object.defineProperty(navigator, "clipboard", originalClipboard);
});

const detail = {
  id: "server-detail",
  type: "projectionDetail",
  query: "ops:query:server:detail",
  layout: {
    mode: "tabs",
    sections: [
      {
        id: "overview",
        title: "Overview",
        fields: [{ field: "token", copyable: true }, { field: "empty", copyable: true }, "name"],
      },
      {
        id: "overview",
        kind: "chart",
        title: "Load",
        subtitle: "Last days",
        field: "load",
        actions: [
          { kind: "navigate", id: "change-size", label: "Change size", screen: "server-resize" },
        ],
        chart: {
          chart: "timeseries",
          thresholds: [{ value: 90, label: "Limit", tone: "bad" }],
        },
      },
    ],
  },
} as unknown as ProjectionDetailScreenDefinition;

const schema: FeatureSchema = { featureName: "ops", entities: {}, screens: [detail] };

function renderDetail(): void {
  const dispatcher = createMockDispatcher({
    query: async () => ({
      isSuccess: true,
      data: {
        id: "s1",
        name: "web-1",
        token: "tok-123",
        empty: "",
        load: {
          windowStartMs: day1,
          windowEndMs,
          points: dayPoints([10, 40, 70]),
        },
      },
    }),
  });
  render(
    <NavProvider value={navApi}>
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen schema={schema} qn="ops:screen:server-detail" entityId="s1" />
      </DispatcherProvider>
    </NavProvider>,
  );
}

describe("projectionDetail chart section", () => {
  test("renders title, the chart from the detail field and the threshold label", async () => {
    renderDetail();
    await screen.findByText("web-1");
    expect(screen.getByTestId("chart-section-title").textContent).toBe("Load");
    screen.getByText("Last days");
    const limit = await waitFor(() => {
      const el = document.querySelector("[data-reference-label]");
      if (el === null) throw new Error("no reference label");
      return el;
    });
    expect(limit.textContent).toBe("Limit");
  });

  test("puts the section action button in the chart card's title row", async () => {
    renderDetail();
    await screen.findByText("web-1");
    const title = screen.getByTestId("chart-section-title");
    const button = await screen.findByRole("button", { name: /Change size/ });
    expect(title.parentElement?.parentElement?.contains(button)).toBe(true);
  });
});

describe("copyable detail field", () => {
  test("copy button copies the value; an empty value gets none", async () => {
    stubClipboard();
    renderDetail();
    await screen.findByText("tok-123");
    expect(screen.queryByTestId("field-copy-empty")).toBeNull();
    await userEvent.click(await screen.findByTestId("field-copy-token"));
    await waitFor(() => expect(written).toEqual(["tok-123"]));
  });
});

describe("copyable action-form fact", () => {
  test("success fact gets a copy button", async () => {
    stubClipboard();
    const run = {
      id: "run",
      type: "actionForm",
      handler: "ops:write:run",
      fields: { name: { type: "text", required: true } },
      layout: { sections: [{ fields: ["name"] }] },
      successFacts: [{ field: "code", label: "ops.fact.code", copyable: true }],
    } as unknown as ActionFormScreenDefinition;
    const formSchema: FeatureSchema = {
      featureName: "ops",
      entities: {},
      screens: [run] as unknown as FeatureSchema["screens"],
    };
    render(
      <DispatcherProvider
        dispatcher={createMockDispatcher({
          write: async () => ({ isSuccess: true, data: { code: "AB-1" } }),
        })}
      >
        <NavProvider value={{ ...navApi, route: { screenId: "ops:screen:run" } }}>
          <KumikoScreen schema={formSchema} qn="ops:screen:run" translate={(k) => k} />
        </NavProvider>
      </DispatcherProvider>,
    );
    await userEvent.type(await screen.findByRole("textbox"), "x");
    await userEvent.click(screen.getByRole("button", { name: /submit|save|run/i }));
    await userEvent.click(await screen.findByTestId("key-value-copy-0"));
    await waitFor(() => expect(written).toEqual(["AB-1"]));
  });
});
