import { describe, expect, test } from "bun:test";
import type { FeatureSchema, NavApi } from "../../index.ts";
import { DispatcherProvider, NavProvider } from "../../index.ts";
import { NavTree } from "../layout/nav-tree.tsx";
import { createMockDispatcher, renderWithSidebar as render, screen } from "./test-utils.tsx";

const nav: NavApi = {
  route: { screenId: "inbox" },
  navigate: () => {},
  replace: () => {},
  hrefFor: () => "",
  searchParams: {},
  setSearchParams: () => {},
};

function schemaWith(navs: FeatureSchema["navs"]): FeatureSchema {
  return {
    featureName: "demo",
    entities: {},
    screens: [
      { id: "inbox", type: "entityList", entity: "x", columns: [] },
      { id: "child", type: "entityList", entity: "x", columns: [] },
    ],
    navs,
  } satisfies FeatureSchema;
}

function renderTree(schema: FeatureSchema, answer: () => unknown): void {
  render(
    <DispatcherProvider
      dispatcher={createMockDispatcher({
        query: async () => ({ isSuccess: true, data: answer() }),
      })}
    >
      <NavProvider value={nav}>
        <NavTree schema={schema} />
      </NavProvider>
    </DispatcherProvider>,
  );
}

describe("NavTree count badge", () => {
  const badgeSchema = schemaWith([
    {
      id: "inbox",
      label: "Inbox",
      screen: "inbox",
      badge: { query: "demo:query:open-count", field: "open" },
    },
  ]);

  test("shows the number while above 0", async () => {
    renderTree(badgeSchema, () => ({ open: 3 }));
    expect((await screen.findByText("3")).closest("li")?.textContent).toContain("Inbox");
  });

  test("shows nothing for 0", async () => {
    renderTree(badgeSchema, () => ({ open: 0 }));
    await screen.findByText("Inbox");
    expect(screen.queryByText("0")).toBeNull();
  });
});

describe("NavTree count badge on a row without screen", () => {
  const badge = { query: "demo:query:open-count", field: "open" };

  test("a group row shows the number", async () => {
    renderTree(
      schemaWith([
        { id: "area", label: "Area", badge },
        { id: "child", label: "ChildEntry", parent: "area", screen: "child" },
      ]),
      () => ({ open: 4 }),
    );
    expect((await screen.findByText("4")).textContent).toBe("4");
  });

  test("a heading row shows the number", async () => {
    renderTree(
      schemaWith([
        { id: "area", label: "Area" },
        { id: "sub", label: "SubHeading", parent: "area", display: "heading", badge },
        { id: "child", label: "ChildEntry", parent: "sub", screen: "child" },
      ]),
      () => ({ open: 2 }),
    );
    expect((await screen.findByText("2")).closest("li")?.textContent).toContain("SubHeading");
  });
});

describe("NavTree heading group", () => {
  test("a display heading group below the top level is a non-clickable label with visible children", () => {
    renderTree(
      schemaWith([
        { id: "area", label: "Area" },
        { id: "sub", label: "SubHeading", parent: "area", display: "heading", order: 1 },
        { id: "child", label: "ChildEntry", parent: "sub", screen: "child", order: 1 },
      ]),
      () => ({}),
    );
    const heading = screen.getByText("SubHeading");
    expect(heading.tagName).toBe("LI");
    expect(heading.querySelector("button")).toBeNull();
    expect(heading.nextElementSibling?.textContent).toContain("ChildEntry");
  });
});
