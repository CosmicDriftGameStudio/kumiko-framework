// The blind index makes an encrypted field findable by its exact value. It lives in the row only,
// never in the event, and has to vanish with the subject's key: it would still link the person.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  resetBlindIndexKeyForTests,
  resetPiiSubjectKmsForTests,
  seedRow,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { WhereObject } from "@cosmicdrift/kumiko-types/where-clause-types";
import {
  computeBlindIndex,
  configureBlindIndexKey,
  configurePiiSubjectKms,
  decodeBlindIndexKey,
  InMemoryKmsAdapter,
  isPiiCiphertext,
  subjectIdToKey,
} from "../../crypto/index.ts";
import { createEntity, createTextField, defineFeature } from "../../engine/index.ts";
import { createRegistry } from "../../engine/registry.ts";
import { rebuildProjection } from "../../pipeline/index.ts";
import { projectionStateTable } from "../../pipeline/projection-state.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { nullBlindIndexesForSubject, subjectRowExistsInTenant } from "../blind-index-cleanup.ts";
import { asRawClient } from "../query.ts";
import { buildEntityTable } from "../table-builder.ts";
import { dbStage, entityStore, plainText, tenantDbOf, written } from "./db-stage.ts";

const INDEX_KEY = Buffer.alloc(32, 7).toString("base64");
const indexOf = (value: string) => computeBlindIndex(decodeBlindIndexKey(INDEX_KEY), value);
const { admin, otherTenant } = TestUsers;

const email = createTextField({ required: true, personal: "self", find: "exact" });
const phone = createTextField({ personal: "self", find: "exact" });
const person = createEntity({
  name: "person",
  table: "read_persons",
  fields: { email, firstName: plainText },
});
// Never created: a feature whose migration has not run.
const ghost = createEntity({ name: "ghost", table: "read_ghosts", fields: { email } });
// The table is from before the field `phone`, the feature already has it.
const oldDrift = createEntity({ name: "drift", table: "read_drift", fields: { email } });
const drift = createEntity({ name: "drift", table: "read_drift", fields: { email, phone } });
// A uuid subject can never match a serial id, and comparing the two throws in Postgres.
const serial = createEntity({ name: "serialrow", idType: "serial", fields: { email } });

const stage = dbStage({ entities: [person, serial, oldDrift], tables: [projectionStateTable] });
const people = entityStore(stage, person);
const registry = createRegistry([
  defineFeature("people", (r) => {
    for (const entity of [person, ghost, drift, serial]) r.entity(entity);
  }),
]);
const rebuildPeople = () =>
  rebuildProjection("people:projection:person-entity", { db: stage.db, registry });

let kms: InMemoryKmsAdapter;
function switchKeysOn() {
  configurePiiSubjectKms(kms);
  configureBlindIndexKey(INDEX_KEY);
}
function switchKeysOff() {
  resetPiiSubjectKmsForTests();
  resetBlindIndexKeyForTests();
}
beforeEach(() => {
  kms = new InMemoryKmsAdapter();
  switchKeysOn();
});
afterEach(switchKeysOff);

/** The row as stored: only raw SQL shows the index column. */
async function storedRow(id: unknown, tableName = "read_persons") {
  const [row] = await asRawClient(stage.db).unsafe<Record<string, unknown>>(
    `SELECT * FROM ${tableName} WHERE id = $1`,
    [id],
  );
  if (!row) throw new Error(`no row ${id} in ${tableName}`);
  return row;
}

const found = async (where: WhereObject, user = admin) => {
  const db = tenantDbOf(stage.db, user);
  const rows = await db.selectMany<Record<string, unknown>>(people.table, where);
  return rows.map(({ firstName }) => firstName).sort();
};

describe("writes", () => {
  test("a create stores ciphertext and index, answers in plaintext and logs no index", async () => {
    const { id, data } = await written(people.create({ email: "marc@example.com" }));

    const row = await storedRow(id);
    expect(isPiiCiphertext(row["email"])).toBe(true);
    expect(row["email_bidx"]).toBe(indexOf("marc@example.com"));
    expect(data).toMatchObject({ email: "marc@example.com" });
    expect(data).not.toHaveProperty("emailBidx");
    const [event] = await people.events();
    expect(event?.payload).toMatchObject({ email: row["email"] });
    expect(JSON.stringify(event?.payload)).not.toContain("bidx");
  });

  test("an update recomputes the index", async () => {
    const id = await people.add({ email: "old@example.com", firstName: "Marc" });
    await written(people.update({ id, version: 1, changes: { email: "new@example.com" } }));

    expect(await storedRow(id)).toMatchObject({ email_bidx: indexOf("new@example.com") });
    expect(await found({ email: "new@example.com" })).toEqual(["Marc"]);
    expect(await found({ email: "old@example.com" })).toStrictEqual([]);
  });
});

