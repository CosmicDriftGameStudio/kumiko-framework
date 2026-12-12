import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { resetTestTables, seedRowViaEventStore } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
} from "@cosmicdrift/kumiko-testing/stack";
import { QUERY_BATCH_MAX_SIZE } from "@cosmicdrift/kumiko-types/query-batch";
import { buildEntityTable } from "../../db/table-builder.ts";
import {
  createEntity,
  createTextField,
  defineFeature,
  type SessionUser,
} from "../../engine/index.ts";
import type { TenantId } from "../../engine/types/identifiers.ts";
import { eventsTable } from "../../event-store/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import type { TokenVerifier } from "../auth-middleware.ts";

const itemEntity = createEntity({
  name: "item",
  table: "qb_items",
  fields: { name: createTextField({ personal: false, reason: "test_fixture", required: true }) },
});
const noteEntity = createEntity({
  name: "note",
  table: "qb_notes",
  fields: { name: createTextField({ personal: false, reason: "test_fixture", required: true }) },
});
const secretEntity = createEntity({
  name: "secret",
  table: "qb_secrets",
  fields: { name: createTextField({ personal: false, reason: "test_fixture", required: true }) },
});
const itemTable = buildEntityTable(itemEntity);
const noteTable = buildEntityTable(noteEntity);
const secretTable = buildEntityTable(secretEntity);

const openRead = {
  access: { openToAll: { reason: "test fixture readable by any signed-in user" } },
} as const;

const feature = defineFeature("qb", (r) => {
  r.crud(itemEntity, { write: { access: { roles: ["Admin"] } }, read: openRead });
  r.crud(noteEntity, { write: { access: { roles: ["Admin"] } }, read: openRead });
  r.crud(secretEntity, {
    write: { access: { roles: ["Admin"] } },
    read: { access: { roles: ["Admin"] } },
  });
});

const TENANT_A = TestUsers.admin.tenantId;
const TENANT_B = TestUsers.otherTenant.tenantId;
const PAT_TOKEN = "kpat_query-batch-test-token";
const patUser: SessionUser = {
  id: "query-batch-pat-user",
  tenantId: TENANT_A as TenantId,
  roles: [],
  pat: {
    tokenId: "query-batch-pat-token-id",
    scopes: ["qb:read"],
    allowedQns: ["qb:query:item:list"],
  },
};
const tokenVerifier: TokenVerifier = async (raw) => (raw === PAT_TOKEN ? patUser : null);

const COUNT_PAYLOAD = { limit: 1, totalCount: true };
const countOf = (type: string) => ({ type, payload: COUNT_PAYLOAD });

type Slot = { data?: { total?: number }; error?: { code: string }; httpStatus?: number };

let stack: TestStack;

