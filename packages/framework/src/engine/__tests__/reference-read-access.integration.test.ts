// A row leads to another one only for those who may read that one: the `_refs` a reference is
// answered with, and rows that are readable through the owner of their file.

import { beforeAll, describe, expect, test } from "bun:test";
import { seedRow, setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import type { ListAggregateResult } from "@cosmicdrift/kumiko-types/list-aggregate-types";
import type { OwnershipRule } from "@cosmicdrift/kumiko-types/ownership";
import * as z from "zod";
import { entityOverHttp } from "../../__tests__/framework-stage.ts";
import { plainText, requiredText } from "../../db/__tests__/db-stage.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import { createFilesFeature } from "../../files/feature.ts";
import { createInMemoryFileProvider, fileRefsTable } from "../../files/index.ts";
import { createTestUser, TestUsers } from "../../seeding/seed-users.ts";
import {
  createEntity,
  createFileField,
  createReferenceField,
  createTextField,
  defineFeature,
  from,
} from "../index.ts";
import type { SessionUser } from "../types/index.ts";
import { stubQuery } from "./boot-fixtures.ts";

const testFixture = { personal: false, reason: "test_fixture" } as const;
const { admin, otherTenant } = TestUsers;

const ownTeam: OwnershipRule = {
  kind: "where",
  where: ({ claims }, { tableName, paramStart }) => ({
    sqlText: `${tableName}.team_id = $${paramStart}`,
    params: [claims?.["team"] ?? null],
  }),
};
const propertyEntity = createEntity({
  name: "property",
  fields: {
    name: requiredText,
    teamId: requiredText,
    secretNote: createTextField({ ...testFixture, access: { read: { Admin: "all" } } }),
  },
  access: { read: { Admin: "all", Member: ownTeam }, write: { Admin: "all" } },
});
const propertyReference = { ...testFixture, entity: "property" };
const personEntity = createEntity({
  name: "person",
  fields: { displayName: requiredText, email: requiredText, status: requiredText },
  fieldsShownInRefs: ["displayName"],
});
const personReference = { ...testFixture, entity: "person" };
const leaseEntity = createEntity({
  name: "lease",
  fields: {
    propertyId: createReferenceField(propertyReference),
    extraIds: createReferenceField({ ...propertyReference, multiple: true }),
    ownerId: createTextField(testFixture),
    // Only the owner of a lease may read which property it is billed to.
    billedId: createReferenceField({
      ...propertyReference,
      labelField: "name",
      access: { read: { Admin: "all", Member: from("user:id", "ownerId") } },
    }),
    personId: createReferenceField(personReference),
    contactId: createReferenceField({ ...personReference, labelField: "email" }),
  },
});

const ownerFields = { title: plainText, scan: createFileField() };
const readableOwnerEntity = createEntity({
  name: "readable-owner",
  fields: ownerFields,
  access: { read: { Reader: "all", RuleOnly: "all" } },
});
const ruleLessOwnerEntity = createEntity({ name: "rule-less-owner", fields: ownerFields });
const documentEntity = createEntity({
  name: "document",
  fields: { title: plainText, file: createFileField() },
  readGate: { fileOwner: { field: "file" } },
});

const write = { access: { roles: ["Admin"] } };
const read = { access: { openToAll: { reason: "the entity rules decide who sees a row" } } };
const refsFeature = defineFeature("refs", (r) => {
  r.crud(propertyEntity, { write, read });
  r.crud(personEntity, { write, read });
  r.crud(leaseEntity, { write, read });
});
const ownersFeature = defineFeature("owners", (r) => {
  r.crud(documentEntity, { write, read });
  // Read models own files too, but only with an access.read of their own and a detail query.
  r.defineEvent("owner-seen", z.object({}), { piiFields: "none" });
  for (const [entity, name, roles] of [
    [readableOwnerEntity, "readable-owner", ["Reader", "DetailOnly"]],
    [ruleLessOwnerEntity, "rule-less-owner", ["Reader"]],
  ] as const) {
    r.projection({
      name,
      source: name,
      table: buildEntityTable(entity),
      entity,
      apply: { "owners:event:owner-seen": async () => {} },
    });
    r.queryHandler(
      stubQuery(`${name}:detail`, {
        schema: z.object({ id: z.uuid() }),
        access: { roles },
        result: null,
      }),
    );
  }
});

const stack = setupTestStackForSuite(() => ({
  features: [createFilesFeature(), refsFeature, ownersFeature],
  files: { storageProvider: createInMemoryFileProvider() },
}));

type Values = Readonly<Record<string, unknown>>;

describe("the targets of a reference", () => {
  const leases = entityOverHttp(stack, "refs", "lease");
  const memberOf = (team: string) =>
    createTestUser({ id: 61, roles: ["Member"], claims: { team } });
  const visitor = createTestUser({ id: 63, roles: ["Visitor"] });
  const leaseIds = new Map<string, string>();

  beforeAll(async () => {
    const properties = entityOverHttp(stack, "refs", "property");
    const values = (name: string, teamId: string) => ({ name, teamId, secretNote: `of ${name}` });
    const { id: alpha } = await properties.create(values("Alpha", "team-a"));
    const { id: beta } = await properties.create(values("Beta", "team-b"));
    const toAlpha = await leases.create({ propertyId: alpha, extraIds: [alpha, beta] });
    const toBeta = await leases.create({ propertyId: beta, extraIds: [beta, alpha] });
    leaseIds.set("Alpha", toAlpha.id).set("Beta", toBeta.id);
  });

  type Refs = { readonly propertyId?: Values; readonly extraIds: readonly Values[] };
  function shown(lease: { readonly _refs?: Refs } | null | undefined) {
    const { propertyId, extraIds } = lease?._refs ?? {};
    const targets = [propertyId ?? {}, ...(extraIds ?? [])];
    return {
      property: propertyId?.["name"],
      extras: extraIds?.map((target) => target["name"]),
      secrets: targets.flatMap((target) => ("secretNote" in target ? [target["secretNote"]] : [])),
    };
  }

  const allSecrets = ["of Alpha", "of Alpha", "of Beta"];
  test.each<[string, SessionUser, string, string | undefined, string[], string[]]>([
    ["all to an admin", admin, "Alpha", "Alpha", ["Alpha", "Beta"], allSecrets],
    [
      "that of the own team without the secret",
      memberOf("team-a"),
      "Alpha",
      "Alpha",
      ["Alpha"],
      [],
    ],
    ["not that of another team", memberOf("team-a"), "Beta", undefined, ["Alpha"], []],
    ["that of team B to team B", memberOf("team-b"), "Beta", "Beta", ["Beta"], []],
    ["not that of team A to team B", memberOf("team-b"), "Alpha", undefined, ["Beta"], []],
    ["none to a role without a read rule", visitor, "Alpha", undefined, [], []],
  ])("list and detail show %s", async (_what, viewer, lease, property, extras, secrets) => {
    const expected = { property, extras, secrets };
    const id = leaseIds.get(lease) ?? "";
    const { rows } = await leases.list(viewer);
    expect(shown(rows.find((row) => row["id"] === id))).toEqual(expected);
    expect(shown(await leases.detail(id, viewer))).toEqual(expected);
  });
});

describe("a reference field the viewer may not read", () => {
  const leases = entityOverHttp(stack, "refs", "lease");
  const member = createTestUser({ id: 64, roles: ["Member"], claims: { team: "team-c" } });
  let own = "";
  let foreign = "";
  let billed = "";

  beforeAll(async () => {
    const properties = entityOverHttp(stack, "refs", "property");
    billed = (await properties.create({ name: "Gamma", teamId: "team-c" })).id;
    own = (await leases.create({ ownerId: member.id, billedId: billed })).id;
    foreign = (await leases.create({ ownerId: admin.id, billedId: billed })).id;
  });

  test("is neither loaded nor named, row by row", async () => {
    const { rows } = await leases.list(member);
    const refsOf = (id: string) => rows.find((row) => row["id"] === id)?.["_refs"];
    expect(refsOf(own)).toHaveProperty("billedId.name", "Gamma");
    expect(refsOf(foreign)).not.toHaveProperty("billedId");
    expect(await leases.detail(foreign, member)).not.toHaveProperty("_refs.billedId");
  });

  test("still labels the groups the viewer may count", async () => {
    const { groups } = await stack.http.queryOk<ListAggregateResult>(
      "refs:query:lease:list",
      { aggregate: { groupBy: "billedId", measures: [] } },
      member,
    );
    expect(groups).toContainEqual({ key: billed, count: 1, measures: [], label: "Gamma" });
  });
});

describe("an entity that names the fields its references show", () => {
  const leases = entityOverHttp(stack, "refs", "lease");

  test("shows id, those fields and the labelField of the reference", async () => {
    const people = entityOverHttp(stack, "refs", "person");
    const person = { displayName: "Paul", email: "paul@example.test", status: "active" };
    const { id } = await people.create(person);
    const lease = await leases.create({ personId: id, contactId: id });
    const refs = (await leases.detail(lease.id))?.["_refs"];
    expect(refs).toMatchObject({
      personId: { id, displayName: "Paul" },
      contactId: { id, displayName: "Paul", email: "paul@example.test" },
    });
    expect(Object.keys(Reflect.get(Object(refs), "personId"))).toEqual(["id", "displayName"]);
    expect(refs).not.toHaveProperty("contactId.status");
  });
});

describe("a document is readable through the read model that owns its file", () => {
  const documents = entityOverHttp(stack, "owners", "document");
  const idOf = (kind: string, number: number) =>
    `${kind}0000000-0000-4000-8000-00000000000${number}`;

  beforeAll(async () => {
    const { tenantId } = admin;
    const plant = (table: Parameters<typeof seedRow>[1], values: Values) =>
      seedRow(
        stack.db,
        table,
        { tenantId, ...values },
        { projectionOnly: "fixture plants a projection row without its event" },
      );
    for (const [entity, entityType, number] of [
      [readableOwnerEntity, "readable-owner", 1],
      [ruleLessOwnerEntity, "rule-less-owner", 2],
    ] as const) {
      const entityId = idOf("a", number);
      const file = idOf("f", number);
      await plant(buildEntityTable(entity), { id: entityId, title: "Mail" });
      await plant(fileRefsTable, {
        id: file,
        storageKey: `k-${file}`,
        fileName: "scan.pdf",
        mimeType: "application/pdf",
        size: 1n,
        entityType,
        entityId,
        fieldName: "scan",
      });
      await plant(buildEntityTable(documentEntity), {
        id: idOf("d", number),
        title: `of ${entityType}`,
        file,
      });
    }
  });

  const { tenantId: otherTenantId } = otherTenant;
  test.each<[string, SessionUser, string[]]>([
    [
      "a reader of the read model, but not without a read rule on it",
      createTestUser({ roles: ["Reader"] }),
      ["of readable-owner"],
    ],
    ["nobody without access to it", createTestUser({ roles: ["Stranger"] }), []],
    ["nobody with its detail query alone", createTestUser({ roles: ["DetailOnly"] }), []],
    ["nobody with its read rule alone", createTestUser({ roles: ["RuleOnly"] }), []],
    [
      "no reader of another tenant",
      createTestUser({ roles: ["Reader"], tenantId: otherTenantId }),
      [],
    ],
  ])("for %s", async (_who, viewer, titles) => {
    const { rows } = await documents.list(viewer);
    expect(rows.map((row) => row["title"])).toEqual(titles);
    const details = [
      await documents.detail(idOf("d", 1), viewer),
      await documents.detail(idOf("d", 2), viewer),
    ];
    expect(details.flatMap((detail) => (detail ? [detail["title"]] : []))).toEqual(titles);
  });
});
