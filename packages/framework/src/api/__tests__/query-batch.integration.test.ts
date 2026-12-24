import { describe, expect, test } from "bun:test";
import {
  emptyStackBeforeEachTest,
  seedRowViaEventStore,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { QUERY_BATCH_MAX_SIZE } from "@cosmicdrift/kumiko-types/query-batch";
import { buildEntityTable } from "../../db/table-builder.ts";
import {
  createEntity,
  createTextField,
  defineFeature,
  type SessionUser,
} from "../../engine/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import {
  ACCESS_DENIED,
  type ApiCall,
  dispatch,
  okBody,
  refusalOf,
  send,
  TENANT,
} from "./api-stage.ts";

const { admin, user, otherTenant } = TestUsers;
const ADMINS = { access: { roles: ["Admin"] } };
const EVERYONE = {
  access: { openToAll: { reason: "test fixture readable by any signed-in user" } },
} as const;

const named = (name: string) =>
  createEntity({
    name,
    table: `qb_${name}s`,
    fields: { name: createTextField({ personal: false, reason: "test_fixture", required: true }) },
  });
const itemEntity = named("item");
const noteEntity = named("note");
const itemTable = buildEntityTable(itemEntity);
const noteTable = buildEntityTable(noteEntity);

const feature = defineFeature("qb", (r) => {
  r.crud(itemEntity, { write: ADMINS, read: EVERYONE });
  r.crud(noteEntity, { write: ADMINS, read: EVERYONE });
  r.crud(named("secret"), { write: ADMINS, read: ADMINS });
});

const PAT_TOKEN = "kpat_query-batch-test-token";
const patUser: SessionUser = {
  id: "query-batch-pat-user",
  tenantId: TENANT,
  roles: [],
  pat: { tokenId: "token-id", scopes: ["qb:read"], allowedQns: ["qb:query:item:list"] },
};

const stack = setupTestStackForSuite(() => ({
  features: [feature],
  authConfig: {
    membershipQuery: "qb:query:nonexistent",
    tokenVerifier: async (raw) => (raw === PAT_TOKEN ? patUser : null),
  },
}));
emptyStackBeforeEachTest(stack);

const payload = { limit: 1, totalCount: true };
const countOf = (entity: string) => ({ type: `qb:query:${entity}:list`, payload });

async function seed(table: typeof itemTable, tenantId: string, count: number): Promise<void> {
  for (let i = 0; i < count; i++) {
    await seedRowViaEventStore(stack.db, table, { name: `row-${i}`, tenantId });
  }
}

type Slot = { data?: { total: number }; error?: { code: string }; httpStatus?: number };

/** One slot per query: its total, or its refusal as `refusalOf` names it. */
async function batch(queries: unknown[], call: ApiCall): Promise<(number | string)[]> {
  const answer = await send(stack, "POST /api/query-batch", { ...call, body: { queries } });
  const { results } = (await okBody(answer)) as { results: Slot[] };
  return Promise.all(
    results.map(
      ({ data, error, httpStatus }) =>
        data?.total ?? refusalOf(Response.json({ error }, { status: httpStatus })),
    ),
  );
}

const queryAlone = async (entity: string, call: ApiCall) =>
  refusalOf(await dispatch(stack, "query", countOf(entity).type, payload, call));

describe("POST /api/query-batch", () => {
  test("answers one slot per query, in order", async () => {
    await seed(itemTable, TENANT, 3);
    await seed(noteTable, TENANT, 1);
    const queries = ["item", "note", "item", "secret"].map(countOf);
    expect(await batch(queries, { as: admin })).toEqual([3, 1, 3, 0]);
  });

  test("a slot is the body /api/query gives for that query alone", async () => {
    await seed(itemTable, TENANT, 2);
    const alone = await stack.http.queryOk<{ total: number }>(countOf("item").type, payload, admin);
    expect(alone.total).toBe(2);
    const answer = await stack.http.queryBatch([countOf("item")], admin);
    expect(await okBody(answer)).toEqual({ results: [{ data: alone }] });
  });

  test("a query the user may not run fails only its own slot, like /api/query", async () => {
    await seed(itemTable, TENANT, 2);
    expect(await queryAlone("secret", { as: user })).toBe(ACCESS_DENIED);
    const queries = ["item", "secret", "note"].map(countOf);
    expect(await batch(queries, { as: user })).toEqual([2, ACCESS_DENIED, 0]);
  });

  test("an unknown query and malformed entries fail their slots, the rest runs", async () => {
    await seed(itemTable, TENANT, 1);
    const unknown = await queryAlone("nope", { as: admin });
    expect(unknown).toStartWith("404 not_found");
    const invalid = "400 validation_error errors.validation.failed";
    const queries = [countOf("item"), countOf("nope"), "not-an-object", { payload: {} }];
    expect(await batch([...queries, countOf("item")], { as: admin })).toEqual([
      1,
      unknown,
      invalid,
      invalid,
      1,
    ]);
  });

  test("every slot counts only the tenant of the session", async () => {
    await seed(itemTable, TENANT, 3);
    await seed(itemTable, otherTenant.tenantId, 5);
    await seed(noteTable, otherTenant.tenantId, 2);
    const queries = ["item", "note"].map(countOf);
    expect(await batch(queries, { as: admin })).toEqual([3, 0]);
    expect(await batch(queries, { as: otherTenant })).toEqual([5, 2]);
  });

  test("a body without a usable query list is refused as a whole", async () => {
    const full = Array.from({ length: QUERY_BATCH_MAX_SIZE }, () => countOf("item"));
    const unusable = [
      { queries: [] },
      { queries: [...full, countOf("item")] },
      { queries: "qb:query:item:list" },
      { queries: { type: "qb:query:item:list" } },
      {},
      [],
    ];
    for (const body of unusable) {
      const answer = await send(stack, "POST /api/query-batch", { as: admin, body });
      expect(await refusalOf(answer)).toBe("400 validation_error errors.validation.failed");
    }
    expect(await batch(full, { as: admin })).toEqual(full.map(() => 0));
  });

  test("a personal access token is held to its scope query by query", async () => {
    await seed(itemTable, TENANT, 2);
    const slots = await batch(["item", "note"].map(countOf), { token: PAT_TOKEN });
    expect(slots).toEqual([2, ACCESS_DENIED]);
  });
});
