import { describe, expect, test } from "bun:test";
import * as z from "zod";
import { defineFeature } from "../../engine/define-feature.ts";
import { createRegistry } from "../../engine/registry.ts";
import type { FeatureDefinition } from "../../engine/types";
import {
  booleanFacetOptionKeys,
  handlerDescriptionKey,
  handlerFieldLabelKey,
  handlerTitleKey,
  handlerTranslationKeys,
  requiredKeysFromFeature,
  requiredKeysFromScreen,
  selectFacetOptionKey,
} from "../required-surface-keys.ts";

describe("required-surface-keys helpers", () => {
  test("booleanFacetOptionKeys emits true/false option keys", () => {
    expect(booleanFacetOptionKeys("tenant", "tenant", "isEnabled")).toEqual([
      "tenant:entity:tenant:field:isEnabled:option:true",
      "tenant:entity:tenant:field:isEnabled:option:false",
    ]);
  });

  test("selectFacetOptionKey encodes option value", () => {
    expect(selectFacetOptionKey("user", "user", "status", "active")).toBe(
      "user:entity:user:field:status:option:active",
    );
  });
});

describe("requiredKeysFromScreen — entityList expandableRow", () => {
  test("includes the sub-list's title, column labels and row-action labels", () => {
    const keys = requiredKeysFromScreen("campaigns", {
      id: "campaign-list",
      type: "entityList",
      entity: "campaign",
      columns: ["name"],
      expandableRow: {
        kind: "relatedList",
        title: "campaigns:posts:title",
        query: "campaigns:query:post:list",
        parentParam: "campaign",
        columns: [{ field: "datum", label: "campaigns:posts:date" }],
        emptyState: { title: "campaigns:posts:empty", description: "campaigns:posts:empty-hint" },
        arrange: { handler: "campaigns:write:arrange", hint: "campaigns:posts:arrange-hint" },
        rowActions: [
          {
            kind: "writeHandler",
            id: "mark-posted",
            label: "campaigns:posts:mark-posted",
            handler: "campaigns:write:mark-posted",
          },
        ],
      },
    });
    expect(keys).toContain("campaigns:posts:title");
    expect(keys).toContain("campaigns:posts:date");
    expect(keys).toContain("campaigns:posts:mark-posted");
    expect(keys).toContain("campaigns:posts:empty");
    expect(keys).toContain("campaigns:posts:empty-hint");
    expect(keys).toContain("campaigns:posts:arrange-hint");
  });
});

describe("requiredKeysFromScreen — entityList expandableRow table.grouping", () => {
  test("requires the group header keys of an expandable sub-list", () => {
    const keys = requiredKeysFromScreen("campaigns", {
      id: "campaign-list",
      type: "entityList",
      entity: "campaign",
      columns: ["name"],
      expandableRow: {
        kind: "relatedList",
        title: "campaigns:posts:title",
        query: "campaigns:query:post:list",
        parentParam: "campaign",
        columns: ["datum"],
        table: {
          grouping: {
            field: "status",
            collapsedWhen: "done",
            label: "campaigns:posts:group",
            labels: { done: "campaigns:posts:group-done" },
          },
        },
      },
    });
    expect(keys).toContain("campaigns:posts:group");
    expect(keys).toContain("campaigns:posts:group-done");
  });
});

describe("requiredKeysFromScreen — projectionDetail writeForm section", () => {
  test("includes the section description alongside title and submit label", () => {
    const keys = requiredKeysFromScreen("billing", {
      id: "invoice-detail",
      type: "projectionDetail",
      layout: {
        sections: [
          {
            kind: "writeForm",
            title: "billing:form:title",
            description: "billing:form:description",
            submitLabel: "billing:form:submit",
            handler: "billing:write:invoice:update",
            fieldDefs: {},
            fields: [],
          },
        ],
      },
    } as unknown as Parameters<typeof requiredKeysFromScreen>[1]);
    expect(keys).toContain("billing:form:title");
    expect(keys).toContain("billing:form:description");
    expect(keys).toContain("billing:form:submit");
  });
});

describe("requiredKeysFromFeature — filterable multiSelect facets", () => {
  test("requires one option key per multiSelect option", () => {
    const feature = {
      name: "crm",
      screens: { list: { type: "entityList", entity: "contact", columns: [] } },
      navs: {},
      workspaces: {},
      configKeys: {},
      entities: {
        contact: {
          fields: { tags: { type: "multiSelect", filterable: true, options: ["a", "b"] } },
        },
      },
    } as unknown as FeatureDefinition;
    const keys = requiredKeysFromFeature(feature);
    expect(keys).toContain(selectFacetOptionKey("crm", "contact", "tags", "a"));
    expect(keys).toContain(selectFacetOptionKey("crm", "contact", "tags", "b"));
  });
});

