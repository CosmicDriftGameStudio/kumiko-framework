// subjectForgetAfterDeleteHook: the key erase is irreversible, so it must only happen once the
// delete (tenant scope, preDelete hooks) has accepted the row.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import type { TokenVerifier } from "@cosmicdrift/kumiko-framework/api";
import {
  configurePiiSubjectKms,
  decryptPiiFieldValues,
  InMemoryKmsAdapter,
  PII_ERASED_SENTINEL,
} from "@cosmicdrift/kumiko-framework/crypto";
import { buildEntityTable, selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createTextField,
  defineEntityCreateHandler,
  defineEntityDeleteHandler,
  defineFeature,
  type SessionUser,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { ConflictError } from "@cosmicdrift/kumiko-framework/errors";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { resetPiiSubjectKmsForTests, resetTestTables } from "@cosmicdrift/kumiko-testing/helpers";
import {
  drainEventConsumers,
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
} from "@cosmicdrift/kumiko-testing/stack";
import { SUBJECT_FORGOTTEN_EVENT_NAME, SUBJECT_KEY_ERASER_CONSUMER_NAME } from "../constants.ts";
import { createCryptoShreddingFeature } from "../feature.ts";
import { subjectForgetAfterDeleteHook } from "../subject-forget-after-delete-hook.ts";

const ENTITY = "afterDeleteProbe";
const CREATE = "after-delete-probe:write:after-delete-probe:create";
const DELETE = "after-delete-probe:write:after-delete-probe:delete";
const TENANT: TenantId = testTenantId(31);
const OTHER_TENANT: TenantId = testTenantId(32);
const PLAINTEXT = "confidential lead note";

const owner = { id: "cccccccc-cccc-4ccc-8ccc-000000000031", tenantId: TENANT, roles: ["Owner"] };
const foreignOwner = {
  id: "cccccccc-cccc-4ccc-8ccc-000000000032",
  tenantId: OTHER_TENANT,
  roles: ["Owner"],
};

const probeEntity = createEntity({
  name: ENTITY,
  table: "read_after_delete_probe",
  fields: {
    body: createTextField({ required: true, maxLength: 200, personal: { of: "id" }, find: "none" }),
  },
});
const probeTable = buildEntityTable(probeEntity);
const access = { roles: ["Owner"] };

let rejectDelete = false;
let trailingSubjectIds: readonly string[] = [];

const probeFeature = defineFeature("after-delete-probe", (r) => {
  const probe = r.entity(probeEntity);
  r.writeHandler(defineEntityCreateHandler(ENTITY, probeEntity, { access }));
  r.writeHandler(defineEntityDeleteHandler(ENTITY, probeEntity, { access }));
  r.hook(
    subjectForgetAfterDeleteHook({
      target: { allOf: probe },
      subjectsOf: (id) =>
        [id, ...trailingSubjectIds].map((subjectId) => ({
          kind: "record" as const,
          entity: ENTITY,
          id: subjectId,
        })),
      reason: "probe row deleted: crypto-shred its note",
    }),
  );
  r.hook({
    type: "preDelete",
    target: `${ENTITY}:delete`,
    handler: async () => {
      if (rejectDelete) throw new ConflictError({ message: "delete rejected by hook" });
    },
  });
});

const PAT_TOKEN = "kpat_forget-hook-owner";
const PAT_FOREIGN_TOKEN = "kpat_forget-hook-foreign-owner";
const PAT_ID = "00000000-0000-4000-8000-0000000000f1";
const patOwners: Record<string, SessionUser> = {
  [PAT_TOKEN]: { ...owner, pat: { tokenId: PAT_ID, scopes: [], allowedQns: [CREATE, DELETE] } },
  [PAT_FOREIGN_TOKEN]: {
    ...foreignOwner,
    pat: { tokenId: "00000000-0000-4000-8000-0000000000f2", scopes: [], allowedQns: [DELETE] },
  },
};
const verifyToken: TokenVerifier = async (raw) => patOwners[raw] ?? null;

async function deleteWithToken(token: string, id: string): Promise<Response> {
  return stack.app.request("/api/write", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ type: DELETE, payload: { id } }),
  });
}

let stack: TestStack;
let kms: InMemoryKmsAdapter;

