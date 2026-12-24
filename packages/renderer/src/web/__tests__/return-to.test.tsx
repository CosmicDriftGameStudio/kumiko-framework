// Exercises the real navigation stack end to end, asserting on window.location.
import { describe, expect, mock, test } from "bun:test";
import type { FeatureSchema, ScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactNode } from "react";
import { KumikoScreen, qualifyScreenId, useNav } from "../../index.ts";
import { BrowserNav, goTo, path, resetUrlAfterEach } from "./_browser-nav-stage.tsx";
import { entityWith, submitButton } from "./_render-edit-stage.tsx";
import {
  click as clickElement,
  inputOf,
  type MockWriteHandler,
  mountScreen,
  screen,
  typeInto,
  waitFor,
} from "./test-utils.tsx";

const navigateTo = (id: string, screenId: string) => ({
  kind: "navigate" as const,
  id,
  label: id,
  screen: screenId,
});

const emptyForm = { type: "actionForm" as const, fields: {}, layout: { sections: [] } };

// Its `?tab=` is the host state a returnTo jump has to bring back.
const tabsScreen = (id: string, target: string): ScreenDefinition => ({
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
  actions: [navigateTo("jump", target)],
});

const dashboard: ScreenDefinition = {
  id: "settings",
  type: "dashboard",
  panels: [
    { kind: "screen", id: "list", screen: "token-list" },
    { kind: "screen", id: "stats", screen: "token-stats" },
    { kind: "screen", id: "profile", screen: "profile-edit" },
  ],
};

const screens: ScreenDefinition[] = [
  {
    id: "token-list",
    type: "entityList",
    entity: "token",
    columns: ["name"],
    toolbarActions: [navigateTo("create", "token-create"), navigateTo("action", "token-action")],
    rowActions: [navigateTo("open", "token-open")],
  },
  {
    id: "token-create",
    type: "secretMint",
    handler: "tokens:write:token-secret:mint",
    fields: { label: { type: "text" } },
    layout: { sections: [{ fields: ["label"] }] },
    reveal: { fields: [{ field: "secret", label: "secret" }] },
    redirect: "token-list",
    cancelTarget: "token-list",
  },
  {
    ...emptyForm,
    id: "token-action",
    handler: "tokens:write:token:action",
    redirect: "token-list",
  },
  {
    ...emptyForm,
    id: "token-open",
    handler: "tokens:write:token:open",
    redirect: { screen: "token-edit", idFrom: "id" },
  },
  {
    id: "token-edit",
    type: "entityEdit",
    entity: "token",
    layout: { sections: [{ fields: ["name"] }] },
    actions: [navigateTo("jump", "token-action")],
  },
  tabsScreen("token-tabs", "token-action"),
  tabsScreen("token-tabs-mint", "token-create"),
  // A second record screen for the same id, so returnTo can name a record screen
  // that is NOT the one being deleted.
  {
    id: "token-detail",
    type: "projectionDetail",
    query: "tokens:query:token:detail",
    layout: {
      sections: [
        { fields: ["name"] },
        {
          kind: "relatedList",
          title: "Related",
          query: "tokens:query:token:related",
          columns: ["name"],
          toolbarActions: [navigateTo("related", "token-action")],
        },
      ],
    },
  },
  {
    id: "token-stats",
    type: "projectionList",
    query: "tokens:query:token:stats",
    columns: [{ field: "name", label: "name" }],
    toolbarActions: [navigateTo("stats", "token-action")],
    rowActions: [navigateTo("stats-row", "token-action")],
  },
  {
    id: "admin-only",
    type: "custom",
    renderer: { react: "stub" },
    access: { roles: ["Admin"] },
  },
  {
    id: "profile-edit",
    type: "entityEdit",
    entity: "profile",
    singleton: true,
    layout: { sections: [{ fields: ["title"] }] },
  },
];

const entities = {
  token: entityWith({ name: { type: "text" } }),
  profile: entityWith({ title: { type: "text" } }),
};

const written: Readonly<Record<string, unknown>> = {
  "tokens:write:token-secret:mint": { secret: "shh-secret" },
  "tokens:write:token:open": { id: "tok-1" },
  "tokens:write:token:create": { id: "new-tok" },
  "tokens:write:profile:create": { id: "p1" },
};