describe("requiredKeysFromScreen — list emptyState and description", () => {
  const emptyState = {
    title: "shop:orders:empty",
    description: "shop:orders:empty-hint",
    action: {
      kind: "writeHandler" as const,
      id: "sync",
      label: "shop:orders:sync",
      handler: "shop:write:sync",
    },
  };

  test("entityList requires emptyState title, description, action label and screen description", () => {
    const keys = requiredKeysFromScreen("shop", {
      id: "order-list",
      type: "entityList",
      entity: "order",
      columns: ["name"],
      description: "shop:orders:description",
      emptyState,
    });
    expect(keys).toEqual(
      expect.arrayContaining([
        "shop:orders:empty",
        "shop:orders:empty-hint",
        "shop:orders:sync",
        "shop:orders:description",
      ]),
    );
  });

  test("projectionList requires the same keys", () => {
    const keys = requiredKeysFromScreen("shop", {
      id: "order-overview",
      type: "projectionList",
      query: "shop:query:order:list",
      columns: [{ field: "name", label: "shop:orders:name" }],
      description: "shop:orders:description",
      emptyState,
    });
    expect(keys).toEqual(
      expect.arrayContaining([
        "shop:orders:empty",
        "shop:orders:empty-hint",
        "shop:orders:sync",
        "shop:orders:description",
      ]),
    );
  });
});

describe("requiredKeysFromScreen — emptyLabel", () => {
  const screenWith = (emptyLabel: string) =>
    ({
      id: "pick-plan",
      type: "actionForm",
      handler: "shop:write:pick",
      fields: { plan: { type: "select", options: ["a", "b"] } },
      layout: { sections: [{ fields: [{ field: "plan", emptyLabel }] }] },
    }) as unknown as Parameters<typeof requiredKeysFromScreen>[1];

  test("an i18n key is required, a literal is not", () => {
    expect(requiredKeysFromScreen("shop", screenWith("shop:plan:none"))).toContain(
      "shop:plan:none",
    );
    expect(requiredKeysFromScreen("shop", screenWith("No plan"))).not.toContain("No plan");
  });
});

describe("requiredKeysFromScreen — optionDescriptions", () => {
  test("an actionForm select requires the i18n key of every option description", () => {
    const keys = requiredKeysFromScreen("shop", {
      id: "pick-plan",
      type: "actionForm",
      handler: "shop:write:pick",
      fields: {
        plan: {
          type: "select",
          options: ["a", "b"],
          optionDescriptions: { a: "shop:plan:a-description", b: "shop:plan:b-description" },
        },
      },
      layout: { sections: [{ fields: ["plan"] }] },
    } as unknown as Parameters<typeof requiredKeysFromScreen>[1]);
    expect(keys).toEqual(
      expect.arrayContaining(["shop:plan:a-description", "shop:plan:b-description"]),
    );
  });
});

