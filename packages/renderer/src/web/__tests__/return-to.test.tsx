// Exercises the real navigation stack end to end (real useBrowserNavApi),
// asserting on window.location instead of a captured NavTarget.
import { afterEach, describe, expect, test } from "bun:test";
import type {
  DashboardScreenDefinition,
  EntityDefinition,
  FeatureSchema,
  ScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import type { Dispatcher } from "../../headless/index.ts";
import {
  AppFeaturesProvider,
  DashboardBodyProvider,
  DispatcherProvider,
  KumikoScreen,
  NavProvider,
  qualifyScreenId,
  UserRolesProvider,
  useNav,
} from "../../index.ts";
import { WebDashboardBody } from "../app/dashboard-body.tsx";
import { useBrowserNavApi } from "../app/nav.tsx";
import { createMockDispatcher, fireEvent, render, screen, waitFor } from "./test-utils.tsx";

const tokenEntity: EntityDefinition = {
  name: "token",
  fields: {
    name: {
      type: "text",
      allowPlaintext: "test fixture value, not personal data",
      required: false,
      searchable: false,
      sortable: false,
    },
  },
};

const dashboardScreen: DashboardScreenDefinition = {
  id: "settings",
  type: "dashboard",
  panels: [
    { kind: "screen", id: "list", screen: "token-list" },
    { kind: "screen", id: "stats", screen: "token-stats" },
  ],
};

function goTo(id: string, screenId: string) {
  return { kind: "navigate" as const, id, label: id, screen: screenId };
}

const listScreen: ScreenDefinition = {
  id: "token-list",
  type: "entityList",
  entity: "token",
  columns: ["name"],
  toolbarActions: [goTo("create", "token-create"), goTo("action", "token-action")],
  rowActions: [goTo("open", "token-open")],
};

const secretMintScreen: ScreenDefinition = {
  id: "token-create",
  type: "secretMint",
  handler: "tokens:write:token-secret:mint",
  fields: { label: { type: "text", required: false, searchable: false, sortable: false } },
  layout: { sections: [{ fields: ["label"] }] },
  reveal: { fields: [{ field: "secret", label: "secret" }] },
  redirect: "token-list",
  cancelTarget: "token-list",
};

const emptyForm = { type: "actionForm" as const, fields: {}, layout: { sections: [] } };

const tokenActionScreen: ScreenDefinition = {
  ...emptyForm,
  id: "token-action",
  handler: "tokens:write:token:action",
  redirect: "token-list",
};

const tokenOpenScreen: ScreenDefinition = {
  ...emptyForm,
  id: "token-open",
  handler: "tokens:write:token:open",
  redirect: { screen: "token-edit", idFrom: "id" },
};

const tokenEditScreen: ScreenDefinition = {
  id: "token-edit",
  type: "entityEdit",
  entity: "token",
  layout: { sections: [{ fields: ["name"] }] },
  actions: [goTo("edit-action", "token-action")],
};

// Tabs-mode detail screen — its `?tab=` is the host state a returnTo jump
// has to bring back.
function tabsScreen(id: string, action: ReturnType<typeof goTo>): ScreenDefinition {
  return {
    id,
    type: "projectionDetail",
    query: "tokens:query:token:detail",
    layout: {
      mode: "tabs",
      sections: [
        { id: "overview", title: "Overview", fields: ["name"] },
        { id: "keys", title: "Keys", fields: ["name"] },
      ],
    },
    actions: [action],
  };
}

// A second record screen for the same entity/id, so returnTo can name a record screen
// that is NOT the one being deleted. Its relatedList section covers host threading.
const tokenDetailScreen: ScreenDefinition = {
  id: "token-detail",
  type: "projectionDetail",
  query: "tokens:query:token:detail-view",
  layout: {
    sections: [
      { fields: ["name"] },
      {
        kind: "relatedList",
        title: "Related",
        query: "tokens:query:token:related",
        columns: ["name"],
        toolbarActions: [goTo("related-action", "token-action")],
      },
    ],
  },
};

const tokenStatsScreen: ScreenDefinition = {
  id: "token-stats",
  type: "projectionList",
  query: "tokens:query:token:stats",
  columns: [{ field: "name", label: "name" }],
  toolbarActions: [goTo("stats-action", "token-action")],
  rowActions: [goTo("stats-row-action", "token-action")],
};

const adminOnlyScreen: ScreenDefinition = {
  id: "admin-only",
  type: "custom",
  renderer: { react: "stub" },
  access: { roles: ["Admin"] },
};

const schema: FeatureSchema = {
  featureName: "tokens",
  entities: { token: tokenEntity },
  screens: [
    dashboardScreen,
    listScreen,
    secretMintScreen,
    tokenActionScreen,
    tokenOpenScreen,
    tokenEditScreen,
    tabsScreen("token-tabs", goTo("tabs-action", "token-action")),
    // Same tabs host, but the header action opens the secretMint screen.
    tabsScreen("token-tabs-mint", goTo("mint-action", "token-create")),
    tokenDetailScreen,
    tokenStatsScreen,
    adminOnlyScreen,
  ],
};

// entityList and stats render on the same dashboard, so their row data must differ.
const queryData: Readonly<Record<string, unknown>> = {
  "tokens:query:token:list": {
    rows: [{ id: "tok-1", name: "Token 1" }],
    nextCursor: null,
    total: 1,
  },
  "tokens:query:token:stats": {
    rows: [{ id: "stat-1", name: "Stat A" }],
    nextCursor: null,
    total: 1,
  },
  "tokens:query:token:detail": { id: "tok-1", version: 1, name: "Token 1" },
  "tokens:query:token:related": { rows: [{ id: "rel-1", name: "Related A" }], nextCursor: null },
};

const writeData: Readonly<Record<string, unknown>> = {
  "tokens:write:token-secret:mint": { secret: "shh-secret" },
  "tokens:write:token:open": { id: "tok-1" },
  "tokens:write:token:create": { id: "new-tok" },
};

function makeDispatcher(): Dispatcher {
  return createMockDispatcher({
    query: async (type: string) => ({ isSuccess: true, data: queryData[type] ?? {} }),
    write: async (command: string) => ({ isSuccess: true, data: writeData[command] ?? {} }),
  });
}

function RouterScreen({ appSchema }: { readonly appSchema: FeatureSchema }): ReactNode {
  const nav = useNav();
  if (nav.route === undefined) return null;
  const qn = qualifyScreenId(appSchema.featureName, nav.route.screenId);
  return (
    <KumikoScreen
      schema={appSchema}
      qn={qn}
      {...(nav.route.entityId !== undefined && { entityId: nav.route.entityId })}
    />
  );
}

function BrowserNavRoot({ appSchema }: { readonly appSchema: FeatureSchema }): ReactNode {
  const nav = useBrowserNavApi({ hasWorkspaces: false });
  return (
    <NavProvider value={nav}>
      <RouterScreen appSchema={appSchema} />
    </NavProvider>
  );
}

function App({
  appSchema,
  dispatcher,
}: {
  readonly appSchema: FeatureSchema;
  readonly dispatcher: Dispatcher;
}): ReactNode {
  return (
    <DispatcherProvider dispatcher={dispatcher}>
      <AppFeaturesProvider features={[appSchema]}>
        <UserRolesProvider roles={["User"]}>
          <DashboardBodyProvider value={WebDashboardBody}>
            <BrowserNavRoot appSchema={appSchema} />
          </DashboardBodyProvider>
        </UserRolesProvider>
      </AppFeaturesProvider>
    </DispatcherProvider>
  );
}

function openApp(url: string) {
  const user = userEvent.setup();
  window.history.replaceState(null, "", url);
  render(<App appSchema={schema} dispatcher={makeDispatcher()} />);
  const click = async (testId: string) => user.click(await screen.findByTestId(testId));
  return { user, click };
}

type Session = ReturnType<typeof openApp>;

async function openAndWaitForRows(url: string): Promise<Session> {
  const app = openApp(url);
  await waitFor(() => screen.getByText("Token 1"));
  return app;
}

async function waitForEnabled(testId: string): Promise<HTMLButtonElement> {
  const btn = screen.getByTestId(testId) as HTMLButtonElement;
  await waitFor(() => expect(btn.disabled).toBe(false));
  return btn;
}

async function submit({ user }: Session): Promise<void> {
  await user.click(await waitForEnabled("render-edit-submit"));
}

async function inputOf(fieldId: string): Promise<HTMLInputElement> {
  const field = await screen.findByTestId(`field-${fieldId}`);
  return field.querySelector("input") as HTMLInputElement;
}

async function fill(fieldId: string, value: string): Promise<void> {
  fireEvent.change(await inputOf(fieldId), { target: { value } });
}

async function renameLoadedRecord(): Promise<void> {
  const input = await inputOf("name");
  await waitFor(() => expect(input.value).toBe("Token 1"));
  fireEvent.change(input, { target: { value: "Renamed" } });
}

async function confirmSecret({ user }: Session): Promise<void> {
  await waitFor(() => screen.getByTestId("kumiko-screen-secret-mint-reveal"));
  await user.click(await waitForEnabled("kumiko-screen-secret-mint-confirm"));
}

async function deleteRecord({ click }: Session): Promise<void> {
  await screen.findByTestId("field-name");
  await click("render-edit-delete");
  await click("render-edit-delete-dialog-confirm");
}

const path = () => window.location.pathname;
const param = (name: string) => new URLSearchParams(window.location.search).get(name);
const waitForPath = (expected: string) => waitFor(() => expect(path()).toBe(expected));

function expectAt(pathname: string, search: string): void {
  expect(path()).toBe(pathname);
  expect(window.location.search).toBe(search);
}

const SORTED_LIST = "token-list?token-list.sort=name&token-list.dir=desc";

function expectSortRestored(): void {
  expect(param("token-list.sort")).toBe("name");
  expect(param("token-list.dir")).toBe("desc");
  expect(param("returnTo")).toBeNull();
}

const manipulated = [
  "unknown-screen",
  "//evil.com",
  "https://evil.com",
  "tokens:screen:settings",
  "admin-only",
  "token-create",
  "settings/x/y",
].map((value): [string, string, string] => [
  `7. manipulated returnTo=${value} falls back to cancelTarget`,
  `/token-create?returnTo=${encodeURIComponent(value)}`,
  "/token-list",
]);

describe("returnTo", () => {
  afterEach(() => {
    window.history.replaceState(null, "", "/");
  });

  test.each<[string, string, string]>([
    ["1. embedded list create sets returnTo=settings; cancel returns", "/settings", "settings"],
    ["8. non-embedded list create sets returnTo=token-list", "/token-list", "token-list"],
  ])("%s", async (_name, start, returnTo) => {
    const { click } = await openAndWaitForRows(start);
    await click("render-list-toolbar-action-create");
    expectAt("/token-create", `?returnTo=${returnTo}`);
    await click("render-edit-cancel");
    expect(path()).toBe(start);
  });

  test("2. embedded list create → submit reveals the secret → confirm returns to settings", async () => {
    const app = await openAndWaitForRows("/settings");
    await app.click("render-list-toolbar-action-create");
    expect(path()).toBe("/token-create");
    await fill("label", "My token");
    await submit(app);
    await confirmSecret(app);
    expect(path()).toBe("/settings");
  });

  test("3. embedded list toolbar action → submit returns to settings", async () => {
    const app = await openAndWaitForRows("/settings");
    await app.click("render-list-toolbar-action-action");
    expectAt("/token-action", "?returnTo=settings");
    await submit(app);
    await waitForPath("/settings");
  });

  test("3b. embedded list toolbar action → cancel returns to settings", async () => {
    const { click } = await openAndWaitForRows("/settings");
    await click("render-list-toolbar-action-action");
    expect(path()).toBe("/token-action");
    await click("render-edit-cancel");
    expect(path()).toBe("/settings");
  });

  test("4. + New on embedded list → token-edit create → save returns to settings", async () => {
    const app = await openAndWaitForRows("/settings");
    await app.click("render-list-create");
    expectAt("/token-edit", "?returnTo=settings");
    await fill("name", "New Token");
    await submit(app);
    await waitForPath("/settings");
  });

  test("5. row action with a record-targeting redirect lands on token-edit/<id>, not settings", async () => {
    const app = await openAndWaitForRows("/settings");
    await app.click("row-tok-1-actions-menu");
    await app.click("row-tok-1-action-open");
    expectAt("/token-open", "?returnTo=settings");
    await submit(app);
    await waitForPath("/token-edit/tok-1");
  });

  test.each<[string, string, string]>([
    ["6. no returnTo → cancel falls back to cancelTarget", "/token-create", "/token-list"],
    ...manipulated,
    ["10. no returnTo → action cancel falls back to its redirect", "/token-action", "/token-list"],
    [
      "14. entityEdit update with returnTo=settings → cancel returns to settings",
      "/token-edit/tok-1?returnTo=settings",
      "/settings",
    ],
    [
      "17. manipulated entityId (returnTo=token-edit/%2e%2e) → cancel falls back to cancelTarget",
      "/token-create?returnTo=token-edit/%2e%2e",
      "/token-list",
    ],
  ])("%s", async (_name, url, expected) => {
    const { click } = openApp(url);
    await click("render-edit-cancel");
    expect(path()).toBe(expected);
  });

  test("9. no returnTo → action submit falls back to its own redirect", async () => {
    await submit(openApp("/token-action"));
    await waitForPath("/token-list");
  });

  test("11. no returnTo → mint submit → reveal → confirm falls back to redirect", async () => {
    const app = openApp("/token-create");
    await fill("label", "My token");
    await submit(app);
    await confirmSecret(app);
    expect(path()).toBe("/token-list");
  });

  test("12. no returnTo → token-edit create save falls back to the entity's list", async () => {
    const app = openApp("/token-edit");
    await fill("name", "New Token");
    await submit(app);
    await waitForPath("/token-list");
  });

  test("13. entityEdit update with returnTo=settings → save returns to settings", async () => {
    const app = openApp("/token-edit/tok-1?returnTo=settings");
    await renameLoadedRecord();
    await submit(app);
    await waitForPath("/settings");
  });

  test.each<[string, string, string]>([
    ["15. delete with returnTo=settings returns to settings", "settings", "/settings"],
    [
      "16. delete-guard: returnTo pointing at the deleted record falls back to the list",
      "token-detail/tok-1",
      "/token-list",
    ],
  ])("%s", async (_name, returnTo, expected) => {
    await deleteRecord(openApp(`/token-edit/tok-1?returnTo=${returnTo}`));
    await waitForPath(expected);
  });

  test.each<[string, string]>([
    ["18. embedded projectionList toolbar", "render-list-toolbar-action-stats-action"],
    ["19. embedded projectionList row action", "row-stat-1-action-stats-row-action"],
  ])("%s navigate carries returnTo=settings", async (_name, testId) => {
    await openApp("/settings").click(testId);
    expectAt("/token-action", "?returnTo=settings");
  });

  test("20. relatedList toolbar navigate sets returnTo=<detail>/<id> and its parentParam prefill", async () => {
    await openApp("/token-detail/tok-1").click("render-list-toolbar-action-related-action");
    expect(path()).toBe("/token-action");
    expect(param("returnTo")).toBe("token-detail/tok-1");
    expect(param("id")).toBe("tok-1");
  });

  test("21. projectionDetail ?tab=keys → header action → cancel returns to the same tab", async () => {
    const { click } = openApp("/token-tabs/tok-1?tab=keys");
    await click("render-edit-action-tabs-action");
    expect(path()).toBe("/token-action");
    expect(param("returnTo")).toBe("token-tabs/tok-1?tab=keys");

    await click("render-edit-cancel");
    expect(path()).toBe("/token-tabs/tok-1");
    expect(param("tab")).toBe("keys");
  });

  test("21b. projectionDetail ?tab=keys → secretMint → cancel returns to the same tab", async () => {
    const { click } = openApp("/token-tabs-mint/tok-1?tab=keys");
    await click("render-edit-action-mint-action");
    expect(path()).toBe("/token-create");
    expect(param("returnTo")).toBe("token-tabs-mint/tok-1?tab=keys");

    await click("render-edit-cancel");
    expect(path()).toBe("/token-tabs-mint/tok-1");
    expect(param("tab")).toBe("keys");
    expect(param("returnTo")).toBeNull();
  });

  test("21c. projectionDetail ?tab=keys → secretMint → confirm after reveal returns to the same tab", async () => {
    const app = openApp("/token-tabs-mint/tok-1?tab=keys");
    await app.click("render-edit-action-mint-action");
    await fill("label", "My token");
    await submit(app);
    await confirmSecret(app);
    await waitForPath("/token-tabs-mint/tok-1");
    expect(param("tab")).toBe("keys");
    expect(param("returnTo")).toBeNull();
  });

  test("22. list with sort in the URL → create → save restores the sort", async () => {
    const app = await openAndWaitForRows(`/${SORTED_LIST}`);
    await app.click("render-list-create");
    expect(path()).toBe("/token-edit");
    expect(param("returnTo")).toBe(SORTED_LIST);

    await fill("name", "New Token");
    await submit(app);
    await waitForPath("/token-list");
    expectSortRestored();
  });

  test("22b. list with sort in the URL → open record → delete restores the sort", async () => {
    const app = await openAndWaitForRows(`/${SORTED_LIST}`);
    await app.click("row-tok-1-action-edit");
    await waitForPath("/token-edit/tok-1");
    expect(param("returnTo")).toBe(SORTED_LIST);

    await deleteRecord(app);
    await waitForPath("/token-list");
    expectSortRestored();
  });

  test("23. chain: edit(returnTo=settings) → action form → cancel → edit → save → settings", async () => {
    const app = openApp("/token-edit/tok-1?returnTo=settings");
    await app.click("render-edit-action-edit-action");
    expect(path()).toBe("/token-action/tok-1");
    expect(param("returnTo")).toBe("token-edit/tok-1?returnTo=settings");

    await app.click("render-edit-cancel");
    expect(path()).toBe("/token-edit/tok-1");
    expect(param("returnTo")).toBe("settings");

    await renameLoadedRecord();
    await submit(app);
    await waitForPath("/settings");
  });

  test("24. a chain already at the depth cap loses its nested part, not the jump", async () => {
    const nested = `token-list?returnTo=${encodeURIComponent("token-detail?returnTo=settings")}`;
    const { click } = openApp(`/token-edit/tok-1?returnTo=${encodeURIComponent(nested)}`);
    await click("render-edit-action-edit-action");
    expect(path()).toBe("/token-action/tok-1");
    expect(param("returnTo")).toBe("token-edit/tok-1");

    await click("render-edit-cancel");
    expect(path()).toBe("/token-edit/tok-1");
  });

  test("25. an over-long host state is dropped, the jump still works", async () => {
    const { click } = openApp(`/token-tabs/tok-1?tab=keys&note=${"x".repeat(600)}`);
    await click("render-edit-action-tabs-action");
    expect(path()).toBe("/token-action");
    expect(param("returnTo")).toBe("token-tabs/tok-1");

    await click("render-edit-cancel");
    expectAt("/token-tabs/tok-1", "");
  });
});