function RoutedScreen({ schema }: { readonly schema: FeatureSchema }): ReactNode {
  const { route } = useNav();
  if (route === undefined) return null;
  const qn = qualifyScreenId(schema.featureName, route.screenId);
  return <KumikoScreen schema={schema} qn={qn} {...(route.entityId && route)} />;
}

function openApp(url: string) {
  goTo(url);
  const write = mock<MockWriteHandler>(async (command) => ({
    isSuccess: true,
    data: written[command] ?? {},
  }));
  const profileSaved = () => write.mock.calls.some(([type]) => type.endsWith("profile:create"));
  mountScreen(dashboard, {
    feature: { featureName: "tokens", entities, screens },
    roles: ["User"],
    server: { write },
    answers: {
      "tokens:query:token:list": [{ id: "tok-1", name: "Token 1" }],
      "tokens:query:token:stats": [{ id: "stat-1", name: "Stat A" }],
      "tokens:query:token:detail": { id: "tok-1", version: 1, name: "Token 1" },
      "tokens:query:token:related": [{ id: "rel-1", name: "Related A" }],
      "tokens:query:profile:list": () => (profileSaved() ? [{ id: "p1", title: "Saved" }] : []),
      "tokens:query:profile:detail": { id: "p1", version: 1, title: "Saved" },
    },
    frame: (_view, schema) => (
      <BrowserNav>
        <RoutedScreen schema={schema} />
      </BrowserNav>
    ),
  });
  return write;
}

const click = async (testId: string) => clickElement(await screen.findByTestId(testId));
const cancel = () => click("render-edit-cancel");

async function submit(): Promise<void> {
  await screen.findByTestId("render-edit-submit");
  await waitFor(() => expect(submitButton().disabled).toBe(false));
  await clickElement(submitButton());
}

async function createRecord(): Promise<void> {
  await screen.findByTestId("field-name");
  typeInto("name", "New Token");
  await submit();
}

async function renameRecord(): Promise<void> {
  await screen.findByTestId("field-name");
  await waitFor(() => expect(inputOf("name").value).toBe("Token 1"));
  typeInto("name", "Renamed");
  await submit();
}

async function deleteRecord(): Promise<void> {
  await screen.findByTestId("field-name");
  await click("render-edit-delete");
  await click("render-edit-delete-dialog-confirm");
}

async function mintSecret(): Promise<void> {
  await screen.findByTestId("field-label");
  typeInto("label", "My token");
  await submit();
  await screen.findByTestId("kumiko-screen-secret-mint-reveal");
  const confirm = screen.getByTestId<HTMLButtonElement>("kumiko-screen-secret-mint-confirm");
  await waitFor(() => expect(confirm.disabled).toBe(false));
  await clickElement(confirm);
}

/** The place a URL names: its path and its decoded params. */
const place = (url: string) => {
  const { pathname, searchParams } = new URL(url, "http://app.test");
  return { path: pathname, ...Object.fromEntries(searchParams) };
};
const here = () => place(window.location.href);
const arriveAt = (url: string, params = {}) =>
  waitFor(() => expect(here()).toEqual({ ...place(url), ...params }));

resetUrlAfterEach();

const toolbar = (id: string) => `render-list-toolbar-action-${id}`;
const headerJump = "render-edit-action-jump";
const withReturnTo = (url: string, returnTo: string) =>
  `${url}?${new URLSearchParams({ returnTo })}`;

const finishes = { cancel, submit, createRecord, renameRecord, deleteRecord, mintSecret };
type Finish = keyof typeof finishes;

