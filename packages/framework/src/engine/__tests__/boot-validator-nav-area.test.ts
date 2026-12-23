import { describe, expect, test } from "bun:test";
import { defineFeature } from "../define-feature.ts";
import { listScreen, stubQuery, textEntity, validateBoot } from "./boot-fixtures.ts";

describe("validateBoot — every screen must resolve its own nav area", () => {
  test("a screen with no nav entry, no listScreenId and no resolvable parent → Throw naming listScreenId", () => {
    const feature = defineFeature("app", (r) => {
      r.nav({ id: "home", label: "app.nav.home" });
      r.screen({ id: "orphan", type: "custom", renderer: { react: "Orphan" } });
    });
    expect(() => validateBoot([feature])).toThrow(/no nav entry and no resolvable list/);
    expect(() => validateBoot([feature])).toThrow(/listScreenId/);
  });

  test("the same screen with listScreenId set → no throw", () => {
    const feature = defineFeature("app", (r) => {
      r.nav({ id: "home", label: "app.nav.home" });
      r.screen({
        id: "orphan-list",
        type: "custom",
        renderer: { react: "List" },
        dormant: true,
      });
      r.screen({
        id: "orphan",
        type: "custom",
        renderer: { react: "Orphan" },
        listScreenId: "orphan-list",
      });
    });
    expect(() => validateBoot([feature])).not.toThrow();
  });

  test("resolved via a list screen's rowAction navigate target → no throw", () => {
    const feature = defineFeature("app", (r) => {
      r.queryHandler(stubQuery("orphan:list"));
      r.nav({ id: "home", label: "app.nav.home", screen: "app:screen:orphan-list" });
      r.screen({
        id: "orphan-list",
        type: "projectionList",
        query: "app:query:orphan:list",
        columns: ["name"],
        rowActions: [{ kind: "navigate", id: "open", label: "Open", screen: "orphan" }],
      });
      r.screen({ id: "orphan", type: "custom", renderer: { react: "Orphan" } });
    });
    expect(() => validateBoot([feature])).not.toThrow();
  });

  test("a listScreenId written as a fully-qualified screen QN → no throw", () => {
    const feature = defineFeature("app", (r) => {
      r.nav({ id: "home", label: "app.nav.home" });
      r.screen({
        id: "orphan-list",
        type: "custom",
        renderer: { react: "List" },
        dormant: true,
      });
      r.screen({
        id: "orphan",
        type: "custom",
        renderer: { react: "Orphan" },
        listScreenId: "app:screen:orphan-list",
      });
    });
    expect(() => validateBoot([feature])).not.toThrow();
  });

  test("resolved via a list screen's toolbarAction navigate target → no throw", () => {
    const feature = defineFeature("app", (r) => {
      r.queryHandler(stubQuery("orphan:list"));
      r.nav({ id: "home", label: "app.nav.home", screen: "app:screen:orphan-list" });
      r.screen({
        id: "orphan-list",
        type: "projectionList",
        query: "app:query:orphan:list",
        columns: ["name"],
        toolbarActions: [{ kind: "navigate", id: "create", label: "Create", screen: "orphan" }],
      });
      r.screen({ id: "orphan", type: "custom", renderer: { react: "Orphan" } });
    });
    expect(() => validateBoot([feature])).not.toThrow();
  });

  test("resolved via an entityList screen of the same entity → no throw", () => {
    const feature = defineFeature("app", (r) => {
      r.entity(textEntity("widget", ["name"]));
      r.nav({ id: "home", label: "app.nav.home", screen: "app:screen:widget-list" });
      r.screen({ id: "widget-list", type: "entityList", entity: "widget", columns: ["name"] });
      r.screen({
        id: "widget-edit",
        type: "entityEdit",
        entity: "widget",
        layout: { sections: [{ fields: ["name"] }] },
      });
    });
    expect(() => validateBoot([feature])).not.toThrow();
  });

  test("resolved via an entityList's createScreen → no throw", () => {
    const feature = defineFeature("app", (r) => {
      r.entity(textEntity("widget", ["name"]));
      r.nav({ id: "home", label: "app.nav.home", screen: "app:screen:widget-list" });
      r.screen(listScreen("widget-list", "widget", ["name"], { createScreen: "widget-wizard" }));
      r.screen({ id: "widget-wizard", type: "custom", renderer: { react: "Wizard" } });
    });
    expect(() => validateBoot([feature])).not.toThrow();
  });

  test("dormant: true → no throw even without any other resolution", () => {
    const feature = defineFeature("app", (r) => {
      r.nav({ id: "home", label: "app.nav.home" });
      r.screen({
        id: "orphan",
        type: "custom",
        renderer: { react: "Orphan" },
        dormant: true,
      });
    });
    expect(() => validateBoot([feature])).not.toThrow();
  });

  test("a listScreenId that matches no mounted screen → Throw, even on a dormant screen", () => {
    const feature = defineFeature("app", (r) => {
      r.nav({ id: "home", label: "app.nav.home" });
      r.screen({
        id: "orphan",
        type: "custom",
        renderer: { react: "Orphan" },
        dormant: true,
        listScreenId: "orphan-lsit",
      });
    });
    expect(() => validateBoot([feature])).toThrow(
      /listScreenId "orphan-lsit" matches no mounted screen/,
    );
  });

  test("a screen embedded as a dashboard panel is reached through that dashboard → no throw", () => {
    const feature = defineFeature("app", (r) => {
      r.queryHandler(stubQuery("queue:list"));
      r.nav({ id: "home", label: "app.nav.home", screen: "app:screen:board" });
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
    });
    expect(() => validateBoot([feature])).not.toThrow();
  });

  test("a feature set with no nav entries at all (sample/recipe) → the check does not run", () => {
    const feature = defineFeature("recipe", (r) => {
      r.screen({ id: "orphan", type: "custom", renderer: { react: "Orphan" } });
    });
    expect(() => validateBoot([feature])).not.toThrow();
  });
});

describe("validateBoot — nav home", () => {
  test("nav/home-needs-screen: home without a screen throws", () => {
    const feature = defineFeature("app", (r) => {
      r.nav({ id: "start", label: "app.nav.start", home: true });
    });
    expect(() => validateBoot([feature])).toThrow(/sets home: true without a screen/);
  });

  test("home with a screen boots, several home entries are allowed", () => {
    const feature = defineFeature("app", (r) => {
      r.screen({ id: "a", type: "custom", renderer: { react: "A" } });
      r.screen({ id: "b", type: "custom", renderer: { react: "B" } });
      r.nav({ id: "a", label: "app.nav.a", screen: "app:screen:a", home: true });
      r.nav({ id: "b", label: "app.nav.b", screen: "app:screen:b", home: true });
    });
    expect(() => validateBoot([feature])).not.toThrow();
  });
});
