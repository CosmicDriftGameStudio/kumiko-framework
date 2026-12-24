// Pins the markup of lists that do NOT declare a `table` block: the block's
// rollout must not change a single byte for them.

import { describe, expect, test } from "bun:test";
import type {
  EntityDefinition,
  EntityListScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import type { EditRelatedListSectionViewModel } from "../../headless/index.ts";
import {
  AppFeaturesProvider,
  createStaticLocaleResolver,
  DispatcherProvider,
  LocaleProvider,
  RelatedListSection,
  RenderList,
} from "../../index.ts";
import { atViewportWidth, createMockDispatcher, render, screen } from "./test-utils.tsx";

const options = (...values: readonly string[]) =>
  values.map((value) => ({ value, label: value.charAt(0).toUpperCase() + value.slice(1) }));

const listScreen: EntityListScreenDefinition = {
  id: "tasks:screen:task-list",
  type: "entityList",
  entity: "task",
  columns: ["title", "status", "priority"],
};

const task = {
  fields: {
    title: { type: "text", sortable: true },
    status: { type: "select", options: ["open", "done"] },
    priority: { type: "number", sortable: true },
  },
} as unknown as EntityDefinition;

const post = {
  fields: {
    kanal: { type: "select", options: ["mobile.de", "instagram"] },
    status: { type: "select", options: ["geplant", "gepostet"] },
  },
} as unknown as EntityDefinition;

const section: EditRelatedListSectionViewModel = {
  kind: "relatedList",
  title: "Posts",
  query: "campaigns:query:post:list",
  entity: "post",
  columns: ["kanal", "status"],
  searchable: true,
  facets: [
    { field: "status", type: "select", label: "Status", options: options("geplant", "gepostet") },
  ],
};

function stableMarkup(): string {
  // React useId / Radix ids depend on mount order across tests and files.
  return document.body.innerHTML.replace(/:r[0-9a-z]+:/g, ":rX:").replace(/_r_[0-9a-z]+_/g, "_rX_");
}

describe("lists without a table block", () => {
  test.each([
    ["table layout", 1024],
    ["card layout (narrow)", 500],
  ])("%s with facets, search, sort and pager", (_name, width) => {
    atViewportWidth(width, () => {
      render(
        <RenderList
          screen={listScreen}
          entity={task}
          rows={[
            { id: "r1", title: "Alpha", status: "open", priority: 3 },
            { id: "r2", title: "Beta", status: "done", priority: 1 },
            { id: "r3", title: "Gamma", status: "open", priority: 2 },
          ]}
          featureName="tasks"
          searchable
          searchValue="al"
          onSearchChange={() => {}}
          sort={{ field: "title", dir: "asc" }}
          onSortChange={() => {}}
          pager={{ page: 2, limit: 3, total: 9, onPageChange: () => {} }}
          filterFacets={[{ field: "status", label: "Status", options: options("open", "done") }]}
          filterValues={{ status: ["open"] }}
          onFilterChange={() => {}}
          onFilterReset={() => {}}
        />,
      );
      expect(stableMarkup()).toMatchSnapshot();
    });
  });

  test("relatedList section with facets", async () => {
    const rows = [
      { id: "p1", kanal: "mobile.de", status: "gepostet" },
      { id: "p2", kanal: "instagram", status: "geplant" },
    ];
    const dispatcher = createMockDispatcher({
      query: async () => ({ isSuccess: true, data: { rows, nextCursor: null } }),
    });
    render(
      // Without the default texts: the snapshot shows the bare keys.
      <LocaleProvider resolver={createStaticLocaleResolver({ locale: "en" })}>
        <DispatcherProvider dispatcher={dispatcher}>
          <AppFeaturesProvider
            features={[{ featureName: "campaigns", entities: { post }, screens: [] }]}
          >
            <RelatedListSection
              section={section}
              parentId="c1"
              record={{ id: "c1" }}
              featureName="campaigns"
            />
          </AppFeaturesProvider>
        </DispatcherProvider>
      </LocaleProvider>,
    );
    await screen.findByTestId("row-p1");
    expect(stableMarkup()).toMatchSnapshot();
  });
});
