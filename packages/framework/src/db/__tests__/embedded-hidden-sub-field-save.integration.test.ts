// A writer gets the rows of an embedded field without the sub-fields he may not read. Saving those
// rows back must keep the hidden values (and their files) instead of replacing the whole field.

import { expect, test } from "bun:test";
import {
  buildMultipartBody,
  patchFileInstanceofForBunTest,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import {
  createEmbeddedField,
  createEmbeddedListField,
  createEntity,
  createSystemUser,
  defineFeature,
  from,
} from "../../engine/index.ts";
import type { SessionUser } from "../../engine/types/index.ts";
import { createFilesFeature } from "../../files/feature.ts";
import { createInMemoryFileProvider } from "../../files/in-memory-provider.ts";
import { createTestUser, TestUsers, testTenantId } from "../../seeding/seed-users.ts";
import { WritePurposes } from "../event-store-executor.ts";
import { entityStore, requiredText } from "./db-stage.ts";

const text = { type: "text" } as const;
const number = { type: "number" } as const;
const adminOnly = { access: { read: ["Admin"] } };
const businessData = { personal: false, reason: "is_business_data" } as const;

const ledgerEntity = createEntity({
  name: "ledger",
  table: "hidden_sub_field_ledgers",
  fields: {
    title: requiredText,
    lines: createEmbeddedListField(
      {
        note: text,
        internalNote: { ...text, ...adminOnly },
        scans: { type: "files", ...adminOnly },
      },
      businessData,
    ),
    summary: createEmbeddedField(
      { note: text, internalNote: { ...text, ...adminOnly } },
      businessData,
    ),
    // Each row is read by its owner, so the writer may read one row and not the next.
    tasks: createEmbeddedListField(
      {
        owner: text,
        secret: { ...text, access: { read: { Admin: "all", Clerk: from("user:id", "owner") } } },
      },
      businessData,
    ),
    // The derived target is hidden, its sources are visible.
    costs: createEmbeddedListField(
      { qty: number, price: number, total: { ...number, ...adminOnly } },
      { ...businessData, derived: { total: { op: "multiply", from: ["qty", "price"] } } },
    ),
    // A derived source is hidden, the target is visible.
    hours: createEmbeddedListField(
      { spent: number, rate: { ...number, ...adminOnly }, amount: number },
      { ...businessData, derived: { amount: { op: "multiply", from: ["spent", "rate"] } } },
    ),
  },
});

const access = { roles: ["Admin", "Clerk"] };
const hiddenSubFieldFeature = defineFeature("hidden-sub-field", (r) => {
  r.crud(ledgerEntity, { write: { access }, read: { access } });
  // A retention or erasure job: the framework system user names a writePurpose.
  r.writeHandler({
    name: "ledger:retention-anonymize",
    schema: z.object({ id: z.uuid() }),
    handler: async ({ payload: { id }, user }, { db }) =>
      ledgers
        .as(createSystemUser(user.tenantId), db)
        .update(
          { id, changes: { lines: [{ note: "[ANON]", internalNote: null }] } },
          { skipOptimisticLock: true, writePurpose: WritePurposes.retention },
        ),
    access: { roles: ["Admin"] },
  });
  // No entity prefix: the response cannot name its entity through the handler.
  r.writeHandler({
    name: "rename-ledger",
    schema: z.object({ id: z.uuid(), title: z.string() }),
    handler: async ({ payload: { id, title }, user }, { db }) =>
      ledgers.as(user, db).update({ id, changes: { title } }, { skipOptimisticLock: true }),
    access,
  });
});
const stack = setupTestStackForSuite(() => {
  patchFileInstanceofForBunTest();
  return {
    features: [createFilesFeature(), hiddenSubFieldFeature],
    files: { storageProvider: createInMemoryFileProvider() },
  };
});
const ledgers = entityStore(stack, ledgerEntity);

const admin = TestUsers.admin;
const clerk = createTestUser({ id: 31, tenantId: testTenantId(1), roles: ["Clerk"] });

const LEDGER = "hidden-sub-field:write:ledger";
const createLedger = async (values: object) =>
  (await stack.http.writeOk<{ id: string }>(`${LEDGER}:create`, { title: "L", ...values }, admin))
    .id;
const detail = (reader: SessionUser, id: string) =>
  stack.http.queryOk<Record<string, unknown>>(
    "hidden-sub-field:query:ledger:detail",
    { id },
    reader,
  );
const update = (writer: SessionUser, id: string, changes: object, version = 1) =>
  stack.http.writeOk(`${LEDGER}:update`, { id, version, changes }, writer);

async function requestFile(user: SessionUser, path: string, upload?: FormData) {
  const multipart = upload && (await buildMultipartBody(upload));
  return stack.app.request(`/api/files${path}`, {
    method: multipart ? "POST" : "GET",
    headers: {
      Authorization: `Bearer ${await stack.jwt.sign(user)}`,
      ...(multipart && { "Content-Type": multipart.contentType }),
    },
    body: multipart?.body,
  });
}

async function uploadScan() {
  const form = new FormData();
  form.append("entityType", "ledger");
  form.append("fieldName", "lines");
  form.append("subField", "scans");
  form.append("file", new File(["%PDF-1.4 hidden"], "scan.pdf", { type: "application/pdf" }));
  const response = await requestFile(admin, "", form);
  expect(response.status).toBe(201);
  return z.object({ id: z.string() }).parse(await response.json()).id;
}

const fieldAs = async (reader: SessionUser, id: string, field: string) =>
  (await detail(reader, id))[field];

const [a, b, c] = [{ note: "a" }, { note: "b" }, { note: "c" }];
const aHidden = { note: "a", internalNote: "keep" };
const bHidden = { note: "b", internalNote: "keep" };
const mine = { owner: clerk.id, secret: "mine" };
const mineEdited = { owner: clerk.id, secret: "edited" };
const theirs = { owner: "someone-else", secret: "theirs" };
const theirsSeen = { owner: "someone-else" };
const costs = [
  { qty: 1, price: 4 },
  { qty: 2, price: 5 },
];

type SavedRow = readonly [
  name: string,
  field: string,
  stored: unknown,
  clerkSees: unknown,
  clerkSaves: unknown,
  adminSees: unknown,
];
test.each<SavedRow>([
  [
    "a hidden text keeps its value",
    "lines",
    [aHidden],
    [a],
    [{ note: "a2" }],
    [{ note: "a2", internalNote: "keep" }],
  ],
  [
    "a single embedded object keeps its hidden value",
    "summary",
    aHidden,
    a,
    { note: "a2" },
    { note: "a2", internalNote: "keep" },
  ],
  ["a row without a hidden value can go", "lines", [aHidden, b], [a, b], [a], [aHidden]],
  ["a row can be appended", "lines", [aHidden], [a], [a, b], [aHidden, b]],
  [
    "one of two rows that look the same changes in place",
    "lines",
    [aHidden, { note: "a", internalNote: "second" }],
    [a, a],
    [{ note: "a2" }, a],
    [
      { note: "a2", internalNote: "keep" },
      { note: "a", internalNote: "second" },
    ],
  ],
  ["rows without hidden values move freely", "lines", [a, b, c], [a, b, c], [c, a, b], [c, a, b]],
  [
    "a row rule: the readable row changes, the other keeps its value",
    "tasks",
    [mine, theirs],
    [mine, theirsSeen],
    [mineEdited, theirsSeen],
    [mineEdited, theirs],
  ],
  [
    "a hidden derived target is recomputed from its visible sources",
    "costs",
    [{ qty: 1, price: 4 }],
    [{ qty: 1, price: 4 }],
    [{ qty: 2, price: 3 }],
    [{ qty: 2, price: 3, total: 6 }],
  ],
  [
    "a visible derived target is computed with its hidden source",
    "hours",
    [{ spent: 2, rate: 50 }],
    [{ spent: 2, amount: 100 }],
    [{ spent: 3, amount: 100 }],
    [{ spent: 3, rate: 50, amount: 150 }],
  ],
  [
    "rows whose only hidden cell is derived can be reordered",
    "costs",
    costs,
    costs,
    costs.toReversed(),
    [
      { qty: 2, price: 5, total: 10 },
      { qty: 1, price: 4, total: 4 },
    ],
  ],
  [
    "a row whose only hidden cell is derived can go",
    "costs",
    costs,
    costs,
    costs.slice(0, 1),
    [{ qty: 1, price: 4, total: 4 }],
  ],
])("saved: %s", async (_name, field, stored, clerkSees, clerkSaves, adminSees) => {
  const id = await createLedger({ [field]: stored });
  expect(await fieldAs(clerk, id, field)).toEqual(clerkSees);

  await update(clerk, id, { [field]: clerkSaves });

  expect(await fieldAs(admin, id, field)).toEqual(adminSees);
});

test.each([
  ["another hidden value", "lines", [aHidden], [{ note: "a2", internalNote: "new" }], "changed"],
  // A guess that matches the hidden value gets the same answer as one that does not.
  ["the hidden value itself", "lines", [aHidden], [aHidden], "changed"],
  ["a row with a hidden value dropped", "lines", [a, bHidden], [a], "removed"],
  ["two rows swapped", "lines", [aHidden, b], [b, a], "changed"],
  ["the row before a hidden value dropped", "lines", [a, bHidden, c], [b, c], "changed"],
  ["a row inserted in front", "lines", [aHidden], [{ note: "new" }, a], "changed"],
  // Taking the row over would show him its secret.
  ["a row he may not read taken over", "tasks", [theirs], [{ owner: clerk.id }], "changed"],
])("refused, nothing changes: %s", async (_name, field, stored, clerkSaves, reason) => {
  const id = await createLedger({ [field]: stored });
  const before = await detail(clerk, id);

  const { code, details } = await stack.http.writeErr(
    `${LEDGER}:update`,
    { id, version: 1, changes: { [field]: clerkSaves } },
    clerk,
  );

  const reasonCode = `hidden_row_${reason}`;
  expect({ code, details }).toEqual({
    code: "validation_error",
    details: {
      fields: [{ path: field, code: reasonCode, i18nKey: `errors.validation.${reasonCode}` }],
    },
  });
  expect(await fieldAs(admin, id, field)).toEqual(stored);
  expect(await detail(clerk, id)).toEqual(before);
});

test("a hidden file stays downloadable until a writer who may read it drops its row", async () => {
  const scan = await uploadScan();
  const id = await createLedger({ lines: [a, { ...bHidden, scans: [scan] }] });
  expect(await fieldAs(clerk, id, "lines")).toEqual([a, b]);

  await update(clerk, id, { lines: [a, { note: "b2" }] });

  const kept = { note: "b2", internalNote: "keep", scans: [scan] };
  expect(await fieldAs(admin, id, "lines")).toEqual([a, kept]);
  expect((await requestFile(admin, `/${scan}`)).status).toBe(200);

  await update(admin, id, { lines: [{ note: "a", internalNote: "new" }] }, 2);

  expect(await fieldAs(admin, id, "lines")).toEqual([{ note: "a", internalNote: "new" }]);
  expect((await requestFile(admin, `/${scan}`)).status).toBe(404);
});

test("a writer who may read the hidden value swaps two rows, the value moves along", async () => {
  const id = await createLedger({ lines: [aHidden, b] });
  await update(admin, id, { lines: [b, aHidden] });
  expect(await fieldAs(admin, id, "lines")).toEqual([b, aHidden]);
});

test.each([
  ["update", `${LEDGER}:update`, { version: 1, changes: { lines: [{ note: "Renamed" }] } }],
  [
    "a handler without an entity prefix",
    "hidden-sub-field:write:rename-ledger",
    { title: "Renamed" },
  ],
])("the answer of %s does not carry the hidden value", async (_name, handler, payload) => {
  const id = await createLedger({ lines: [aHidden] });
  const answer = JSON.stringify(await stack.http.writeOk(handler, { id, ...payload }, clerk));
  expect(answer).toContain("Renamed");
  expect(answer).not.toContain("keep");
});

test("a statutory system write clears a value the system user may not read", async () => {
  const id = await createLedger({ lines: [{ note: "a", internalNote: "salary 4200" }] });
  await stack.http.writeOk(`${LEDGER}:retention-anonymize`, { id }, admin);
  expect(await fieldAs(admin, id, "lines")).toEqual([{ note: "[ANON]", internalNote: null }]);
});