beforeAll(async () => {
  stack = await setupTestStack({
    features: [createCryptoShreddingFeature(), probeFeature],
    authConfig: {
      membershipQuery: "after-delete-probe:query:nonexistent",
      tokenVerifier: verifyToken,
    },
  });
  await unsafeCreateEntityTable(stack.db, probeEntity, ENTITY);
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(async () => {
  await resetTestTables(stack.db, [probeTable, eventsTable]);
  kms = new InMemoryKmsAdapter();
  configurePiiSubjectKms(kms);
  rejectDelete = false;
  trailingSubjectIds = [];
});

afterEach(() => {
  resetPiiSubjectKmsForTests();
});

async function createProbe(): Promise<string> {
  const created = await stack.http.writeOk<{ id: string }>(CREATE, { body: PLAINTEXT }, owner);
  return created.id;
}

async function rawBodyOf(id: string): Promise<unknown> {
  const events = (await selectMany(stack.db, eventsTable, {
    aggregateId: id,
    type: `${ENTITY}.created`,
  })) as Array<{ payload: Record<string, unknown> }>;
  expect(events).toHaveLength(1);
  const decrypted = await decryptPiiFieldValues(
    { body: events[0]?.payload["body"] },
    ["body"],
    kms,
    { requestId: "test" },
  );
  return decrypted["body"];
}

async function rowCount(id: string): Promise<number> {
  const tenantDb = createTenantDb({
    db: stack.db,
    tenantId: TENANT,
    mode: "system",
    reason: "test inspects the probe table after delete",
  });
  return (await selectMany(tenantDb, probeTable, { id })).length;
}

describe("crypto-shredding :: subjectForgetAfterDeleteHook", () => {
  test("a successful delete removes the row and erases the key", async () => {
    const id = await createProbe();
    expect(await rawBodyOf(id)).toBe(PLAINTEXT);

    await stack.http.writeOk(DELETE, { id }, owner);

    expect(await rowCount(id)).toBe(0);
    await drainEventConsumers(stack, [SUBJECT_KEY_ERASER_CONSUMER_NAME]);
    expect(await rawBodyOf(id)).toBe(PII_ERASED_SENTINEL);
  });

  test("a rejecting preDelete hook keeps the row and its key: the PII stays readable", async () => {
    const id = await createProbe();
    rejectDelete = true;

    const response = await stack.http.write(DELETE, { id }, owner);

    expect(response.status).toBe(409);
    expect(await rowCount(id)).toBe(1);
    expect(await rawBodyOf(id)).toBe(PLAINTEXT);
  });

  test("a refused forget surfaces as its own error, not as an anonymous internal error", async () => {
    const id = await createProbe();
    trailingSubjectIds = ["not-a-uuid"];

    const error = await stack.http.writeErr(DELETE, { id }, owner);

    expect(error.httpStatus).toBe(400);
    expect(error.code).toBe("validation_error");
    expect(await rowCount(id)).toBe(1);
    await drainEventConsumers(stack, [SUBJECT_KEY_ERASER_CONSUMER_NAME]);
    expect(await rawBodyOf(id)).toBe(PLAINTEXT);
    const audit = await selectMany(stack.db, eventsTable, { type: SUBJECT_FORGOTTEN_EVENT_NAME });
    expect(audit).toHaveLength(0);
  });

  test("a delete of another tenant's row is refused and never reaches the key erase", async () => {
    const id = await createProbe();

    const response = await stack.http.write(DELETE, { id }, foreignOwner);

    expect(response.status).not.toBe(200);
    expect(await rowCount(id)).toBe(1);
    expect(await rawBodyOf(id)).toBe(PLAINTEXT);
  });

  test("a delete with a token session answers 403 and leaves the row, its key and the events untouched", async () => {
    const id = await createProbe();
    const eventsBefore = (await selectMany(stack.db, eventsTable, {})).length;

    const response = await deleteWithToken(PAT_TOKEN, id);

    expect(response.status).toBe(403);
    expect(await rowCount(id)).toBe(1);
    expect(await rawBodyOf(id)).toBe(PLAINTEXT);
    expect(await selectMany(stack.db, eventsTable, {})).toHaveLength(eventsBefore);
  });

  test("a token of another tenant cannot delete the row, so no forget runs", async () => {
    const id = await createProbe();

    const response = await deleteWithToken(PAT_FOREIGN_TOKEN, id);

    expect(response.status).not.toBe(200);
    expect(await rowCount(id)).toBe(1);
    expect(await rawBodyOf(id)).toBe(PLAINTEXT);
  });
});