describe("requiredKeysFromScreen — field texts and success links", () => {
  const fieldSpec = {
    field: "slug",
    placeholder: "shop:slug:hint",
    prefix: "shop:slug:prefix",
    suffix: { field: "domain" },
    fillAction: { label: "shop:slug:suggest", query: "shop:query:slug:suggest", field: "slug" },
  };
  const literalSpec = {
    field: "slug",
    placeholder: "Type a slug",
    prefix: "/shop/",
    suffix: ".example.com",
    fillAction: { label: "Suggest", query: "shop:query:slug:suggest", field: "slug" },
  };

  test("actionForm requires success link and item link labels and the field placeholder, affix and fill labels", () => {
    const keys = requiredKeysFromScreen("shop", {
      id: "create-shop",
      type: "actionForm",
      handler: "shop:write:create",
      fields: { slug: { type: "text" }, domain: { type: "text" } },
      layout: { sections: [{ fields: [fieldSpec, "domain"] }] },
      successLinks: [
        { screen: "shop-list", label: "shop:link:list" },
        { screen: "shop-edit", idFrom: "id", label: "Open shop" },
      ],
      successItems: { field: "results", link: { screen: "shop-list", label: "shop:link:open" } },
    } as unknown as Parameters<typeof requiredKeysFromScreen>[1]);
    expect(keys).toEqual(
      expect.arrayContaining([
        "shop:link:list",
        "shop:link:open",
        "shop:slug:hint",
        "shop:slug:prefix",
        "shop:slug:suggest",
      ]),
    );
    expect(keys).not.toContain("domain");
    expect(keys).not.toContain("Open shop");
  });

  test("actionForm preview requires banner action, locked reason and empty text keys", () => {
    const keys = requiredKeysFromScreen("shop", {
      id: "shop-form",
      type: "actionForm",
      handler: "shop:write:create",
      fields: { slug: { type: "text" } },
      layout: { sections: [{ fields: ["slug"] }] },
      preview: {
        query: "shop:query:preview",
        bannerField: "banner",
        bannerAction: { screen: "shop-list", label: "shop:preview:open" },
        lockedWhileIncomplete: { reasonI18nKey: "shop:preview:locked" },
        list: {
          field: "rows",
          columns: [{ field: "name", label: "shop:preview:name" }],
          emptyText: "shop:preview:empty",
        },
      },
    } as unknown as Parameters<typeof requiredKeysFromScreen>[1]);
    expect(keys).toEqual(
      expect.arrayContaining(["shop:preview:open", "shop:preview:locked", "shop:preview:empty"]),
    );
  });

  test("entityEdit requires the same field texts", () => {
    const keys = requiredKeysFromScreen("shop", {
      id: "shop-edit",
      type: "entityEdit",
      entity: "shop",
      layout: { sections: [{ fields: [fieldSpec] }] },
    } as unknown as Parameters<typeof requiredKeysFromScreen>[1]);
    expect(keys).toEqual(
      expect.arrayContaining(["shop:slug:hint", "shop:slug:prefix", "shop:slug:suggest"]),
    );
  });

  test("configEdit and secretMint steps require the field texts", () => {
    const configKeys = requiredKeysFromScreen(
      "shop",
      {
        id: "shop-config",
        type: "configEdit",
        fields: { slug: { type: "text" } },
        layout: { sections: [{ fields: [fieldSpec] }] },
      } as unknown as Parameters<typeof requiredKeysFromScreen>[1],
      { treatDotFormAsKey: true },
    );
    expect(configKeys).toContain("shop:slug:hint");
    const mintKeys = requiredKeysFromScreen("shop", {
      id: "shop-mint",
      type: "secretMint",
      fields: { slug: { type: "text" } },
      layout: { sections: [{ fields: [fieldSpec] }] },
      reveal: { fields: [] },
    } as unknown as Parameters<typeof requiredKeysFromScreen>[1]);
    expect(mintKeys).toContain("shop:slug:suggest");
  });

  test("literal placeholder, affix and fill label are no keys", () => {
    const keys = requiredKeysFromScreen("shop", {
      id: "create-shop",
      type: "actionForm",
      handler: "shop:write:create",
      fields: { slug: { type: "text" } },
      layout: { sections: [{ fields: [literalSpec] }] },
    } as unknown as Parameters<typeof requiredKeysFromScreen>[1]);
    for (const literal of ["Type a slug", "/shop/", ".example.com", "Suggest"]) {
      expect(keys).not.toContain(literal);
    }
  });

  test("a screen with an unknown type yields only its title key", () => {
    expect(requiredKeysFromScreen("shop", { id: "mystery", type: "bogus" } as never)).toEqual([
      "screen:mystery.title",
    ]);
  });
});

describe("requiredKeysFromScreen — record guidance and dashboard text", () => {
  test("projectionDetail steps title, empty label and action labels are required", () => {
    const keys = requiredKeysFromScreen("shop", {
      id: "order-detail",
      type: "projectionDetail",
      query: "shop:query:order:detail",
      layout: { sections: [] },
      steps: {
        field: "steps",
        title: "shop:order:steps-title",
        emptyLabel: "shop:order:steps-empty",
        actions: [{ kind: "navigate", id: "edit", label: "shop:order:edit", screen: "order-edit" }],
      },
    });
    expect(keys).toContain("shop:order:steps-title");
    expect(keys).toContain("shop:order:steps-empty");
    expect(keys).toContain("shop:order:edit");
  });

  test("a list hint emptyLabel is required", () => {
    const keys = requiredKeysFromScreen("shop", {
      id: "orders",
      type: "projectionList",
      query: "shop:query:order:list",
      columns: [{ field: "hint", hint: { emptyLabel: "shop:orders:nothing-open" } }],
    });
    expect(keys).toContain("shop:orders:nothing-open");
  });

  test("text panel blocks require string keys and the i18nKey of DashboardI18nText", () => {
    const keys = requiredKeysFromScreen("shop", {
      id: "overview",
      type: "dashboard",
      panels: [
        {
          kind: "text",
          id: "help",
          query: "shop:query:help:blocks",
          blocks: [
            { kind: "heading", text: "shop:help:heading" },
            { kind: "paragraph", text: { i18nKey: "shop:help:paragraph" } },
            { kind: "list", items: ["shop:help:item", { i18nKey: "shop:help:item-two" }] },
          ],
        },
      ],
    });
    expect(keys).toContain("shop:help:heading");
    expect(keys).toContain("shop:help:paragraph");
    expect(keys).toContain("shop:help:item");
    expect(keys).toContain("shop:help:item-two");
  });
});

