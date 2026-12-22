import { describe, expect, test } from "bun:test";
import { withBootValidatorFixture } from "@cosmicdrift/kumiko-testing/helpers";
import { BootValidationError } from "../boot-validator/boot-rule.ts";
import { validateBoot } from "../boot-validator.ts";
import { defineFeature } from "../define-feature.ts";
import type { ScreenDefinition } from "../types/screen.ts";
import { editScreen, listScreen, stubQuery, stubWrite, textEntity } from "./boot-fixtures.ts";

function bootMessage(feature: Parameters<typeof validateBoot>[0][number]): string {
  try {
    validateBoot(withBootValidatorFixture([feature]));
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
  return "";
}

function bootRuleIds(feature: Parameters<typeof validateBoot>[0][number]): string[] {
  try {
    validateBoot(withBootValidatorFixture([feature]));
  } catch (e) {
    if (e instanceof BootValidationError) return e.violations.map((v) => v.ruleId);
    throw e;
  }
  return [];
}

const ADMIN_ACCESS = { roles: ["Admin"] } as const;

function registerHandlers(r: Parameters<Parameters<typeof defineFeature>[1]>[0], writes: string[]) {
  r.queryHandler(stubQuery("order:detail", { access: ADMIN_ACCESS, result: { total: 1 } }));
  for (const write of writes) {
    r.writeHandler(stubWrite(write, { access: ADMIN_ACCESS, data: null }));
  }
}

const detailSections = { sections: [{ title: "s", fields: ["total"] }] };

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
    if (withEdit) {
      r.screen(editScreen("order-edit", "order", ["name"]));
    }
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
  test("an action that is also the primaryAction is rejected with its rule id", () => {
    expect(
      bootRuleIds(featureWithDetail({ primaryAction: "activate", footerActions: ["activate"] })),
    ).toEqual(["screen/footer-action-conflict"]);
  });

  test("an action that is also an inlineAction is rejected", () => {
    expect(
      bootRuleIds(featureWithDetail({ inlineActions: ["activate"], footerActions: ["activate"] })),
    ).toEqual(["screen/footer-action-conflict"]);
  });

  test("an unknown id is rejected as unknown action", () => {
    expect(bootMessage(featureWithDetail({ footerActions: ["ghost"] }))).toMatch(/ghost/);
  });

  test("a declared action passes", () => {
    expect(bootMessage(featureWithDetail({ footerActions: ["activate"] }))).toBe("");
  });
});

describe("validateBoot — projectionDetail primaryAction", () => {
  test("a declared action id is accepted", () => {
    expect(bootMessage(featureWithDetail({ primaryAction: "activate" }))).toBe("");
  });

  test("an id matching no action throws and lists the declared ids", () => {
    expect(bootMessage(featureWithDetail({ primaryAction: "ghost" }))).toMatch(
      /primaryAction "ghost" matches no action.*activate/,
    );
  });

  test('"edit" without detailFor throws', () => {
    expect(bootMessage(featureWithDetail({ primaryAction: "edit" }))).toMatch(
      /primaryAction "edit" matches no action.*needs detailFor/,
    );
  });

  test('"edit" with detailFor is accepted', () => {
    expect(
      bootMessage(featureWithDetail({ primaryAction: "edit", detailFor: "order" }, true)),
    ).toBe("");
  });
});

describe("validateBoot — projectionDetail inlineActions", () => {
  test("declared action ids are accepted", () => {
    expect(bootMessage(featureWithDetail({ inlineActions: ["activate"] }))).toBe("");
  });

  test("an id matching no action throws and names the option", () => {
    expect(bootMessage(featureWithDetail({ inlineActions: ["activate", "ghost"] }))).toMatch(
      /inlineActions "ghost" matches no action.*activate/,
    );
  });
});

describe("validateBoot — list emptyState", () => {
  function listWithEmptyAction(actionId: string) {
    return defineFeature("shop", (r) => {
      r.entity(textEntity("order", ["name"]));
      registerHandlers(r, ["sync"]);
      r.screen(
        listScreen("order-list", "order", ["name"], {
          emptyState: {
            title: "shop.empty.title",
            action: { kind: "writeHandler", id: actionId, label: "x", handler: "shop:write:sync" },
          },
        }),
      );
    });
  }

  test("an emptyState action without a resolvable icon passes (the button draws none)", () => {
    expect(bootMessage(listWithEmptyAction("custom-thing"))).toBe("");
  });

  test("an emptyState action whose id resolves a default icon passes the icon check", () => {
    expect(bootMessage(listWithEmptyAction("create"))).toBe("");
  });
});

describe("validateBoot — emptyState action targets", () => {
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

  const unknownHandler: EmptyStateAction = {
    kind: "writeHandler",
    id: "create",
    label: "x",
    handler: "shop:write:ghost",
  };
  const unknownNavigate: EmptyStateAction = {
    kind: "navigate",
    id: "create",
    label: "x",
    screen: "ghost-screen",
  };

  test("an entityList emptyState action with an unregistered handler throws", () => {
    expect(bootMessage(listWithEmptyAction(unknownHandler))).toMatch(
      /emptyState action "create" handler "shop:write:ghost" is not a registered write-handler/,
    );
  });

  test("an entityList emptyState action navigating to an unknown screen throws", () => {
    expect(bootMessage(listWithEmptyAction(unknownNavigate))).toMatch(
      /emptyState action "create" navigate-target "ghost-screen" does not resolve/,
    );
  });

  test("an emptyState navigate action with params throws", () => {
    const action: EmptyStateAction = {
      kind: "navigate",
      id: "create",
      label: "x",
      screen: "order-list",
      params: { pick: ["name"] },
    };
    expect(bootMessage(listWithEmptyAction(action))).toMatch(
      /emptyState action "create" sets params/,
    );
  });

  test("a registered handler on an entityList emptyState action boots", () => {
    const action: EmptyStateAction = {
      kind: "writeHandler",
      id: "create",
      label: "x",
      handler: "shop:write:sync",
    };
    expect(bootMessage(listWithEmptyAction(action))).toBe("");
  });

  test("a relatedList emptyState action with an unregistered handler throws", () => {
    expect(bootMessage(relatedListWithEmptyAction(unknownHandler))).toMatch(
      /emptyState action "create" handler "shop:write:ghost" is not a registered write-handler/,
    );
  });

  test("a relatedList emptyState action navigating to an unknown screen throws", () => {
    expect(bootMessage(relatedListWithEmptyAction(unknownNavigate))).toMatch(
      /emptyState action "create" navigate-target "ghost-screen" does not resolve/,
    );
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
