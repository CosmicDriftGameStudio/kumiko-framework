// r.contentCollection() — sugar over r.nav() that also records which
// template-resource kind the node lists, so the client can derive the tree
// provider instead of the app repeating navId + kind.

import { describe, expect, test } from "bun:test";
import type { FeatureRegistrar } from "@cosmicdrift/kumiko-types/feature-registrar";
import { buildAppSchema } from "../build-app-schema.ts";
import { defineFeature } from "../define-feature.ts";
import { createRegistry } from "../registry.ts";
import { validateBoot } from "./boot-fixtures.ts";

type CollectionOptions = Parameters<FeatureRegistrar<"mail">["contentCollection"]>[0];

const collection = (rest: Partial<CollectionOptions> = {}): CollectionOptions => ({
  id: "templates",
  kind: "mail",
  nav: { label: "a" },
  ...rest,
});
const prompts = (rest: Partial<CollectionOptions> = {}) =>
  collection({ id: "prompts", kind: "ai-prompt", nav: { label: "mail:nav.prompts" }, ...rest });
const mailWith = (options: CollectionOptions) =>
  defineFeature("mail", (r) => {
    r.contentCollection(options);
  });
const mailTemplatesUnderMailRoot = () =>
  defineFeature("templates", (r) => {
    r.contentCollection({
      id: "mail-templates",
      kind: "mail",
      nav: { label: "templates:nav.mail", parent: "mail:nav:root" },
    });
  });
const projected = (feature: ReturnType<typeof defineFeature>) =>
  buildAppSchema(createRegistry([feature])).features.find((f) => f.featureName === feature.name);

describe("r.contentCollection() — registration", () => {
  test("registers a nav entry with provider:true and returns its qualified name", () => {
    let qn = "";
    const feature = defineFeature("mail", (r) => {
      qn = r.contentCollection(collection({ nav: { label: "mail:nav.templates", icon: "file" } }));
    });

    expect(qn).toBe("mail:nav:templates");
    // Children come from a runtime provider: without provider:true the node is an empty leaf.
    expect(feature.navs["templates"]?.provider).toBe(true);
    expect(feature.navs["templates"]?.label).toBe("mail:nav.templates");
    expect(feature.navs["templates"]?.icon).toBe("file");
    expect(feature.contentCollections?.["templates"]?.kind).toBe("mail");
  });

  test("passes nav placement through: parent, order, access, workspaces", () => {
    const feature = defineFeature("mail", (r) => {
      r.nav({ id: "root", label: "mail:nav.root" });
      r.contentCollection(
        collection({
          nav: {
            label: "mail:nav.templates",
            parent: "mail:nav:root",
            order: 20,
            access: { roles: ["TenantAdmin"] },
            workspaces: ["mail:workspace:ops"],
          },
        }),
      );
    });

    const nav = feature.navs["templates"];
    expect(nav?.parent).toBe("mail:nav:root");
    expect(nav?.order).toBe(20);
    expect(nav?.access).toEqual({ roles: ["TenantAdmin"] });
    expect(nav?.workspaces).toEqual(["mail:workspace:ops"]);
  });

  // Without these the "+" affordance, the only authoring entry point, would be gone.
  test("passes createAction and hover actions through to the nav entry", () => {
    const target = { featureId: "template-resolver", action: "create", args: { folder: "" } };
    const feature = mailWith(
      collection({
        nav: {
          label: "mail:nav.templates",
          createAction: { label: "mail:action.new", icon: "plus", target },
          actions: [{ label: "mail:action.list", icon: "list", target }],
        },
      }),
    );

    expect(feature.navs["templates"]?.createAction?.label).toBe("mail:action.new");
    expect(feature.navs["templates"]?.actions).toHaveLength(1);
  });

  test("the nav node inherits the collection's access — no node the handler would refuse", () => {
    const feature = mailWith(prompts({ access: { roles: ["PromptEngineer"] } }));
    expect(feature.navs["prompts"]?.access).toEqual({ roles: ["PromptEngineer"] });
  });

  test("an explicit nav.access still wins over the collection's", () => {
    const feature = mailWith(
      prompts({
        access: { roles: ["PromptEngineer"] },
        nav: { label: "mail:nav.prompts", access: { roles: ["TenantAdmin"] } },
      }),
    );

    expect(feature.navs["prompts"]?.access).toEqual({ roles: ["TenantAdmin"] });
  });

  test("records ownership so the handlers can scope reads", () => {
    const feature = mailWith(collection({ id: "signatures", ownership: "user" }));
    expect(feature.contentCollections?.["signatures"]?.ownership).toBe("user");
  });

  test("records contentFormat so the client can resolve the right editor", () => {
    const feature = mailWith(prompts({ contentFormat: "plain" }));
    expect(feature.contentCollections?.["prompts"]?.contentFormat).toBe("plain");
  });

  test("records variableSchema so the client can offer the right chips", () => {
    const variableSchema = { customerName: "Max Mustermann", orderId: "A-1042" };
    const feature = mailWith(prompts({ contentFormat: "plain", variableSchema }));

    expect(feature.contentCollections?.["prompts"]?.variableSchema).toEqual({
      customerName: "Max Mustermann",
      orderId: "A-1042",
    });
  });

  test.each<["contentFormat" | "variableSchema"]>([["contentFormat"], ["variableSchema"]])(
    "%s is optional — undefined when the app didn't declare one",
    (key) => {
      expect(mailWith(collection()).contentCollections?.["templates"]?.[key]).toBeUndefined();
    },
  );

  test.each<[string, (r: FeatureRegistrar<"mail">) => void, RegExp]>([
    [
      "a second collection with the same id",
      (r) => {
        r.contentCollection(collection());
        r.contentCollection(collection({ kind: "ai-prompt", nav: { label: "b" } }));
      },
      /already registered/,
    ],
    [
      "an id already taken by a plain r.nav()",
      (r) => {
        r.nav({ id: "templates", label: "mail:nav.templates" });
        r.contentCollection(collection({ nav: { label: "b" } }));
      },
      /already registered/,
    ],
    [
      "a non-kebab id",
      (r) => {
        r.contentCollection(collection({ id: "MailTemplates" }));
      },
      /kebab-case/,
    ],
  ])("rejects %s", (_case, setup, message) => {
    expect(() => defineFeature("mail", setup)).toThrow(message);
  });
});

