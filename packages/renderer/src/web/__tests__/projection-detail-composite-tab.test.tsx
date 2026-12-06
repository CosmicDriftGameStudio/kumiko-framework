// One tab stacks a fields section, a relatedList and a stepList; a section with `visibleWhen`
// drops its tab while the record does not match.

import { describe, expect, test } from "bun:test";
import type { ProjectionDetailScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import type { FeatureSchema, NavApi } from "../../index.ts";
import { DispatcherProvider, KumikoScreen, NavProvider } from "../../index.ts";
import {
  createMockDispatcher,
  type MockQueryHandler,
  render,
  screen,
  waitFor,
} from "./test-utils.tsx";

const detail: ProjectionDetailScreenDefinition = {
  id: "request-detail",
  type: "projectionDetail",
  query: "swap:query:request:detail",
  layout: {
    mode: "tabs",
    sections: [
      { id: "overview", title: "Overview", fields: ["wish"] },
      {
        id: "overview",
        kind: "relatedList",
        title: "Your stock",
        query: "swap:query:request:stock",
        columns: [{ field: "name", label: "Name" }],
        readOnly: true,
      },
      { id: "overview", kind: "stepList", title: "How a swap works", field: "steps" },
      {
        id: "chat",
        title: "Chat",
        fields: ["wish"],
        visibleWhen: { field: "state", ne: "ended" },
      },
      { id: "history", title: "History", fields: ["wish"] },
    ],
  },
};

const schema: FeatureSchema = { featureName: "swap", entities: {}, screens: [detail] };

function renderRequest(state: string, tab?: string): void {
  const query: MockQueryHandler = async (type: string) =>
    type === "swap:query:request:detail"
      ? {
          isSuccess: true,
          data: {
            id: "r1",
            wish: "A red chair",
            state,
            steps: [
              {
                title: "Offer sent",
                status: "Done",
                statusTone: "ok",
                description: "Seller knows",
              },
              { title: "Meet up" },
              { description: "dropped: no title" },
            ],
          },
        }
      : {
          isSuccess: true,
          data: { rows: [{ id: "s1", name: "Oak table" }], nextCursor: null },
        };
  const navApi: NavApi = {
    route: undefined,
    navigate: () => {},
    replace: () => {},
    hrefFor: () => "",
    searchParams: tab === undefined ? {} : { tab },
    setSearchParams: () => {},
  };
  render(
    <NavProvider value={navApi}>
      <DispatcherProvider dispatcher={createMockDispatcher({ query })}>
        <KumikoScreen schema={schema} qn="swap:screen:request-detail" entityId="r1" />
      </DispatcherProvider>
    </NavProvider>,
  );
}

describe("stepList titleField", () => {
  const titled = (heading: unknown): void => {
    const stepScreen: ProjectionDetailScreenDefinition = {
      id: "request-detail",
      type: "projectionDetail",
      query: "swap:query:request:detail",
      layout: {
        sections: [
          {
            kind: "stepList",
            title: "How a swap works",
            titleField: "heading",
            field: "steps",
          },
        ],
      },
    };
    const query: MockQueryHandler = async () => ({
      isSuccess: true,
      data: { id: "r1", heading, steps: [{ title: "Offer sent" }] },
    });
    render(
      <DispatcherProvider dispatcher={createMockDispatcher({ query })}>
        <KumikoScreen
          schema={{ featureName: "swap", entities: {}, screens: [stepScreen] }}
          qn="swap:screen:request-detail"
          entityId="r1"
        />
      </DispatcherProvider>,
    );
  };

  test("the record field replaces the static title", async () => {
    titled("Rent increase 2027");
    await screen.findByText("Rent increase 2027");
    expect(screen.queryByText("How a swap works")).toBeNull();
  });

  test("an empty record field falls back to the static title", async () => {
    titled("");
    await screen.findByText("How a swap works");
  });
});

describe("projectionDetail composite tab", () => {
  test("an unknown ?tab opens the first tab", async () => {
    renderRequest("open", "no-such-tab");
    await screen.findByText("Oak table");
    expect(screen.getByRole("tab", { name: "Overview" }).getAttribute("aria-selected")).toBe(
      "true",
    );
  });

  test("the first tab shows fields, related list and numbered steps together", async () => {
    renderRequest("open");
    await waitFor(() => screen.getByText("A red chair"));
    await screen.findByText("Oak table");
    screen.getByText("Your stock");
    screen.getByText("How a swap works");
    screen.getByText("Offer sent");
    screen.getByText("Done");
    screen.getByText("Seller knows");
    screen.getByText("Meet up");
    expect(screen.queryByText("dropped: no title")).toBeNull();
    expect(screen.getByTestId("step-list-step-0").textContent).toContain("1");
    expect(screen.getByTestId("step-list-step-1").textContent).toContain("2");
  });

  test("the blocks of one tab share a single tab button", async () => {
    renderRequest("open");
    await waitFor(() => screen.getByText("A red chair"));
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "Overview",
      "Chat",
      "History",
    ]);
  });

  test("a tab whose visibleWhen does not match is gone from the strip", async () => {
    renderRequest("ended");
    await waitFor(() => screen.getByText("A red chair"));
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "Overview",
      "History",
    ]);
  });

  test("a ?tab= value pointing at a hidden tab falls back to the first visible one", async () => {
    renderRequest("ended", "chat");
    await screen.findByText("How a swap works");
  });
});
