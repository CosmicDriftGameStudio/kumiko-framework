import { describe, expect, test } from "bun:test";
import type { EntityDefinition } from "@cosmicdrift/kumiko-types/fields";
import * as z from "zod";
import { buildEntityTable } from "../../../db/table-builder.ts";
import { textEntity, validateBoot } from "../../__tests__/boot-fixtures.ts";
import { plaintextLongText, plaintextText } from "../../__tests__/plaintext-fields.ts";
import { defineFeature } from "../../define-feature.ts";
import {
  createDerivedField,
  createEntity,
  createFileField,
  createReferenceField,
  createSelectField,
  createTextField,
} from "../../factories.ts";
import type { FeatureDefinition } from "../../types/index.ts";
import { validateChildSearchRelations } from "../child-search.ts";
import { validateEntityVerbs } from "../entity-verbs.ts";
import { validateGlobalTenancyEntities } from "../global-tenancy.ts";
import { validateStreamRetention } from "../stream-retention.ts";

const plaintext = { personal: false, reason: "test_fixture" } as const;
type AcceptedCase = [name: string, validate: () => void];
type RejectedCase = [name: string, validate: () => void, ...messages: RegExp[]];

function itAccepts(cases: AcceptedCase[]) {
  test.each(cases)("accepts %s", (_name, validate) => {
    expect(validate).not.toThrow();
  });
}

function itRejects(cases: RejectedCase[]) {
  test.each(cases)("rejects %s", (_name, validate, ...messages) => {
    for (const message of messages) expect(validate).toThrow(message);
  });
}

describe("columns and indexes", () => {
  const booting = (feature: FeatureDefinition) => () => validateBoot([feature]);
  const extending = (column: string) =>
    defineFeature("a", (r) => {
      r.entity(textEntity("item", ["name"], "Items"));
      r.extendsRegistrar("custom", { extendSchema: () => ({ [column]: plaintextText }) });
    });
  const deriving = (key: string) =>
    defineFeature("a", (r) => {
      const derived = createDerivedField({ valueType: "text", derive: () => "x" });
      const fields = { status: plaintextText };
      r.entity(
        createEntity({ name: "item", table: "Items", fields, derivedFields: { [key]: derived } }),
      );
    });
  const indexingLongText = defineFeature("a", (r) => {
    const fields = { body: plaintextLongText, title: plaintextText };
    r.entity(createEntity({ name: "doc", fields, indexes: [{ columns: ["title", "body"] }] }));
  });

  itAccepts([
    ["a derived key of its own", booting(deriving("statusLabel"))],
    ["an extendSchema column of its own", booting(extending("extra"))],
  ]);

  itRejects([
    [
      "an extendSchema column named like a field",
      booting(extending("name")),
      /extendSchema column "name" conflicts.*entity "item"/i,
    ],
    [
      "a derived key named like a stored field",
      booting(deriving("status")),
      /entity "item".*derivedFields key "status".*conflicts/i,
    ],
    [
      "an index over longText: a BTREE over 1 MB texts would dereference TOAST pages",
      booting(indexingLongText),
      /body.*longText.*cannot be indexed/i,
    ],
  ]);
});

describe("verbs", () => {
  const validating = (options: Pick<EntityDefinition, "verbs" | "transitions">) => () => {
    const status = createSelectField({ options: ["open", "closed", "archived"], default: "open" });
    const fields = { title: plaintextText, status };
    const feature = defineFeature("t", (r) => {
      r.entity(createEntity({ name: "thing", fields, ...options }));
    });
    validateEntityVerbs(feature);
  };
  const archive = { field: "status", from: ["open", "closed"], to: "archived" };
  const archiving = (override: Partial<typeof archive> = {}) => ({
    verbs: { archived: { transition: { ...archive, ...override } } },
  });

  itAccepts([
    ["a verb with a valid transition", validating(archiving())],
    ["a verb without a transition", validating({ verbs: { flagged: {} } })],
  ]);

  itRejects([
    ["a lifecycle verb name", validating({ verbs: { updated: {} } }), /updated/, /lifecycle verb/],
    ["a name with a dot", validating({ verbs: { "a.b": {} } }), /a\.b/],
    [
      "a transition on a text field",
      validating(archiving({ field: "title" })),
      /must be a select field/,
    ],
    ["a transition target that is no option", validating(archiving({ to: "nope" })), /"nope"/],
    ["an empty from list", validating(archiving({ from: [] })), /empty "from"/],
    [
      "a pair the entity transitions do not allow",
      validating({
        transitions: { status: { open: ["closed"] } },
        ...archiving({ from: ["open"] }),
      }),
      /does not allow/,
    ],
  ]);
});

