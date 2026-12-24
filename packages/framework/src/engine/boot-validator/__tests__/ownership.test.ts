import { describe, expect, test } from "bun:test";
import type { EntityDefinition, FieldDefinition } from "@cosmicdrift/kumiko-types/fields";
import { buildEntityTable } from "../../../db/table-builder.ts";
import { stubWrite, validateBoot } from "../../__tests__/boot-fixtures.ts";
import { plaintextText } from "../../__tests__/plaintext-fields.ts";
import { defineFeature } from "../../define-feature.ts";
import {
  createEmbeddedField,
  createEntity,
  createReferenceField,
  createTextField,
} from "../../factories.ts";
import { from, fromParent, tableNameOf } from "../../ownership.ts";
import type { FeatureDefinition } from "../../types/index.ts";
import type { OwnershipMap, WhereRule } from "../../types/ownership.ts";
import { validateOwnershipRules } from "../ownership.ts";
import { validateParentOwnershipRules } from "../parent-ownership.ts";

type EntitySpec = Omit<EntityDefinition, "fields"> & { fields: Record<string, FieldDefinition> };
type AccessMaps = { readonly read?: OwnershipMap; readonly write?: OwnershipMap };

const plaintext = { personal: false, reason: "test_fixture" } as const;
const textWith = (access: Parameters<typeof createTextField>[0]["access"]) =>
  createTextField({ access, ...plaintext });