describe("a jump from a screen comes back to it", () => {
  const sortedList = "/token-list?token-list.sort=name&token-list.dir=desc";

  test.each<[start: string, jump: string, form: string, Finish]>([
    ["/settings", toolbar("create"), "/token-create", "cancel"],
    ["/settings", toolbar("create"), "/token-create", "mintSecret"],
    ["/settings", toolbar("action"), "/token-action", "submit"],
    ["/settings", toolbar("action"), "/token-action", "cancel"],
    ["/settings", "render-list-create", "/token-edit", "createRecord"],
    ["/settings", toolbar("stats"), "/token-action", "cancel"],
    ["/settings", "row-stat-1-action-stats-row", "/token-action", "cancel"],
    ["/token-list", toolbar("create"), "/token-create", "cancel"],
    ["/token-tabs/tok-1?tab=keys", headerJump, "/token-action", "cancel"],
    ["/token-tabs-mint/tok-1?tab=keys", headerJump, "/token-create", "cancel"],
    ["/token-tabs-mint/tok-1?tab=keys", headerJump, "/token-create", "mintSecret"],
    [sortedList, "render-list-create", "/token-edit", "createRecord"],
    [sortedList, "row-tok-1-action-edit", "/token-edit/tok-1", "deleteRecord"],
  ])("%s → %s → %s → %s", async (start, jump, form, finish) => {
    openApp(start);
    await click(jump);
    await arriveAt(form, { returnTo: start.slice(1) });
    await finishes[finish]();
    await arriveAt(start);
  });

  test("a relatedList jump also prefills its parentParam", async () => {
    openApp("/token-detail/tok-1");
    await click(toolbar("related"));
    await arriveAt("/token-action", { returnTo: "token-detail/tok-1", id: "tok-1" });
  });

  test("a row action whose redirect names the record lands there, not on returnTo", async () => {
    openApp("/settings");
    await click("row-tok-1-actions-menu");
    await click("row-tok-1-action-open");
    await arriveAt("/token-open", { returnTo: "settings" });
    await submit();
    await arriveAt("/token-edit/tok-1");
  });

  test("a chain edit(returnTo=settings) → action → cancel → save unwinds step by step", async () => {
    openApp("/token-edit/tok-1?returnTo=settings");
    await click(headerJump);
    await arriveAt("/token-action/tok-1", { returnTo: "token-edit/tok-1?returnTo=settings" });
    await cancel();
    await arriveAt("/token-edit/tok-1?returnTo=settings");
    await renameRecord();
    await arriveAt("/settings");
  });

  const nested = withReturnTo("token-list", "token-detail?returnTo=settings");
  test.each([
    [
      "a chain already at the depth cap loses its nested part, not the jump",
      withReturnTo("/token-edit/tok-1", nested),
      "/token-action/tok-1",
      "/token-edit/tok-1",
    ],
    [
      "an over-long host state is dropped, the jump still works",
      `/token-tabs/tok-1?tab=keys&note=${"x".repeat(600)}`,
      "/token-action",
      "/token-tabs/tok-1",
    ],
  ])("%s", async (_name, start, form, record) => {
    openApp(start);
    await click(headerJump);
    await arriveAt(form, { returnTo: record.slice(1) });
    await cancel();
    await arriveAt(record);
  });
});

describe("a form opened by URL", () => {
  test.each<[string, string, Finish, string]>([
    ["cancelTarget", "/token-create", "cancel", "/token-list"],
    ["redirect", "/token-create", "mintSecret", "/token-list"],
    ["its redirect", "/token-action", "cancel", "/token-list"],
    ["its redirect", "/token-action", "submit", "/token-list"],
    ["the entity's list", "/token-edit", "createRecord", "/token-list"],
    ["returnTo", "/token-edit/tok-1?returnTo=settings", "cancel", "/settings"],
    ["returnTo", "/token-edit/tok-1?returnTo=settings", "renameRecord", "/settings"],
    ["returnTo", "/token-edit/tok-1?returnTo=settings", "deleteRecord", "/settings"],
    // returnTo names another screen of the record that is gone after the delete.
    ["the list", "/token-edit/tok-1?returnTo=token-detail/tok-1", "deleteRecord", "/token-list"],
  ])("goes to %s: %s → %s", async (_target, url, finish, end) => {
    openApp(url);
    await finishes[finish]();
    await arriveAt(end);
  });

  test.each([
    "unknown-screen",
    "//evil.com",
    "https://evil.com",
    "tokens:screen:settings",
    "admin-only",
    "token-create",
    "settings/x/y",
    "token-edit/..",
    "token-edit/%2e%2e",
  ])("a manipulated returnTo=%s falls back to cancelTarget", async (returnTo) => {
    openApp(withReturnTo("/token-create", returnTo));
    await cancel();
    await arriveAt("/token-list");
  });

  test("a singleton ignores returnTo: saving flips it to the update form in place", async () => {
    const write = openApp("/profile-edit?returnTo=settings");
    await screen.findByTestId("field-title");
    typeInto("title", "Saved title");
    await submit();
    await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(inputOf("title").value).toBe("Saved"));
    expect(path()).toBe("/profile-edit");
  });
});