beforeAll(async () => {
  stack = await setupTestStack({
    features: [feature],
    authConfig: { membershipQuery: "qb:query:nonexistent", tokenVerifier },
  });
  for (const entity of [itemEntity, noteEntity, secretEntity]) {
    await unsafeCreateEntityTable(stack.db, entity);
  }
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(async () => {
  await resetTestTables(stack.db, [itemTable, noteTable, secretTable, eventsTable]);
});

async function seed(table: typeof itemTable, tenantId: string, count: number): Promise<void> {
  for (let i = 0; i < count; i++) {
    await seedRowViaEventStore(stack.db, table, { name: `row-${i}`, tenantId });
  }
}

async function postBatch(
  body: unknown,
  headers: Record<string, string>,
): Promise<{ status: number; json: { results?: Slot[]; error?: { code: string } } }> {
  const res = await stack.http.raw("POST", "/api/query-batch", body, headers);
  return { status: res.status, json: await res.json() };
}

async function singleQueryStatus(
  type: string,
  payload: unknown,
  headers: Record<string, string>,
): Promise<number> {
  const res = await stack.http.raw("POST", "/api/query", { type, payload }, headers);
  return res.status;
}

async function userHeaders(user: SessionUser): Promise<Record<string, string>> {
  return { Authorization: `Bearer ${await stack.jwt.sign(user)}` };
}

describe("POST /api/query-batch", () => {
  test("one request with several count queries answers one slot per query, in order", async () => {
    await seed(itemTable, TENANT_A, 3);
    await seed(noteTable, TENANT_A, 1);

    const res = await stack.http.queryBatch(
      [
        countOf("qb:query:item:list"),
        countOf("qb:query:note:list"),
        countOf("qb:query:item:list"),
        countOf("qb:query:secret:list"),
      ],
      TestUsers.admin,
    );

    expect(res.status).toBe(200);
    const { results } = (await res.json()) as { results: Slot[] };
    expect(results.map((slot) => slot.data?.total)).toEqual([3, 1, 3, 0]);
  });

  test("a slot is the body /api/query gives for that query alone", async () => {
    await seed(itemTable, TENANT_A, 2);
    const single = await stack.http.queryOk<{ total: number }>(
      "qb:query:item:list",
      COUNT_PAYLOAD,
      TestUsers.admin,
    );

    const res = await stack.http.queryBatch([countOf("qb:query:item:list")], TestUsers.admin);
    const { results } = (await res.json()) as { results: Slot[] };

    expect(results).toEqual([{ data: single }]);
  });

  test("a query the user may not run fails only its own slot, like /api/query", async () => {
    await seed(itemTable, TENANT_A, 2);
    const single = await stack.http.queryErr("qb:query:secret:list", COUNT_PAYLOAD, TestUsers.user);

    const res = await stack.http.queryBatch(
      [
        countOf("qb:query:item:list"),
        countOf("qb:query:secret:list"),
        countOf("qb:query:note:list"),
      ],
      TestUsers.user,
    );

    expect(res.status).toBe(200);
    const { results } = (await res.json()) as { results: Slot[] };
    expect(results[0]?.data?.total).toBe(2);
    expect(results[1]?.data).toBeUndefined();
    expect(results[1]?.error?.code).toBe(single.code);
    expect(results[1]?.httpStatus).toBe(
      await singleQueryStatus(
        "qb:query:secret:list",
        COUNT_PAYLOAD,
        await userHeaders(TestUsers.user),
      ),
    );
    expect(results[1]?.httpStatus).not.toBe(200);
    expect(results[2]?.data?.total).toBe(0);
  });

  test("an unknown query type and malformed entries fail their slots, the rest runs", async () => {
    await seed(itemTable, TENANT_A, 1);
    const single = await stack.http.queryErr("qb:query:nope", {}, TestUsers.admin);

    const headers = await userHeaders(TestUsers.admin);
    const { status, json } = await postBatch(
      {
        queries: [
          countOf("qb:query:item:list"),
          { type: "qb:query:nope", payload: {} },
          "not-an-object",
          { payload: {} },
          countOf("qb:query:item:list"),
        ],
      },
      headers,
    );

    expect(status).toBe(200);
    const results = json.results ?? [];
    expect(results).toHaveLength(5);
    expect(results[0]?.data?.total).toBe(1);
    expect(results[1]?.error?.code).toBe(single.code);
    expect(results[1]?.httpStatus).toBe(await singleQueryStatus("qb:query:nope", {}, headers));
    expect(results[1]?.httpStatus).toBe(404);
    expect(results[2]?.error?.code).toBe("validation_error");
    expect(results[2]?.httpStatus).toBe(400);
    expect(results[3]?.error?.code).toBe("validation_error");
    expect(results[3]?.httpStatus).toBe(400);
    expect(results[4]?.data?.total).toBe(1);
  });

  test("the tenant comes from the session: every slot counts only the caller's tenant", async () => {
    await seed(itemTable, TENANT_A, 3);
    await seed(itemTable, TENANT_B, 5);
    await seed(noteTable, TENANT_B, 2);

    const queries = [countOf("qb:query:item:list"), countOf("qb:query:note:list")];
    const asA = await (await stack.http.queryBatch(queries, TestUsers.admin)).json();
    const asB = await (await stack.http.queryBatch(queries, TestUsers.otherTenant)).json();

    expect((asA as { results: Slot[] }).results.map((slot) => slot.data?.total)).toEqual([3, 0]);
    expect((asB as { results: Slot[] }).results.map((slot) => slot.data?.total)).toEqual([5, 2]);
  });

  test("a body that is not a usable query list is a 400 for the whole request", async () => {
    const headers = await userHeaders(TestUsers.admin);
    const tooMany = Array.from({ length: QUERY_BATCH_MAX_SIZE + 1 }, () =>
      countOf("qb:query:item:list"),
    );

    for (const body of [
      { queries: [] },
      { queries: tooMany },
      { queries: "qb:query:item:list" },
      { queries: { type: "qb:query:item:list" } },
      {},
      [],
    ]) {
      const { status, json } = await postBatch(body, headers);
      expect(status).toBe(400);
      expect(json.error?.code).toBe("validation_error");
    }
  });

  test("a list of exactly the maximum size is accepted", async () => {
    const queries = Array.from({ length: QUERY_BATCH_MAX_SIZE }, () =>
      countOf("qb:query:item:list"),
    );
    const res = await stack.http.queryBatch(queries, TestUsers.admin);

    expect(res.status).toBe(200);
    const { results } = (await res.json()) as { results: Slot[] };
    expect(results).toHaveLength(QUERY_BATCH_MAX_SIZE);
  });

  test("a PAT may use the route, and each query is checked against its scope", async () => {
    await seed(itemTable, TENANT_A, 2);

    const { status, json } = await postBatch(
      { queries: [countOf("qb:query:item:list"), countOf("qb:query:note:list")] },
      { Authorization: `Bearer ${PAT_TOKEN}` },
    );

    expect(status).toBe(200);
    expect(json.results?.[0]?.data?.total).toBe(2);
    expect(json.results?.[1]?.data).toBeUndefined();
    expect(json.results?.[1]?.error?.code).toBe("access_denied");
  });
});