// Without a system stream a global entity would silently fork one stream per creating tenant,
// while db.global(table) still reads and writes it across tenants.
describe("global tenancy", () => {
  const validating =
    (spec: Partial<EntityDefinition>, systemScope = false) =>
    () => {
      const feature = defineFeature("catalog", (r) => {
        if (systemScope) r.systemScope();
        r.entity(createEntity({ name: "entry", fields: { name: plaintextText }, ...spec }));
      });
      validateGlobalTenancyEntities([feature]);
    };
  const globalStream = { tenancy: "global", systemStream: true } as const;

  itAccepts([
    ["a system stream in an r.systemScope() feature", validating(globalStream, true)],
    ["a tenant entity without a system stream", validating({})],
  ]);

  itRejects([
    ["a global entity without systemStream", validating({ tenancy: "global" }), /systemStream/],
    ["a system stream on a tenant entity", validating({ systemStream: true }), /tenancy: "global"/],
    ["a global entity without r.systemScope()", validating(globalStream), /systemScope/],
  ]);
});

describe("streamRetention", () => {
  const previews = (overrides: Partial<EntityDefinition> = {}) =>
    defineFeature("previews", (r) => {
      r.entity(
        createEntity({
          table: "read_sr_guard_previews",
          fields: { title: plaintextText },
          streamRetention: { keepFor: "30d" },
          ...overrides,
          name: "preview",
        }),
      );
    });
  const validating =
    (feature: FeatureDefinition, ...others: FeatureDefinition[]) =>
    () =>
      validateStreamRetention(feature, [feature, ...others]);

  const foreignReader = defineFeature("readers", (r) => {
    const counts = textEntity("preview-count", ["title"], "read_sr_guard_counts");
    r.entity(counts);
    const touched = r.defineEvent("preview-touched", z.object({}), { piiFields: "none" });
    r.projection({
      name: "preview-count",
      source: "preview",
      table: buildEntityTable(counts),
      apply: { [touched.name]: async () => {} },
    });
  });

  itAccepts([["a plain entity", validating(previews())]]);

  itRejects([
    [
      "an unparsable keepFor",
      validating(previews({ streamRetention: { keepFor: "30 days" } })),
      /keepFor="30 days"/,
    ],
    [
      "streamRetention together with retention",
      validating(previews({ retention: { keepFor: "30d", strategy: "hardDelete" } })),
      /and retention/,
    ],
    ["a serial id", validating(previews({ idType: "serial" })), /idType "serial"/],
    ["a systemStream", validating(previews({ systemStream: true })), /systemStream/],
    [
      "a file field",
      validating(previews({ fields: { attachment: createFileField() } })),
      /field "attachment" holds files/,
    ],
    [
      "a foreign r.projection over the entity's events",
      validating(previews(), foreignReader),
      /r\.projection "preview-count"/,
    ],
  ]);
});

describe("searchable hasMany relations", () => {
  const validating =
    ({ target = "reply", foreignKey = "ticketId", searchable = true }) =>
    () => {
      const feature = defineFeature("helpdesk", (r) => {
        const ticket = r.entity(textEntity("ticket", ["subject"]));
        const ticketId = createReferenceField({ entity: "ticket", ...plaintext });
        const fields = { ticketId, body: createTextField({ searchable, ...plaintext }) };
        r.entity(createEntity({ name: "reply", fields }));
        const relation = { entity: ticket, name: "replies", type: "hasMany" } as const;
        r.relation({ ...relation, target, foreignKey, searchable: true });
      });
      validateChildSearchRelations(feature, new Map([[feature.name, feature]]));
    };

  itAccepts([["a searchable field and a real foreign key", validating({})]]);

  itRejects([
    ["an unknown target entity", validating({ target: "ghost" }), /unknown entity "ghost"/],
    ["an unknown foreign key", validating({ foreignKey: "missingId" }), /no field "missingId"/],
    [
      "a target without a searchable field",
      validating({ searchable: false }),
      /no searchable field/,
    ],
  ]);
});
