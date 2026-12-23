import { describe, expect, test } from "bun:test";
import type { FeatureDefinition } from "@cosmicdrift/kumiko-types/feature";
import type { FeatureRegistrar } from "@cosmicdrift/kumiko-types/feature-registrar";
import { defineFeature } from "../define-feature.ts";
import { listScreen, stubQuery, textEntity, validateBoot } from "./boot-fixtures.ts";

type Feature = FeatureRegistrar<"app">;
type ScreenExtra = { readonly dormant?: boolean; readonly listScreenId?: string };

const custom = (id: string, react: string, extra: ScreenExtra = {}) => ({
  id,
  type: "custom" as const,
  renderer: { react },
  ...extra,
});
const orphan = (extra?: ScreenExtra) => custom("orphan", "Orphan", extra);
const app = (setup: (r: Feature) => void) => defineFeature("app", setup);
// A feature with one unrelated nav entry, so the nav-area check is active.
const navApp = (setup: (r: Feature) => void, screen?: string) =>
  app((r) => {
    r.nav({ id: "home", label: "app.nav.home", ...(screen && { screen }) });
    setup(r);
  });
const orphanList = (rest: Record<string, unknown>) =>
  navApp((r) => {
    r.queryHandler(stubQuery("orphan:list"));
    r.screen({
      id: "orphan-list",
      type: "projectionList",
      query: "app:query:orphan:list",
      columns: ["name"],
      ...rest,
    });
    r.screen(orphan());
  }, "app:screen:orphan-list");
const navigate = (id: string, label: string) => ({
  kind: "navigate" as const,
  id,
  label,
  screen: "orphan",
});
const listedOrphan = (listScreenId: string) =>
  navApp((r) => {
    r.screen(custom("orphan-list", "List", { dormant: true }));
    r.screen(orphan({ listScreenId }));
  });

describe("validateBoot — every screen must resolve its own nav area", () => {
  test("a screen with no nav entry, no listScreenId and no resolvable parent → Throw naming listScreenId", () => {
    const feature = navApp((r) => r.screen(orphan()));
    expect(() => validateBoot([feature])).toThrow(/no nav entry and no resolvable list/);
    expect(() => validateBoot([feature])).toThrow(/listScreenId/);
  });

  test.each<[string, FeatureDefinition]>([
    ["the same screen with listScreenId set", listedOrphan("orphan-list")],
    [
      "a listScreenId written as a fully-qualified screen QN",
      listedOrphan("app:screen:orphan-list"),
    ],
    [
      "resolved via a list screen's rowAction navigate target",
      orphanList({ rowActions: [navigate("open", "Open")] }),
    ],
    [
      "resolved via a list screen's toolbarAction navigate target",
      orphanList({ toolbarActions: [navigate("create", "Create")] }),
    ],
    [
      "resolved via an entityList screen of the same entity",
      navApp((r) => {
        r.entity(textEntity("widget", ["name"]));
        r.screen({ id: "widget-list", type: "entityList", entity: "widget", columns: ["name"] });
        r.screen({
          id: "widget-edit",
          type: "entityEdit",
          entity: "widget",
          layout: { sections: [{ fields: ["name"] }] },
        });
      }, "app:screen:widget-list"),
    ],
    [
      "resolved via an entityList's createScreen",
      navApp((r) => {
        r.entity(textEntity("widget", ["name"]));
        r.screen(listScreen("widget-list", "widget", ["name"], { createScreen: "widget-wizard" }));
        r.screen(custom("widget-wizard", "Wizard"));
      }, "app:screen:widget-list"),
    ],
    [
      "dormant: true without any other resolution",
      navApp((r) => r.screen(orphan({ dormant: true }))),
    ],
    [
      "a screen embedded as a dashboard panel, reached through that dashboard",
      navApp((r) => {
        r.queryHandler(stubQuery("queue:list"));
        r.screen({
          id: "queue",
          type: "projectionList",
          query: "app:query:queue:list",
          columns: ["name"],
        });
        r.screen({
          id: "board",
          type: "dashboard",
          panels: [{ kind: "screen", id: "queue-panel", screen: "queue" }],
        });
      }, "app:screen:board"),
    ],
  ])("%s → no throw", (_case, feature) => {
    expect(() => validateBoot([feature])).not.toThrow();
  });

  test("a listScreenId that matches no mounted screen → Throw, even on a dormant screen", () => {
    const feature = navApp((r) => r.screen(orphan({ dormant: true, listScreenId: "orphan-lsit" })));
    expect(() => validateBoot([feature])).toThrow(
      /listScreenId "orphan-lsit" matches no mounted screen/,
    );
  });

  test("a feature set with no nav entries at all (sample/recipe) → the check does not run", () => {
    const feature = defineFeature("recipe", (r) => {
      r.screen(orphan());
    });
    expect(() => validateBoot([feature])).not.toThrow();
  });
});

describe("validateBoot — nav home", () => {
  test("nav/home-needs-screen: home without a screen throws", () => {
    const feature = app((r) => r.nav({ id: "start", label: "app.nav.start", home: true }));
    expect(() => validateBoot([feature])).toThrow(/sets home: true without a screen/);
  });

  test("home with a screen boots, several home entries are allowed", () => {
    const feature = app((r) => {
      for (const id of ["a", "b"]) {
        r.screen(custom(id, id.toUpperCase()));
        r.nav({ id, label: `app.nav.${id}`, screen: `app:screen:${id}`, home: true });
      }
    });
    expect(() => validateBoot([feature])).not.toThrow();
  });
});