describe("lookups", () => {
  const LEGACY = "legacy@example.com";
  const ANNA = "anna@example.com";
  const BEN = "ben@example.com";

  // "legacy" is from before the keys: plaintext and no index.
  beforeEach(async () => {
    switchKeysOff();
    const legacy = await people.add({ email: LEGACY, firstName: "legacy" });
    expect(await storedRow(legacy)).toMatchObject({ email: LEGACY, email_bidx: null });
    switchKeysOn();
    await people.add({ email: ANNA, firstName: "anna" });
    await people.add({ email: BEN, firstName: "ben" });
    await people.add({ email: ANNA, firstName: "foreign" }, otherTenant);
  });

  test.each<[string, WhereObject["string"], string[]]>([
    ["one encrypted value", ANNA, ["anna"]],
    ["one plaintext value", LEGACY, ["legacy"]],
    ["a value nobody has", "nobody@example.com", []],
    ["in", { in: [ANNA, BEN] }, ["anna", "ben"]],
    ["a list", [ANNA, BEN], ["anna", "ben"]],
    ["a list of encrypted and plaintext values", [LEGACY, BEN], ["ben", "legacy"]],
    ["ne of an encrypted value", { ne: ANNA }, ["ben", "legacy"]],
    ["ne of a plaintext value", { ne: LEGACY }, ["anna", "ben"]],
    ["notIn of an encrypted value", { notIn: [ANNA] }, ["ben", "legacy"]],
    ["notIn of both kinds", { notIn: [LEGACY, ANNA] }, ["ben"]],
  ])("%s", async (_, condition, names) => {
    expect(await found({ email: condition })).toEqual(names);
  });

  test("the same value of another tenant is found only there", async () => {
    expect(await found({ email: ANNA }, otherTenant)).toEqual(["foreign"]);
    expect(await found({ email: BEN }, otherTenant)).toStrictEqual([]);
    expect(await people.rows({ email: ANNA })).toHaveLength(2);
  });

  test("no answer carries the index column", async () => {
    const row = await tenantDbOf(stage.db, admin).fetchOne(people.table, { email: ANNA });
    const page = await people.list({ filter: { field: "email", op: "eq", value: ANNA } });

    expect(page.rows).toMatchObject([{ email: ANNA, firstName: "anna" }]);
    expect(row).toMatchObject({ firstName: "anna" });
    for (const answer of [row, page.rows[0]]) {
      expect(answer).not.toHaveProperty("emailBidx");
      expect(answer).not.toHaveProperty("email_bidx");
    }
    const filter = { field: "email", op: "eq", value: "nobody@example.com" } as const;
    expect((await people.list({ filter })).rows).toEqual([]);
  });
});

describe("rebuild and forget", () => {
  let id: string;
  const forget = () => kms.eraseKey({ kind: "user", userId: id });
  const MARC = { email: "marc@example.com" };
  const NEIGHBOR = { email: "neighbor@example.com" };

  beforeEach(async () => {
    id = await people.add({ ...MARC, firstName: "Marc" });
    await people.add({ ...NEIGHBOR, firstName: "Neighbor" });
    expect(await found(MARC)).toEqual(["Marc"]);
  });
  const expectOnlyNeighborFound = async () => {
    expect(await storedRow(id)).toMatchObject({ email_bidx: null });
    expect(await found(MARC)).toStrictEqual([]);
    expect(await found(NEIGHBOR)).toEqual(["Neighbor"]);
  };

  test("a rebuild computes the same index from the ciphertext", async () => {
    const live = await storedRow(id);
    expect(live["email_bidx"]).toBe(indexOf(MARC.email));

    await rebuildPeople();

    expect(await storedRow(id)).toEqual(live);
  });

  // The live row still holds the index when the rebuild compares: that difference is no drift.
  test("a rebuild after the key is erased drops the index and reports no drift", async () => {
    await forget();

    expect((await rebuildPeople()).columnDriftCount).toBe(0);

    await expectOnlyNeighborFound();
  });

  test("a forget drops it at once, past features whose table or column is missing", async () => {
    await seedRow(
      stage.db,
      buildEntityTable(oldDrift),
      {
        id,
        tenantId: admin.tenantId,
        email: `kumiko-pii:v1:user:${id}:x`,
        emailBidx: "h",
      },
      { projectionOnly: "second self-PII row on the person's id; that aggregate id is taken" },
    );
    expect(await storedRow(id, "read_drift")).toMatchObject({ email_bidx: "h" });
    await forget();

    const subjectKey = subjectIdToKey({ kind: "user", userId: id });
    await nullBlindIndexesForSubject(stage.db, registry.features, subjectKey);

    expect(await storedRow(id, "read_drift")).toMatchObject({ email_bidx: null });
    await expectOnlyNeighborFound();
  });
});

test("a subject's row is looked for in its own tenant and never by a serial id", async () => {
  const id = await people.add({ email: "marc@example.com" });
  const existsIn = ({ tenantId }: typeof admin, ...entities: (typeof person | typeof serial)[]) => {
    const features = createRegistry([
      defineFeature("subjects", (r) => {
        for (const entity of entities) r.entity(entity);
      }),
    ]).features;
    return subjectRowExistsInTenant(stage.db, features, id, tenantId);
  };

  expect(await existsIn(admin, serial, person)).toBe(true);
  expect(await existsIn(otherTenant, serial, person)).toBe(false);
  expect(await existsIn(admin, serial)).toBe(false);
});
