import { describe, expect, test } from "bun:test";
import { withBootValidatorFixture } from "@cosmicdrift/kumiko-testing/helpers";
import type { FeatureRegistrar } from "@cosmicdrift/kumiko-types/feature-registrar";
import { BootValidationError } from "../boot-validator/boot-rule.ts";
import { validateBoot } from "../boot-validator.ts";
import { defineFeature } from "../define-feature.ts";
import type { ScreenDefinition } from "../types/screen.ts";
import { editScreen, listScreen, stubQuery, stubWrite, textEntity } from "./boot-fixtures.ts";

type Feature = Parameters<typeof validateBoot>[0][number];

function bootMessage(feature: Feature): string {
  try {
    validateBoot(withBootValidatorFixture([feature]));
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
  return "";
}

function bootRuleIds(feature: Feature): string[] {
  try {
    validateBoot(withBootValidatorFixture([feature]));
  } catch (e) {
    if (e instanceof BootValidationError) return e.violations.map((v) => v.ruleId);
    throw e;
  }
  return [];
}

const ADMIN_ACCESS = { roles: ["Admin"] } as const;
const detailSections = { sections: [{ title: "s", fields: ["total"] }] };

function registerHandlers(r: FeatureRegistrar<string>, writes: string[]) {
  r.queryHandler(stubQuery("order:detail", { access: ADMIN_ACCESS, result: { total: 1 } }));
  for (const write of writes) {
    r.writeHandler(stubWrite(write, { access: ADMIN_ACCESS, data: null }));
  }
}

function featureWithDetail(
  screen: {
    primaryAction?: string;
    inlineActions?: readonly string[];
    footerActions?: readonly string[];
    detailFor?: string;
  },
  withEdit = false,
) {
  return defineFeature("shop", (r) => {
    r.entity(textEntity("order", ["name"]));
    registerHandlers(r, ["activate"]);
    if (withEdit) r.screen(editScreen("order-edit", "order", ["name"]));
    r.screen({
      id: "order-detail",
      type: "projectionDetail",
      query: "shop:query:order:detail",
      layout: detailSections,
      actions: [
        {
          kind: "writeHandler",
          id: "activate",
          icon: "check",
          label: "actions.activate",
          handler: "shop:write:activate",
        },
      ],
      ...screen,
    });
  });
}

describe("validateBoot — projectionDetail footerActions", () => {
  test.each<[string, "primaryAction" | "inlineActions"]>([
    ["the primaryAction", "primaryAction"],
    ["an inlineAction", "inlineActions"],
  ])("an action that is also %s is rejected with its rule id", (_name, option) => {
    const other =
      option === "primaryAction" ? { [option]: "activate" } : { [option]: ["activate"] };
    const feature = featureWithDetail({ ...other, footerActions: ["activate"] });
    expect(bootRuleIds(feature)).toEqual(["screen/footer-action-conflict"]);
  });

  test("an unknown id is rejected as unknown action", () => {
    expect(bootMessage(featureWithDetail({ footerActions: ["ghost"] }))).toMatch(/ghost/);
  });
});

describe("validateBoot — projectionDetail action options", () => {
  test.each<[string, Parameters<typeof featureWithDetail>[0], boolean]>([
    ["a declared footerAction", { footerActions: ["activate"] }, false],
    ["a declared primaryAction id", { primaryAction: "activate" }, false],
    ['primaryAction "edit" with detailFor', { primaryAction: "edit", detailFor: "order" }, true],
    ["declared inlineActions", { inlineActions: ["activate"] }, false],
  ])("%s is accepted", (_name, screen, withEdit) => {
    expect(bootMessage(featureWithDetail(screen, withEdit))).toBe("");
  });

  test.each<[string, Parameters<typeof featureWithDetail>[0], RegExp]>([
    [
      "a primaryAction matching no action (lists the declared ids)",
      { primaryAction: "ghost" },
      /primaryAction "ghost" matches no action.*activate/,
    ],
    [
      'primaryAction "edit" without detailFor',
      { primaryAction: "edit" },
      /primaryAction "edit" matches no action.*needs detailFor/,
    ],
    [
      "an inlineAction matching no action (names the option)",
      { inlineActions: ["activate", "ghost"] },
      /inlineActions "ghost" matches no action.*activate/,
    ],
  ])("%s throws", (_name, screen, message) => {
    expect(bootMessage(featureWithDetail(screen))).toMatch(message);
  });
});

type EmptyStateAction = NonNullable<
  NonNullable<Extract<ScreenDefinition, { type: "entityList" }>["emptyState"]>["action"]
>;

function listWithEmptyAction(action: EmptyStateAction) {
  return defineFeature("shop", (r) => {
    r.entity(textEntity("order", ["name"]));
    registerHandlers(r, ["sync"]);
    r.screen(
      listScreen("order-list", "order", ["name"], {
        emptyState: { title: "shop.empty.title", action },
      }),
    );
  });
}

const writeAction = (handler: string, id = "create"): EmptyStateAction => ({
  kind: "writeHandler",
  id,
  label: "x",
  handler,
});

describe("validateBoot — list emptyState", () => {
  test.each<[string, string]>([
    ["without a resolvable icon (the button draws none)", "custom-thing"],
    ["whose id resolves a default icon", "create"],
  ])("an emptyState action %s passes", (_name, id) => {
    expect(bootMessage(listWithEmptyAction(writeAction("shop:write:sync", id)))).toBe("");
  });
});

describe("validateBoot — emptyState action targets", () => {
  function relatedListWithEmptyAction(action: EmptyStateAction) {
    return defineFeature("shop", (r) => {
      registerHandlers(r, ["sync"]);
      r.queryHandler(stubQuery("order:payments", { access: ADMIN_ACCESS, result: { rows: [] } }));
      r.screen({
        id: "order-detail",
        type: "projectionDetail",
        query: "shop:query:order:detail",
        layout: {
          sections: [
            {
              kind: "relatedList",
              title: "Payments",
              query: "shop:query:order:payments",
              columns: ["amount"],
              emptyState: { title: "shop.empty.title", action },
            },
          ],
        },
      });
    });
  }

  const unknownHandler = writeAction("shop:write:ghost");
  const navigate = { kind: "navigate", id: "create", label: "x" } as const;
  const unknownNavigate: EmptyStateAction = { ...navigate, screen: "ghost-screen" };
  const ghostHandler =
    /emptyState action "create" handler "shop:write:ghost" is not a registered write-handler/;
  const ghostScreen = /emptyState action "create" navigate-target "ghost-screen" does not resolve/;

  test.each<[string, ReturnType<typeof listWithEmptyAction>, RegExp]>([
    ["entityList: unregistered handler", listWithEmptyAction(unknownHandler), ghostHandler],
    ["entityList: unknown screen", listWithEmptyAction(unknownNavigate), ghostScreen],
    [
      "entityList: navigate with params",
      listWithEmptyAction({ ...navigate, screen: "order-list", params: { pick: ["name"] } }),
      /emptyState action "create" sets params/,
    ],
    ["relatedList: unregistered handler", relatedListWithEmptyAction(unknownHandler), ghostHandler],
    ["relatedList: unknown screen", relatedListWithEmptyAction(unknownNavigate), ghostScreen],
  ])("an emptyState action throws — %s", (_name, feature, message) => {
    expect(bootMessage(feature)).toMatch(message);
  });

  test("a registered handler on an entityList emptyState action boots", () => {
    expect(bootMessage(listWithEmptyAction(writeAction("shop:write:sync")))).toBe("");
  });
});

describe("validateBoot — redirect tab", () => {
  function featureWithRedirectTab(tab: string) {
    return defineFeature("shop", (r) => {
      registerHandlers(r, ["archive"]);
      r.screen({
        id: "order-target",
        type: "projectionDetail",
        query: "shop:query:order:detail",
        layout: {
          mode: "tabs",
          sections: [
            { id: "overview", title: "Overview", fields: ["total"] },
            { id: "payments", title: "Payments", fields: ["total"] },
          ],
        },
      });
      r.screen({
        id: "order-detail",
        type: "projectionDetail",
        query: "shop:query:order:detail",
        layout: detailSections,
        actions: [
          {
            kind: "writeHandler",
            id: "archive",
            icon: "x",
            label: "actions.archive",
            handler: "shop:write:archive",
            redirect: { screen: "order-target", idFrom: "id", tab },
          },
        ],
      });
    });
  }

  test("a section id of the target tabs screen is accepted", () => {
    expect(bootMessage(featureWithRedirectTab("payments"))).toBe("");
  });

  test("an unknown tab throws", () => {
    expect(bootMessage(featureWithRedirectTab("ghost"))).toMatch(/tab "ghost"/);
  });
});