describe("requiredKeysFromScreen — board-gap labels", () => {
  test("all three texts of a folding screen row are required", () => {
    const keys = requiredKeysFromScreen("shop", {
      id: "overview",
      type: "dashboard",
      panels: [
        {
          kind: "screen",
          id: "people",
          screen: "shop:screen:people",
          collapsed: {
            row: "people",
            actionLabel: "shop:people:add",
            hint: "shop:people:hint",
            wayLabel: "shop:people:way",
          },
        },
      ],
    });
    expect(keys).toEqual(
      expect.arrayContaining(["shop:people:add", "shop:people:hint", "shop:people:way"]),
    );
  });

  test("sortOptions labels of a list are required", () => {
    const keys = requiredKeysFromScreen("shop", {
      id: "orders",
      type: "projectionList",
      query: "shop:query:order:list",
      columns: ["number"],
      sortOptions: [{ field: "number", dir: "asc", label: "shop:sort:number" }],
    });
    expect(keys).toContain("shop:sort:number");
  });

  test("list panel subtitle and footerLink label and stat-group link label are required", () => {
    const keys = requiredKeysFromScreen("shop", {
      id: "overview",
      type: "dashboard",
      panels: [
        {
          kind: "list",
          id: "now",
          label: "shop:today:now",
          subtitle: "shop:today:now-sub",
          query: "shop:query:order:now",
          columns: [{ field: "number" }],
          footerLink: { label: "shop:today:all", screen: "orders" },
        },
        {
          kind: "stat-group",
          id: "inbox",
          label: "shop:today:inbox",
          link: { label: "shop:today:inbox-link", screen: "orders" },
          stats: [],
        },
      ],
    });
    expect(keys).toContain("shop:today:now-sub");
    expect(keys).toContain("shop:today:all");
    expect(keys).toContain("shop:today:inbox-link");
  });
});

describe("handlerTranslationKeys", () => {
  const feature = defineFeature("orderDesk", (r) => {
    r.writeHandler({
      name: "order:approve",
      schema: z.object({ id: z.string(), note: z.string() }),
      handler: async () => ({ isSuccess: true as const, data: {} }),
      access: { roles: ["Admin"] },
    });
    r.queryHandler({
      name: "order:summary",
      schema: z.object({}),
      handler: async () => ({}),
      access: { roles: ["Admin"] },
    });
  });

  test("keys match the QNs the registry gives the handlers", () => {
    const registry = createRegistry([feature]);
    const [writeQn] = [...registry.getAllWriteHandlers().keys()];
    const [queryQn] = [...registry.getAllQueryHandlers().keys()];
    if (writeQn === undefined || queryQn === undefined) throw new Error("handlers not registered");

    const keys = handlerTranslationKeys("orderDesk", {
      writes: {
        "order:approve": {
          title: { en: "Approve order" },
          description: { en: "Approves it." },
          fields: { note: { en: "Note" } },
        },
      },
      queries: { "order:summary": { title: { en: "Order summary" } } },
    });

    expect(keys[handlerTitleKey(writeQn)]).toEqual({ en: "Approve order" });
    expect(keys[handlerTitleKey(queryQn)]).toEqual({ en: "Order summary" });
    expect(keys[handlerFieldLabelKey(writeQn, "note")]).toEqual({ en: "Note" });
    expect(keys[handlerDescriptionKey(writeQn)]).toEqual({ en: "Approves it." });
    expect(keys[handlerDescriptionKey(queryQn)]).toBeUndefined();
    expect(Object.keys(keys)).toHaveLength(4);
  });
});
