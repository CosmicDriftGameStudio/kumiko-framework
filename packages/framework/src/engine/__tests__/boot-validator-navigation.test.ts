import { describe, expect, test } from "bun:test";
import type { FeatureRegistrar } from "@cosmicdrift/kumiko-types/feature-registrar";
import * as z from "zod";
import { createEntity, createTextField } from "../factories.ts";
import type { ProjectionListScreenDefinition, ScreenDefinition } from "../types/screen.ts";
import {
  booting,
  editScreen,
  listScreen,
  projectionDetail,
  projectionList,
  rawBooting,
  stubQuery,
  textEntity,
  translate,
} from "./boot-fixtures.ts";

type Setup = (r: FeatureRegistrar) => void;
type Nav = Parameters<FeatureRegistrar["nav"]>[0];

const LIST = "app:query:items:list";
type CustomScreen = Extract<ScreenDefinition, { type: "custom" }>;
const custom = (id: string, extra: Partial<CustomScreen> = {}): CustomScreen => ({
  id,
  type: "custom",
  renderer: { react: "stub" },
  ...extra,
});
const items = (rest: Partial<ProjectionListScreenDefinition> = {}) =>
  projectionList("items", LIST, ["name"], rest);

describe("validateBoot — every screen must resolve its own nav area", () => {
  // The nav entry makes the check active; it leads to `navScreen` or nowhere.
  const reaching = (navScreen: string | undefined, ...screens: ScreenDefinition[]) =>
    booting("app", (r) => {
      const screen = navScreen && { screen: `app:screen:${navScreen}` };
      r.nav({ id: "home", label: "app.nav.home", ...screen });
      r.entity(textEntity("widget", ["name"]));
      r.queryHandler(stubQuery("items:list"));
      for (const definition of screens) r.screen(definition);
    });
  const orphan = (extra: Partial<CustomScreen> = {}) => custom("orphan", extra);
  const dormantList = custom("items", { dormant: true });
  const toOrphan = { kind: "navigate", id: "open", label: "Open", screen: "orphan" } as const;
  const board: ScreenDefinition = {
    id: "board",
    type: "dashboard",
    panels: [{ kind: "screen", id: "queue-panel", screen: "items" }],
  };

  test.each<[string, () => void]>([
    ["its listScreenId", reaching(undefined, dormantList, orphan({ listScreenId: "items" }))],
    [
      "a fully-qualified listScreenId",
      reaching(undefined, dormantList, orphan({ listScreenId: "app:screen:items" })),
    ],
    ["a list's rowAction", reaching("items", items({ rowActions: [toOrphan] }), orphan())],
    ["a list's toolbarAction", reaching("items", items({ toolbarActions: [toOrphan] }), orphan())],
    [
      "an entityList of the same entity",
      reaching(
        "widgets",
        listScreen("widgets", "widget", ["name"]),
        editScreen("widget-edit", "widget", ["name"]),
      ),
    ],
    [
      "an entityList's createScreen",
      reaching(
        "widgets",
        listScreen("widgets", "widget", ["name"], { createScreen: "orphan" }),
        orphan(),
      ),
    ],
    ["dormant: true", reaching(undefined, orphan({ dormant: true }))],
    ["the dashboard that embeds it", reaching("board", items(), board)],
    // Samples and recipes have no nav, so the check does not run.
    ["a feature set without any nav", booting("recipe", (r) => r.screen(orphan()))],
  ])("a screen is resolved by %s", (_name, boot) => {
    expect(boot).not.toThrow();
  });

  test.each<[RegExp, Partial<CustomScreen>]>([
    [/no nav entry and no resolvable list/, {}],
    [/listScreenId/, {}],
    [
      /listScreenId "orphan-lsit" matches no mounted screen/,
      { dormant: true, listScreenId: "orphan-lsit" },
    ],
  ])("%p: rejects an unreached screen with %j", (message, extra) => {
    expect(reaching(undefined, orphan(extra))).toThrow(message);
  });
});