// Reads run a where rule as SQL. Writes and field-level reads are evaluated in memory against
// the row, so a where rule there would boot and then only ever deny.
describe("where rules", () => {
  const ownerWhere: WhereRule = {
    kind: "where",
    where: (user, ctx) => ({
      sqlText: `${ctx.tableName}.owner_id = $${ctx.paramStart}`,
      params: [user.id],
    }),
  };
  const byOwner: OwnershipMap = { Member: ownerWhere };

  // No claims and no roles: the role and claim checks stay out of these cases.
  const validating = (spec: Partial<EntitySpec>) => () => {
    const fields = { ownerId: plaintextText, ...spec.fields };
    const memo = createEntity({ name: "memo", table: "fw2626_guard_memos", ...spec, fields });
    const feature = defineFeature("memos", (r) => {
      r.entity(memo);
    });
    validateOwnershipRules(feature, new Map(), new Set());
  };
  const onTitle = (access: AccessMaps) => validating({ fields: { title: textWith(access) } });

  test("boot on entity-level access.read", () => {
    expect(validating({ access: { read: byOwner } })).not.toThrow();
  });

  test.each<[string, () => void, (string | RegExp)[]]>([
    [
      "entity access.write, naming the role, the feature and the from() alternative",
      validating({ access: { write: byOwner } }),
      [/access\.write/, /where/, '"Member"', '"memos"', "from("],
    ],
    [
      "entity access.write next to an all role",
      validating({ access: { write: { Admin: "all", ...byOwner } } }),
      [/access\.write/],
    ],
    ["field access.write", onTitle({ write: byOwner }), [/memo\.title\.access\.write/]],
    ["field access.read", onTitle({ read: byOwner }), [/memo\.title\.access\.read/, /from\(/]],
    [
      "access.read of an embedded sub-field",
      validating({
        fields: { detail: createEmbeddedField({ note: textWith({ read: byOwner }) }, plaintext) },
      }),
      [/memo\.detail\.note\.access\.read/],
    ],
  ])("are rejected on %s", (_name, validate, messages) => {
    for (const message of messages) expect(validate).toThrow(message);
  });

  test("are probed with the built table's name, not the entity name", () => {
    const seen: string[] = [];
    const recordingWhere: WhereRule = {
      kind: "where",
      where: (user, ctx) => {
        seen.push(ctx.tableName);
        return ownerWhere.where(user, ctx);
      },
    };
    const entity = createEntity({
      name: "user-mfa",
      fields: { ownerId: plaintextText },
      access: { read: { Member: recordingWhere } },
    });
    const feature = defineFeature("memos", (r) => {
      r.entity(entity);
    });
    validateOwnershipRules(feature, new Map(), new Set());
    expect(seen).toEqual([tableNameOf(buildEntityTable(entity))]);
    expect(seen[0]).not.toBe("user-mfa");
  });
});

test("a read model's access.read may only name known roles", () => {
  const validating = (read: OwnershipMap) => () => {
    const entity = createEntity({
      name: "owner-view",
      table: "fw_readmodel_owners",
      fields: { title: plaintextText },
      access: { read },
    });
    const table = buildEntityTable(entity);
    const feature = defineFeature("readmodels", (r) => {
      r.projection({ name: "owner-view", source: "owner-view", table, entity, apply: {} });
    });
    validateOwnershipRules(feature, new Map(), new Set(["Member"]));
  };
  expect(validating({ Typo: "all" })).toThrow(/Typo/);
  expect(validating({ Member: "all" })).not.toThrow();
});

describe("claims, columns and roles", () => {
  const teams = defineFeature("teams", (r) => {
    r.claimKey({ name: "teamId", type: "string" });
  });
  const accounts = (...roles: string[]) =>
    defineFeature("accounts", (r) => {
      r.writeHandler(stubWrite("accounts:create", { access: { roles }, data: null }));
    });
  const orders = (spec: Partial<EntitySpec>) =>
    defineFeature("orders", (r) => {
      const fields = { teamId: createTextField({ required: true, ...plaintext }) };
      r.entity(createEntity({ name: "order", table: "orders", fields, ...spec }));
    });
  const readBy = (read: OwnershipMap) => orders({ access: { read } });
  const withSecret = (access: Parameters<typeof textWith>[0]) =>
    orders({ fields: { teamId: plaintextText, secret: textWith(access) } });

  const ownTeam = from("claim:teams:teamId");
  const adminOrOwnTeam: OwnershipMap = { Admin: "all", TeamMember: ownTeam };

  const subqueryOn = (columnOf: (tableName: string) => string) =>
    orders({
      fields: { entityId: createTextField({ required: true, ...plaintext }) },
      access: {
        read: {
          Auditor: {
            kind: "where",
            where: (_user, ctx) => ({
              sqlText:
                "EXISTS (SELECT 1 FROM teams t " +
                `WHERE t.entity_id = ${columnOf(ctx.tableName)} AND t.team_id = $${ctx.paramStart})`,
              params: ["team-a"],
            }),
          },
        },
      },
    });
  const rawWhere: WhereRule = { kind: "where", where: () => ({ queryChunks: [] }) as never };

  test.each<[string, FeatureDefinition[]]>([
    ["an entity rule on a declared claim", [teams, readBy(adminOrOwnTeam)]],
    [
      "a field rule on a declared claim and an existing column",
      [teams, withSecret({ read: adminOrOwnTeam, write: adminOrOwnTeam })],
    ],
    ["a user ref on an existing column", [readBy({ Driver: from("user:id", "teamId") })]],
    ["all and where rules, which have no ref", [readBy({ Admin: "all", Auditor: rawWhere })]],
    ["a qualified column inside a subquery", [subqueryOn((table) => `${table}.entity_id`)]],
    [
      "the framework column tenantId as target",
      [
        teams,
        orders({
          fields: {},
          access: { read: { TeamMember: from("claim:teams:teamId", "tenantId") } },
        }),
      ],
    ],
    [
      "roles that handler access rules reference too",
      [accounts("Admin", "TeamMember"), readBy({ Admin: "all", TeamMember: "all" })],
    ],
    [
      "any role while no handler declares a non-builtin role to compare with",
      [readBy({ AnyRole: "all" })],
    ],
  ])("accepts %s", (_name, features) => {
    expect(() => validateBoot(features)).not.toThrow();
  });

  test.each<[string, FeatureDefinition[], RegExp]>([
    [
      "a claim no feature declared",
      [readBy({ TeamMember: ownTeam })],
      /entity "order"\.access\.read.*references unknown claim "teams:teamId"/,
    ],
    [
      "a column the entity does not have",
      [teams, readBy({ TeamMember: from("claim:teams:teamId", "nonExistentColumn") })],
      /references column "nonExistentColumn" which does not exist/,
    ],
    [
      "an unknown claim on a field rule",
      [withSecret({ read: { TeamMember: from("claim:nowhere:teamId") } })],
      /order\.secret\.access\.read.*references unknown claim "nowhere:teamId"/,
    ],
    ["an unqualified column inside a subquery", [subqueryOn(() => "entity_id")], /unqualified/i],
    [
      "a role typo in an OwnershipMap",
      [accounts("Admin"), readBy({ Admi: "all" })],
      /unknown role "Admi".*Known roles: Admin, all, system/,
    ],
    [
      "a role typo in the legacy string[] form",
      [accounts("Admin"), withSecret({ read: ["Admni"] })],
      /order\.secret\.access\.read.*unknown role "Admni"/,
    ],
  ])("rejects %s", (_name, features, message) => {
    expect(() => validateBoot(features)).toThrow(message);
  });
});

describe("fromParent rules", () => {
  type Entities = Record<string, EntityDefinition>;

  const referenceTo = (entity: string) => createReferenceField({ entity, ...plaintext });
  const site = createEntity({ name: "site", fields: { name: plaintextText } });
  const childOf = (
    refField: string,
    parent: string,
    field: FieldDefinition = referenceTo(parent),
  ) => {
    const access = { Admin: "all" as const, Manager: fromParent(refField, parent) };
    const fields = { [refField]: field };
    return createEntity({ name: "child", fields, access: { read: access, write: access } });
  };
  const room = childOf("siteId", "site");

  const facilities = (entities: Entities) =>
    defineFeature("facilities", (r) => {
      for (const [name, entity] of Object.entries(entities)) r.entity({ ...entity, name });
    });
  const validating = (entities: Entities) => () => {
    const feature = facilities(entities);
    validateParentOwnershipRules(feature, new Map([[feature.name, feature]]));
  };

  test("accept the chain site -> room -> fixture", () => {
    expect(validating({ site, room, fixture: childOf("roomId", "room") })).not.toThrow();
  });

  test("are rejected in field-level access", () => {
    const secret = textWith({ read: { Manager: fromParent("siteId", "site") } });
    const fields = { siteId: referenceTo("site"), secret };
    const feature = facilities({ site, room: createEntity({ name: "room", fields }) });
    expect(() => validateOwnershipRules(feature, undefined, undefined)).toThrow(
      /fromParent.*only valid in an entity-level access map/,
    );
  });

  test.each<[string, Entities, RegExp]>([
    [
      "a field that is not a reference to the named entity",
      { site, room: childOf("siteId", "site", plaintextText) },
      /not a single reference field pointing at "site"/,
    ],
    ["an unknown parent entity", { room }, /no entity "site" is registered/],
    [
      "a global parent entity",
      { site: { ...site, tenancy: "global" }, room },
      /has tenancy "global"/,
    ],
    [
      "a cycle between two entities",
      { alpha: childOf("betaId", "beta"), beta: childOf("alphaId", "alpha") },
      /alpha -> beta -> alpha/,
    ],
    ["a self reference", { node: childOf("parentId", "node") }, /node -> node/],
  ])("are rejected for %s", (_name, entities, message) => {
    expect(validating(entities)).toThrow(message);
  });
});