describe("r.contentCollection() — boot validation", () => {
  test("a collection mounted under another feature's nav passes", () => {
    const mail = defineFeature("mail", (r) => {
      r.nav({ id: "root", label: "mail:nav.root" });
    });
    expect(() => validateBoot([mail, mailTemplatesUnderMailRoot()])).not.toThrow();
  });

  test("a dangling parent fails boot instead of silently vanishing from the sidebar", () => {
    expect(() => validateBoot([mailTemplatesUnderMailRoot()])).toThrow(/mail:nav:root/);
  });
});

describe("buildAppSchema — content collections", () => {
  test("projects collections with the nav QN qualified", () => {
    const mail = projected(
      defineFeature("mail", (r) => {
        r.nav({ id: "root", label: "mail:nav.root" });
        r.contentCollection(
          collection({
            contentFormat: "document",
            nav: { label: "mail:nav.templates", parent: "mail:nav:root" },
          }),
        );
      }),
    );

    expect(mail?.contentCollections).toEqual([
      {
        id: "templates",
        kind: "mail",
        contentFormat: "document",
        nav: { label: "mail:nav.templates", parent: "mail:nav:root" },
        navQn: "mail:nav:templates",
      },
    ]);
    // The nav entry travels the normal route; the collection list only adds what it cannot express.
    expect(mail?.navs?.map((n) => n.id)).toContain("templates");
  });

  test("projects variableSchema through to the client schema", () => {
    const variableSchema = { customerName: "Max Mustermann" };
    const mail = projected(mailWith(prompts({ contentFormat: "plain", variableSchema })));
    expect(mail?.contentCollections?.[0]?.variableSchema).toEqual({
      customerName: "Max Mustermann",
    });
    // Boot's JSON-safety check throws on undefined leaves: the new field must survive it too.
    const mail2 = defineFeature("mail2", (r) => {
      r.contentCollection({
        id: "prompts",
        kind: "ai-prompt",
        variableSchema,
        nav: { label: "mail2:nav.prompts" },
      });
    });
    expect(() => validateBoot([mail2])).not.toThrow();
  });

  test("omits the slot for features without collections", () => {
    const shop = projected(
      defineFeature("shop", (r) => {
        r.nav({ id: "catalog", label: "shop:nav.catalog" });
      }),
    );
    expect(shop?.contentCollections).toBeUndefined();
  });
});
