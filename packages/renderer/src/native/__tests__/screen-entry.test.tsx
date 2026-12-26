import { describe, expect, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import { type FeatureSchema, type NavTarget, UserRolesProvider } from "../../index.ts";
import { screen } from "../../web/__tests__/test-utils.tsx";
import { mockNativeStack } from "../test-setup/native-stack-fake.ts";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";
import { networkAnswering, renderNative } from "./native-test-utils.tsx";

mockSafeAreaContext({ top: 0, left: 0, right: 0, bottom: 20 });
mockNativeStack();

const { ScreenEntry } = await import("../native-screen-entry.tsx");
const { GapBoardContext } = await import("../shell-shared.ts");
const { createGapBoard } = await import("../gaps.ts");

const schema: FeatureSchema = {
  featureName: "tasks",
  entities: {},
  screens: [
    {
      id: "deadlines",
      type: "projectionList",
      query: "tasks:query:deadline:overview",
      columns: ["title"],
      rowLink: { screenField: "target", paramsField: "targetParams" },
    },
    { id: "task-form", type: "entityEdit", entity: "task", layout: { sections: [] } },
    {
      id: "contact-detail",
      type: "projectionDetail",
      query: "tasks:query:contact:detail",
      idParam: "id",
      access: { roles: ["admin"] },
      layout: { sections: [{ title: "Contact", fields: ["email"] }] },
    },
    { id: "report", type: "custom", renderer: { react: { __component: "Report" } } },
    {
      id: "reports",
      type: "projectionList",
      query: "tasks:query:report:list",
      columns: ["title"],
      rowActions: [
        {
          id: "open",
          label: "Open",
          kind: "navigate",
          screen: "tasks:screen:report",
          rowClick: true,
        },
        { id: "archive", label: "Archive", kind: "writeHandler", handler: "tasks:write:archive" },
      ],
    },
  ],
};

const otherFeature: FeatureSchema = {
  featureName: "mail",
  entities: {},
  screens: [{ id: "inbox", type: "dashboard", panels: [] }],
};
const features = [otherFeature, schema];

function openEntry(
  route: { readonly screenId: string; readonly entityId?: string },
  answer: unknown,
  role = "admin",
): NavTarget[] {
  const navigations: NavTarget[] = [];
  renderNative(
    <UserRolesProvider roles={[role]}>
      <GapBoardContext value={createGapBoard()}>
        <ScreenEntry app={{ features }} route={route} />
      </GapBoardContext>
    </UserRolesProvider>,
    {
      nativePrimitives: true,
      appFeatures: features,
      nav: { navigate: (target) => void navigations.push(target) },
      dispatcher: networkAnswering(answer).dispatcher,
    },
  );
  return navigations;
}

describe("rowLink of a projection list: a tap anywhere on the row", () => {
  const target = { target: "tasks:screen:task-form", targetParams: { entityId: "t1" } };
  const rows = [
    { id: "r1", title: "Pay rent", ...target },
    { id: "r2", title: "Nothing to open" },
  ];
  test.each([
    [
      "opens the screen and record it names",
      "Pay rent",
      [{ screenId: "task-form", entityId: "t1" }],
    ],
    ["does nothing when it names no screen", "Nothing to open", []],
  ])("%s", async (_name, title, opened) => {
    const navigations = openEntry({ screenId: "deadlines" }, { rows, nextCursor: null });
    await userEvent.click(await screen.findByText(title));
    expect(navigations).toEqual(opened);
  });
});

describe("rowClick to a hand-built page", () => {
  test("a tap opens that page at once, not a page drawn from the row", async () => {
    const rows = [{ id: "r1", title: "Weekly report" }];
    const navigations = openEntry({ screenId: "reports" }, { rows, nextCursor: null });
    await userEvent.click(await screen.findByText("Weekly report"));
    // Row actions hand over the declared name; the stack shortens it (navigation.tsx).
    expect(navigations).toMatchObject([{ screenId: "tasks:screen:report" }]);
  });
});

describe("a screen for admins only", () => {
  const route = { screenId: "contact-detail", entityId: "c-1" };
  const record = { id: "c-1", email: "ada@example.com" };

  test("another role sees the access banner, not the page", () => {
    openEntry(route, record, "viewer");
    screen.getByTestId("kumiko-screen-access-denied");
    expect(screen.queryByTestId("projection-detail")).toBeNull();
  });

  test("an admin sees the page", async () => {
    openEntry(route, record);
    await screen.findByTestId("projection-detail-field-email");
    expect(screen.queryByTestId("kumiko-screen-access-denied")).toBeNull();
  });
});
