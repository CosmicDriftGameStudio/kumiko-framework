// What the generated create, update, delete and restore accept over HTTP and what they store:
// excluded fields, preSave hooks, empty values, ids chosen by the caller, roles per verb.

import { beforeEach, describe, expect, test } from "bun:test";
import {
  emptyStackBeforeEachTest,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { PreSaveHookFn } from "@cosmicdrift/kumiko-types/hooks";
import { entityOverHttp } from "../../__tests__/framework-stage.ts";
import {
  entityStore,
  plainText,
  refused,
  requiredText,
  written,
} from "../../db/__tests__/db-stage.ts";
import { NotFoundError, UnprocessableError } from "../../errors/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { defineEntityWriteHandler } from "../entity-handlers.ts";
import {
  createBooleanField,
  createDateField,
  createEmbeddedListField,
  createEntity,
  createJsonbField,
  createMoneyField,
  createNumberField,
  createReferenceField,
  createSystemUser,
  createTextField,
  createTimestampField,
  defineFeature,
  from,
} from "../index.ts";

const testFixture = { personal: false, reason: "test_fixture" } as const;
const { admin, user } = TestUsers;
const access = { roles: ["Admin"] };

const carEntity = createEntity({
  name: "car",
  fields: {
    vin: requiredText,
    model: plainText,
    internalNote: plainText,
    status: createTextField({ ...testFixture, required: true, default: "new" }),
  },
});
const contactEntity = createEntity({
  name: "contact",
  fields: {
    firstName: requiredText,
    lastName: requiredText,
    displayName: plainText,
    // Only a hook writes it, so secretNote passes only if the hook ran before the rule.
    authorId: plainText,
    secretNote: createTextField({
      ...testFixture,
      access: { write: { Admin: from("user:id", "authorId") } },
    }),
  },
});
const noteEntity = createEntity({
  name: "note",
  fields: {
    name: createTextField({ ...testFixture, required: true, maxLength: 10 }),
    endpoint: plainText,
    isDone: createBooleanField({ default: undefined }),
    amount: createNumberField(),
    dueOn: createDateField(),
    startedAt: createTimestampField(),
    parentId: createReferenceField({ ...testFixture, entity: "note", labelField: "name" }),
  },
});
const decodeEntity = createEntity({
  name: "decode",
  fields: {
    candidates: createJsonbField({ ...testFixture, emptyValue: "array" }),
    extras: createJsonbField(testFixture),
  },
});
const thingEntity = createEntity({
  name: "thing",
  fields: { label: requiredText },
  access: { write: { Admin: "all" } },
});
const propertyEntity = createEntity({
  name: "property",
  softDelete: true,
  fields: { title: requiredText },
});

const seenIsNew: boolean[] = [];
const deriveDisplayName: PreSaveHookFn = async (changes, { previous, isNew }) => {
  seenIsNew.push(isNew);
  const { firstName, lastName } = { ...previous, ...changes };
  return { ...changes, displayName: `${firstName} ${lastName}` };
};
const deriveAuthorId: PreSaveHookFn = async (changes) => ({ ...changes, authorId: admin.id });

// The preSave hook of the notes, set by the test that needs one.
const unchanged: PreSaveHookFn = async (changes) => changes;
let noteHook = unchanged;

const writesFeature = defineFeature("writes", (r) => {
  r.crud(carEntity, {
    write: { access },
    read: { access },
    excludeFields: { create: ["internalNote", "status"], update: ["vin"] },
  });
  for (const entity of [contactEntity, noteEntity, decodeEntity, thingEntity]) {
    r.crud(entity, { write: { access }, read: { access } });
  }
  r.crud(propertyEntity, {
    write: { access: { roles: ["User"] } },
    read: { access },
    verbAccess: { delete: access, restore: access },
  });
  for (const verb of ["create", "update"]) {
    r.hook({ type: "preSave", target: `contact:${verb}`, handler: deriveDisplayName });
    r.hook({ type: "preSave", target: `contact:${verb}`, handler: deriveAuthorId });
    r.hook({
      type: "preSave",
      target: `note:${verb}`,
      handler: (changes, context) => noteHook(changes, context),
    });
  }
});

const stack = setupTestStackForSuite(() => ({ features: [writesFeature] }));
emptyStackBeforeEachTest(stack);
beforeEach(() => {
  seenIsNew.length = 0;
  noteHook = unchanged;
});

const cars = entityOverHttp(stack, "writes", "car");
const contacts = entityOverHttp(stack, "writes", "contact");
const notes = entityOverHttp(stack, "writes", "note");
const decodes = entityOverHttp(stack, "writes", "decode");
const things = entityOverHttp(stack, "writes", "thing");
const properties = entityOverHttp(stack, "writes", "property");

async function refusal(response: Response) {
  const { error } = await response.json();
  return { status: response.status, ...error };
}

describe("excluded fields", () => {
  const storedCars = entityStore(stack, carEntity);
  const excluded = (path: string) => ({
    status: 400,
    code: "validation_error",
    details: { fields: [{ path }] },
  });

  test("an update that carries one is refused and changes nothing", async () => {
    const car = await cars.create({ vin: "WVW123", model: "Golf" });
    const changes = { vin: "HACKED", model: "Polo" };
    const response = await cars.attempt("update", { ...car, changes }, admin);
    expect(await refusal(response)).toMatchObject(excluded("changes.vin"));
    expect(await storedCars.rows()).toEqual([
      expect.objectContaining({ vin: "WVW123", model: "Golf", version: 1 }),
    ]);
  });

  test("an update without one writes the other fields", async () => {
    const car = await cars.create({ vin: "WVW123", model: "Golf" });
    expect(await cars.update(car, { model: "Polo", internalNote: "checked" })).toMatchObject({
      vin: "WVW123",
      model: "Polo",
      internalNote: "checked",
    });
  });

  test("a create has its own list, and a required field on it gets its default", async () => {
    const response = await cars.attempt("create", { vin: "WVW999", internalNote: "mine" }, admin);
    expect(await refusal(response)).toMatchObject(excluded("internalNote"));
    expect(await storedCars.rows()).toEqual([]);
    await cars.create({ vin: "WVW999" });
    expect(await storedCars.rows()).toEqual([expect.objectContaining({ status: "new" })]);
  });

  const invoiceEntity = createEntity({
    name: "invoice",
    fields: {
      total: createMoneyField({ required: true }),
      lines: createEmbeddedListField(
        { amount: { type: "money", required: true } },
        { totalsMatch: { amount: "total" } },
      ),
    },
    defaultCurrency: "EUR",
  });
  test.each([
    ["half of a totalsMatch pair", "invoice:update", invoiceEntity, "total", /totalsMatch pair/],
    ["an unknown field", "car:update", carEntity, "colour", /unknown field "colour"/],
    ["a required one", "car:create", carEntity, "vin", /required without a default/],
    ["any on delete", "car:delete", carEntity, "model", /only applies to create and update/],
  ])("excluding %s fails at definition", (_what, name, entity, field, message) => {
    expect(() =>
      defineEntityWriteHandler(name, entity, { access, excludeFields: [field] }),
    ).toThrow(message);
  });
});

describe("a preSave hook", () => {
  test("derives fields, once per write, and sees the row before an update", async () => {
    const contact = await contacts.create({ firstName: "Marc", lastName: "Ristone" });
    expect(await contacts.detail(contact.id)).toMatchObject({ displayName: "Marc Ristone" });
    expect(seenIsNew).toEqual([true]);
    expect(await contacts.update(contact, { lastName: "Kumiko" })).toMatchObject({
      displayName: "Marc Kumiko",
    });
    expect(seenIsNew).toEqual([true, false]);
  });

  test("runs before the ownership rules, which see the owner it derived", async () => {
    const values = { firstName: "Marc", lastName: "Ristone", secretNote: "psst" };
    const { id } = await contacts.create(values);
    expect(await contacts.detail(id)).toMatchObject({ ...values, authorId: admin.id });
  });

  const codeReserved = new UnprocessableError("code_reserved", {
    details: { fields: [{ path: "name", code: "reserved", i18nKey: "errors.codeReserved" }] },
  });
  const throwing =
    (error: Error): PreSaveHookFn =>
    async () => {
      throw error;
    };
  test.each<[string, PreSaveHookFn, object]>([
    [
      "with a value the entity rejects",
      async (changes) => ({ ...changes, name: "far-too-long" }),
      { status: 422, details: { reason: "presave_hook_invalid_output" } },
    ],
    [
      "with an error of its own",
      throwing(new Error("business rule violated")),
      { status: 422, details: { message: "business rule violated" } },
    ],
    [
      "with an answer for a field",
      throwing(codeReserved),
      {
        status: 422,
        code: "unprocessable",
        details: { reason: "code_reserved", fields: [{ path: "name" }] },
      },
    ],
    [
      "with not found",
      throwing(new NotFoundError("note", "missing")),
      { status: 404, code: "not_found" },
    ],
  ])("refuses a write %s and nothing is stored", async (_how, hook, error) => {
    const storedNotes = entityStore(stack, noteEntity);
    noteHook = hook;
    expect(await refusal(await notes.attempt("create", { name: "ok" }, admin))).toMatchObject(
      error,
    );
    expect(await storedNotes.rows()).toEqual([]);
    expect(await storedNotes.events()).toEqual([]);

    noteHook = unchanged;
    const note = await notes.create({ name: "ok" });
    noteHook = hook;
    const response = await notes.attempt("update", { ...note, changes: { name: "new" } }, admin);
    expect(await refusal(response)).toMatchObject(error);
    expect(await storedNotes.rows()).toEqual([expect.objectContaining({ name: "ok" })]);
    expect(await storedNotes.events()).toHaveLength(1);
  });

  test("the refusal of a rejected value names the handler", async () => {
    noteHook = async (changes) => ({ ...changes, name: "far-too-long" });
    const response = await notes.attempt("create", { name: "ok" }, admin);
    expect(await refusal(response)).toMatchObject({ details: { handler: "note:create" } });
  });
});

describe("empty values", () => {
  test("null clears optional fields of every type", async () => {
    const { id: parentId } = await notes.create({ name: "parent" });
    const values = {
      endpoint: "https://example.test",
      isDone: true,
      amount: 42,
      dueOn: "2026-03-04",
      startedAt: "2026-03-04T10:00:00Z",
      parentId,
    };
    const note = await notes.create({ name: "n", ...values });
    expect(await notes.detail(note.id)).toMatchObject(values);
    const cleared = Object.fromEntries(Object.keys(values).map((field) => [field, null]));
    await notes.update(note, cleared);
    expect(await notes.detail(note.id)).toMatchObject({ name: "n", ...cleared });
  });

  test("null from a preSave hook clears a field too", async () => {
    const note = await notes.create({ name: "n", endpoint: "https://example.test" });
    noteHook = async (changes) => ({ ...changes, endpoint: null });
    await notes.update(note, { name: "renamed" });
    expect(await notes.detail(note.id)).toMatchObject({ name: "renamed", endpoint: null });
  });

  test("null is refused for a required field", async () => {
    const note = await notes.create({ name: "n" });
    const changes = { name: null };
    expect(await notes.outcome("update", { ...note, changes }, admin)).toBe("400 validation_error");
    expect(await notes.detail(note.id)).toMatchObject({ name: "n" });
  });

  test.each([
    ["the empty value of its kind when never written", {}, { candidates: [], extras: {} }],
    ["the array it was given", { candidates: ["3008", "5008"] }, { candidates: ["3008", "5008"] }],
  ])("a json field stores %s", async (_what, values, stored) => {
    await decodes.create(values);
    const rows = await entityStore(stack, decodeEntity).rows();
    expect(rows.map(({ candidates, extras }) => ({ candidates, extras }))).toEqual([
      { extras: {}, ...stored },
    ]);
  });

  test("a json field for arrays refuses an object", async () => {
    const candidates = { first: "3008" };
    expect(await decodes.outcome("create", { candidates }, admin)).toBe("400 validation_error");
  });
});

// HTTP users can never be a system identity (its role is reserved), so that half runs in-process.
describe("an id chosen by the caller", () => {
  const chosenId = "00000000-0000-4000-8000-0000000000c1";
  const createAsSystem = (id: string, label: string) =>
    stack.dispatcher.write(
      "writes:write:thing:create",
      { id, label },
      createSystemUser(admin.tenantId, ["Admin"]),
    );

  test("is kept for the system, once", async () => {
    expect(await written(createAsSystem(chosenId, "first"))).toMatchObject({ id: chosenId });
    expect((await refused(createAsSystem(chosenId, "redelivered"))).code).toBe("version_conflict");
    expect(await entityStore(stack, thingEntity).rows()).toEqual([
      expect.objectContaining({ id: chosenId, label: "first" }),
    ]);
  });

  test("is ignored from a browser", async () => {
    const { id } = await things.create({ id: chosenId, label: "from a browser" });
    expect(id).not.toBe(chosenId);
    expect(await things.detail(id)).toMatchObject({ label: "from a browser" });
  });

  test("is refused when it is no uuid", async () => {
    expect((await refused(createAsSystem("not-a-uuid", "x"))).code).toBe("validation_error");
  });
});

test("verbAccess decides over delete and restore, write.access over the rest", async () => {
  const { id } = await properties.create({ title: "flat" }, user);
  expect(await properties.outcome("delete", { id }, user)).toBe("403 access_denied");
  expect(await properties.outcome("delete", { id }, admin)).toBe("200");
  expect(await properties.outcome("restore", { id }, user)).toBe("403 access_denied");
  expect(await properties.outcome("restore", { id }, admin)).toBe("200");
});