describe("validateBoot — nav entries", () => {
  const navs = (...entries: Omit<Nav, "label">[]) =>
    booting("app", (r) => {
      for (const { id, screen } of entries) if (screen) r.screen(custom(id));
      for (const entry of entries) r.nav({ label: `app.nav.${entry.id}`, ...entry });
    });
  const home = (id: string) => ({ id, screen: `app:screen:${id}`, home: true });
  const area = { id: "area" };
  const sub = { id: "sub", parent: "app:nav:area" };

  test.each<[string, () => void]>([
    ["several home entries with a screen", navs(home("a"), home("b"))],
    [
      "collapsedByDefault with collapsible",
      navs({ ...area, collapsible: true, collapsedByDefault: true }, sub),
    ],
    ["a collapsible top-level entry", navs({ ...area, collapsible: true }, sub)],
  ])("%s boot", (_name, boot) => {
    expect(boot).not.toThrow();
  });

  test.each<[RegExp, () => void]>([
    [
      /sets home: true without a screen/,
      booting("app", (r) => r.nav({ id: "start", label: "app.nav.start", home: true })),
    ],
    [/collapsedByDefault without collapsible/, navs({ ...area, collapsedByDefault: true }, sub)],
    [
      /Nav entry "sub" is collapsible but sets parent "app:nav:area"/,
      navs(area, { ...sub, collapsible: true }),
    ],
  ])("rejects %p", (message, boot) => {
    expect(boot).toThrow(message);
  });
});

describe("validateBoot — screen visibleWhen", () => {
  type Gate = Pick<ScreenDefinition, "visibleWhen" | "fallback">;

  const gated = (gate: Gate, upgradeGate: Gate = {}, onDetail = false) =>
    rawBooting("app", (r) => {
      const outputSchema = z.object({ enabled: z.boolean() });
      const recordId = z.string().uuid();
      for (const [name, schema] of [
        ["status", z.object({})],
        ["scoped", z.object({ tierId: z.string() })],
        ["record", z.object({ recordId })],
        ["record-extra", z.object({ recordId, other: z.string() })],
      ] as const) {
        r.queryHandler(stubQuery(name, { schema, outputSchema }));
      }
      r.queryHandler(stubQuery("items:list"));
      r.screen(projectionList("upgrade", LIST, ["name"], upgradeGate));
      r.screen(onDetail ? projectionDetail("items", LIST, ["name"], gate) : items(gate));
      translate(r, "screen:items.title", "screen:upgrade.title");
      translate(r, "entity:__projection-detail__:field:name");
    });
  const when = (query: string, rest: object = {}) => ({
    visibleWhen: { query: `app:query:${query}`, field: "enabled", eq: true, ...rest },
  });
  const status = when("status");
  const byId = { idParam: "recordId" };
  // A string-keyed map stands in for untyped (JS or generated) callers.
  const misspelled: Record<string, string> = { forbiden: "upgrade" };

  test.each<[string, () => void]>([
    ["a fallback screen", gated({ ...status, fallback: "upgrade" })],
    [
      "a fallback by reason",
      gated({ ...status, fallback: { forbidden: "upgrade", notFound: "upgrade" } }),
    ],
    ["idParam for a required id on projectionDetail", gated(when("record", byId), {}, true)],
  ])("accepts %s", (_name, boot) => {
    expect(boot).not.toThrow();
  });

  test.each<[RegExp, Gate]>([
    [
      /Screen "items" \(projectionList\) visibleWhen query "app:query:ghost" is not a registered query-handler/,
      when("ghost"),
    ],
    [
      /Screen "items" \(projectionList\) visibleWhen references field "enable" which is not present in query "app:query:status"'s outputSchema/,
      when("status", { field: "enable" }),
    ],
    [
      /visibleWhen query "app:query:scoped" requires input; visibleWhen queries run with an empty payload/,
      when("scoped"),
    ],
    [
      /Screen "items" \(projectionList\) visibleWhen\.idParam is only supported on projectionDetail/,
      when("record", byId),
    ],
    [/fallback without visibleWhen/, { fallback: "upgrade" }],
    [/fallback map is empty/, { ...status, fallback: {} }],
    [/unknown reason "forbiden"/, { ...status, fallback: misspelled }],
    [/fallback "ghost" does not resolve/, { ...status, fallback: "ghost" }],
    [/fallback "ghost" does not resolve/, { ...status, fallback: { notFound: "ghost" } }],
    [/fallback points at the screen itself/, { ...status, fallback: "items" }],
    [/fallback points at the screen itself/, { ...status, fallback: { error: "items" } }],
  ])("%p: rejects %j", (message, gate) => {
    expect(gated(gate)).toThrow(message);
  });

  test.each([["upgrade"], [{ hidden: "upgrade" }]])(
    "rejects the fallback %j whose screen has its own visibleWhen",
    (fallback) => {
      expect(gated({ ...status, fallback }, status)).toThrow(
        /fallback "upgrade" has its own visibleWhen/,
      );
    },
  );

  test("on projectionDetail a required id needs idParam and must be the only one", () => {
    expect(gated(when("record"), {}, true)).toThrow(/requires input; .*set visibleWhen\.idParam/);
    expect(gated(when("record-extra", byId), {}, true)).toThrow(
      /requires input beyond idParam "recordId"/,
    );
  });
});

