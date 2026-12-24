import { describe, expect, test } from "bun:test";
import type {
  ProjectionDetailScreenDefinition,
  ProjectionListScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { failure, liveEvents } from "./_kumiko-screen-helpers.tsx";
import {
  type Answer,
  act,
  click,
  inShell,
  type MountScreenOptions,
  mountScreen,
  screen,
  waitFor,
} from "./test-utils.tsx";

const gateQuery = "app:query:tier:status";
const access = { openToAll: { reason: "test handler callable by any signed-in test user" } };
const visibleWhen = { query: gateQuery, field: "available", eq: true };
const met = { available: true };
const unmet = { available: false };

type ListExtra = Partial<ProjectionListScreenDefinition>;

const list = (id: string, extra: ListExtra = {}): ProjectionListScreenDefinition => ({
  id,
  type: "projectionList",
  query: `app:query:${id}:list`,
  columns: [{ field: "name", label: "app.col.name" }],
  access,
  ...extra,
});
const rowOf = (id: string): Answer => [{ id: "r1", name: `${id} row` }];

/** The list `channels` behind the gate, next to every list it can fall back to. */
function mountChannels(
  gate: Answer,
  { channels, upgrade }: { channels?: ListExtra; upgrade?: ListExtra } = {},
  options: MountScreenOptions = {},
) {
  const fallbacks = [list("upgrade", upgrade), list("plans"), list("gone")];
  return mountScreen(list("channels", { visibleWhen, ...channels }), {
    roles: ["User"],
    ...options,
    feature: { screens: fallbacks, ...options.feature },
    answers: {
      [gateQuery]: gate,
      "app:query:second:status": { open: false },
      "app:query:channels:list": rowOf("channels"),
      "app:query:upgrade:list": rowOf("upgrade"),
      "app:query:plans:list": rowOf("plans"),
      "app:query:gone:list": rowOf("gone"),
    },
  });
}

const unavailable = "kumiko-screen-unavailable";
const shownOnScreen = () => [
  ...screen.queryAllByText(/ row$/).map((row) => row.textContent),
  ...screen
    .queryAllByTestId(/^kumiko-screen-(unavailable|not-found|error|loading)$/)
    .map((notice) => notice.getAttribute("data-testid")),
];

/** The fallback is itself locked by a gate that never opens and falls back to `plans`. */
const lockedUpgrade: ListExtra = {
  visibleWhen: { query: "app:query:second:status", field: "open", eq: true },
  fallback: "plans",
};

describe("screen visibleWhen", () => {
  const toUpgrade = { channels: { fallback: "upgrade" } };
  const byReason = { channels: { fallback: { forbidden: "upgrade", notFound: "gone" } } };
  const adminOnly = { ...toUpgrade, upgrade: { access: { roles: ["TenantAdmin"] } } };

  test.each<[string, Answer, Parameters<typeof mountChannels>[1], string]>([
    ["met: the content", met, {}, "channels row"],
    ["unmet: the standard notice", unmet, {}, unavailable],
    ["unmet: the fallback screen", unmet, toUpgrade, "upgrade row"],
    ["unmet, fallback not allowed for the user: the notice", unmet, adminOnly, unavailable],
    [
      "unmet, locked fallback: its own fallback",
      unmet,
      { ...toUpgrade, upgrade: lockedUpgrade },
      "plans row",
    ],
    ["a failing gate counts as unmet (fail-closed)", failure(), {}, unavailable],
    ["403: the fallback `forbidden`", failure({ httpStatus: 403 }), byReason, "upgrade row"],
    ["404: the fallback `notFound`", failure({ httpStatus: 404 }), byReason, "gone row"],
    ["unmet without an entry `hidden`: the notice", unmet, byReason, unavailable],
  ])("%s", async (_name, gate, screens, expected) => {
    const { queries } = mountChannels(gate, screens);
    await waitFor(() => expect(shownOnScreen()).toEqual([expected]));

    // What is not shown is not even queried.
    const loaded = queries.map((query) => query.type).filter((type) => type.endsWith(":list"));
    const shownList = expected.endsWith(" row") ? [expected.replace(" row", "")] : [];
    expect(loaded).toEqual(shownList.map((id) => `app:query:${id}:list`));
  });

  test("another failure without an entry `error`: the banner, retry asks the gate again", async () => {
    const { queries } = mountChannels(failure(), byReason);
    await waitFor(() => expect(shownOnScreen()).toEqual(["kumiko-screen-error"]));
    const before = queries.length;
    await click(screen.getByTestId("kumiko-screen-retry"));
    await waitFor(() => expect(queries.length).toBeGreaterThan(before));
    expect(new Set(queries.map((query) => query.type))).toEqual(new Set([gateQuery]));
  });

  test("while the gate query loads, neither content nor notice", () => {
    const { queries } = mountChannels(() => new Promise(() => undefined));
    expect(shownOnScreen()).toEqual(["kumiko-screen-loading"]);
    expect(queries.map((query) => query.type)).toEqual([gateQuery]);
  });

  test("a failing live refetch keeps the shown content while the last data matches", async () => {
    const live = liveEvents();
    let gate: Answer = met;
    const { queries } = mountChannels(() => gate, {}, { frame: live.frame });
    await screen.findByText("channels row");

    gate = failure();
    await act(async () => live.emit("tier"));
    const gateCalls = () => queries.filter((query) => query.type === gateQuery).length;
    await waitFor(() => expect(gateCalls()).toBe(2));
    await act(async () => {});
    expect(shownOnScreen()).toEqual(["channels row"]);
  });
});

describe("screen visibleWhen.idParam", () => {
  const detail: ProjectionDetailScreenDefinition = {
    id: "case-detail",
    type: "projectionDetail",
    query: "app:query:case:detail",
    access,
    layout: { sections: [{ title: "s", fields: ["name"] }] },
    visibleWhen: { ...visibleWhen, idParam: "caseId" },
  };
  const mountCase = (gate: Answer, options: MountScreenOptions) =>
    mountScreen(detail, {
      roles: ["User"],
      answers: { [gateQuery]: gate },
      data: { id: "c1", name: "case row" },
      ...options,
    });

  test("the gate query receives the route id under idParam", async () => {
    const { queries } = mountCase(met, { entityId: "case-42" });
    await waitFor(() => expect(shownOnScreen()).toEqual(["case row"]));
    expect(queries[0]).toEqual({ type: gateQuery, payload: { caseId: "case-42" } });
  });

  test("a failing gate query shows the notice, not the record", async () => {
    mountCase(failure({ httpStatus: 403 }), { entityId: "case-42" });
    await waitFor(() => expect(shownOnScreen()).toEqual([unavailable]));
  });

  test("without a route id the gate is not queried and the screen counts as hidden", async () => {
    const { queries } = mountCase(met, {});
    await waitFor(() => expect(shownOnScreen()).toEqual([unavailable]));
    expect(queries).toEqual([]);
  });
});

describe("screen visibleWhen inside an app shell", () => {
  const nav = (id: string, label: string) => ({ id, label, screen: id });
  const channelsNav = nav("channels", "Channels");
  const upgradeNav = nav("upgrade", "Upgrade plan");
  const plansNav = nav("plans", "Plans");
  const toUpgrade = { channels: { fallback: "upgrade" } };

  function mountInShell(
    gate: Answer,
    screens: Parameters<typeof mountChannels>[1],
    navs = [channelsNav],
    options: MountScreenOptions = {},
  ) {
    mountChannels(gate, screens, {
      ...inShell,
      nav: { route: { screenId: "channels" } },
      feature: { navs },
      ...options,
    });
  }
  const heading = () => document.querySelector("h1")?.textContent;
  const crumbs = () => document.querySelectorAll("[data-slot='breadcrumb-item']").length;

  test.each<[string, Parameters<typeof mountInShell>, string, number]>([
    ["met: the screen's own breadcrumb", [met, {}], "channels row", 1],
    ["a fallback without nav entry: no breadcrumb", [unmet, toUpgrade], "upgrade row", 0],
    ["the standard notice: no breadcrumb", [unmet, {}], unavailable, 0],
  ])("%s", async (_name, setup, shown, count) => {
    mountInShell(...setup);
    await waitFor(() => expect(shownOnScreen()).toEqual([shown]));
    // The shell drops the crumb of the locked screen in an effect after the content renders.
    await waitFor(() => expect(crumbs()).toBe(count));
  });

  test("a fallback without nav entry is headed by its translated screen title", async () => {
    const translations = { en: { "screen:upgrade.title": "Upgrade your plan" } };
    mountInShell(unmet, toUpgrade, [channelsNav], { translations });
    await waitFor(() => expect(heading()).toBe("Upgrade your plan"));
    expect(shownOnScreen()).toEqual(["upgrade row"]);
  });

  test("a locked fallback chain: the heading of the screen that finally renders", async () => {
    const screens = { ...toUpgrade, upgrade: lockedUpgrade };
    mountInShell(unmet, screens, [channelsNav, upgradeNav, plansNav]);
    await waitFor(() => expect(heading()).toBe("Plans"));
    expect(crumbs()).toBe(1);
  });

  test("the fallback's nav label heads the page until the condition becomes met", async () => {
    const live = liveEvents();
    let gate: Answer = unmet;
    mountInShell(() => gate, toUpgrade, [channelsNav, upgradeNav], {
      frame: (view, schema) => live.frame(inShell.frame?.(view, schema)),
    });
    await waitFor(() => expect(heading()).toBe("Upgrade plan"));
    expect(crumbs()).toBe(1);
    expect(screen.queryByText("Channels")).toBeNull();

    gate = met;
    await act(async () => live.emit("tier"));
    await waitFor(() => expect(heading()).toBe("Channels"));
    expect(crumbs()).toBe(1);
    expect(screen.queryByText("Upgrade plan")).toBeNull();
  });
});