describe("validateBoot — detailFor screens", () => {
  const details = (screens: Record<string, string>) =>
    rawBooting("demo", (r) => {
      r.entity(textEntity("item", ["name"], "Items"));
      for (const [id, detailFor] of Object.entries(screens)) r.screen(custom(id, { detailFor }));
      const titles = Object.keys(screens).map((id) => `screen:${id}.title`);
      translate(r, "demo:entity:item:field:name", ...titles);
    });

  test("one detail screen or none per entity boots", () => {
    expect(details({ "item-detail": "item" })).not.toThrow();
    expect(details({})).not.toThrow();
  });

  test.each<[RegExp, Record<string, string>]>([
    [/detailFor: "item"/, { a: "item", b: "item" }],
    [/demo:screen:a/, { a: "item", b: "item" }],
    [/demo:screen:b/, { a: "item", b: "item" }],
    [/"ghost"/, { "item-detail": "ghost" }],
  ])("%p: rejects %j", (message, screens) => {
    expect(details(screens)).toThrow(message);
  });
});

describe("validateBoot — i18n surface keys", () => {
  const FIELD = "demo:entity:item:field:name";
  const GROUP = "demo:group.basics";
  const sortable = createTextField({ personal: false, reason: "test_fixture", sortable: true });
  const translated = (setup: Setup, ...keys: string[]) =>
    rawBooting("demo", (r) => {
      r.entity(createEntity({ name: "item", fields: { name: sortable } }));
      setup(r);
      if (keys.length > 0) translate(r, ...keys);
    });
  const list: Setup = (r) => {
    const defaultSort = { field: "name", dir: "asc" } as const;
    r.screen(listScreen("item-list", "item", ["name"], { defaultSort }));
  };
  const grouped: Setup = (r) => {
    const sections = [{ groups: [{ title: GROUP, fields: ["name"] }] }];
    r.screen(editScreen("item-edit", "item", [], { layout: { sections } }));
  };

  test("boots when every key the screen derives is translated", () => {
    expect(translated(list, "screen:item-list.title", FIELD)).not.toThrow();
    expect(translated(grouped, "screen:item-edit.title", GROUP, FIELD)).not.toThrow();
  });

  test("a key needs no translation in every locale", () => {
    const germanOnly = rawBooting("demo", (r) => {
      r.nav({ id: "home", label: "demo:nav.home" });
      r.translations({ keys: { "demo:nav.home": { de: "Start" } } });
    });
    expect(germanOnly).not.toThrow();
  });

  test.each<[string, () => void]>([
    ["screen:item-list.title", translated(list, FIELD)],
    ["screen:item-list.title", translated(list)],
    // requiredKeysFromScreen once read only section.fields, so groups slipped past this guard.
    [FIELD, translated(grouped, "screen:item-edit.title", GROUP)],
    [GROUP, translated(grouped, "screen:item-edit.title", FIELD)],
  ])("rejects a missing %s", (key, boot) => {
    expect(boot).toThrow(`required translation key missing: "${key}"`);
  });
});
