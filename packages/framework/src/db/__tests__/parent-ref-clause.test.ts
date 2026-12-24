import { describe, expect, test } from "bun:test";
import type { EntityDefinition } from "@cosmicdrift/kumiko-types/fields";
import { createEntity } from "../../engine/factories.ts";
import { combineClauses, from } from "../../engine/ownership.ts";
import { SYSTEM_TENANT_ID } from "../../engine/types/identifiers.ts";
import { buildParentRefClause, buildParentRefGate } from "../parent-ref-clause.ts";
import { buildEntityTable, declareSystemRowsReadable } from "../table-builder.ts";
import { CLAUSE_TENANT, clauseDb, clauseUser, requiredText, sqlOf } from "./unit-stage.ts";

type Hosts = Record<string, EntityDefinition>;
type HostKey = "access" | "softDelete" | "idType" | "parentRef";
type HostOptions = Partial<Pick<EntityDefinition, HostKey>>;
type GlobalHostOptions = Partial<Pick<EntityDefinition, "access" | "systemRowsReadable">>;
type ParentVisibility = NonNullable<Parameters<typeof buildParentRefClause>[5]>;
type GateOptions = Parameters<typeof buildParentRefClause>[6];

const user = clauseUser("TenantMember");

const joinEntity = createEntity({
  name: "test-join",
  table: "read_test_joins",
  fields: { entityType: requiredText, entityId: requiredText },
  parentRef: {
    entityTypeField: "entityType",
    entityIdField: "entityId",
    allowedTypes: ["host", "other", "third", "dropped", "kept", "global-host"],
  },
});
const joinTable = buildEntityTable(joinEntity);

function hostEntity(options: HostOptions = {}) {
  return createEntity({
    name: "host",
    table: "read_test_hosts",
    fields: { ownerId: requiredText, entityType: requiredText, entityId: requiredText },
    ...options,
  });
}
const ownedBy = (column: string) =>
  hostEntity({ access: { read: { TenantMember: from("user:id", column) } } });

function globalHostEntity(options: GlobalHostOptions = {}) {
  return createEntity({
    name: "reference-host",
    table: "read_test_global_hosts",
    tenancy: "global",
    fields: { ownerId: requiredText },
    ...options,
  });
}

function clauseFor(
  hosts: Hosts,
  options: GateOptions = {},
  visibility: Partial<ParentVisibility> = {},
  mode: "tenant" | "system" = "tenant",
) {
  return buildParentRefClause(
    joinEntity,
    joinTable,
    "read_test_joins",
    user,
    clauseDb(mode),
    { entities: new Map(Object.entries(hosts)), ...visibility },
    options,
  );
}

const branchesOf = (sqlText: string) => sqlText.split(" OR ");

describe("buildParentRefClause", () => {
  test("an entity without parentRef is not gated", () => {
    const plain = createEntity({ name: "plain", table: "read_plain", fields: { a: requiredText } });
    const table = buildEntityTable(plain);
    const option = { entities: new Map([["host", hostEntity()]]) };
    const db = clauseDb("tenant");
    const clause = buildParentRefClause(plain, table, "read_plain", user, db, option, {});
    expect(clause.kind).toBe("pass");
  });

  test("a raw executor call without the registry option stays ungated", () => {
    const db = clauseDb("tenant");
    const table = "read_test_joins";
    const clause = buildParentRefClause(joinEntity, joinTable, table, user, db, undefined, {});
    expect(clause.kind).toBe("pass");
  });

  test.each<[string, Hosts]>([
    ["no candidate at all", {}],
    ["only a candidate whose read-ownership can never match", { host: ownedBy("notAColumn") }],
    ["only a serial-id candidate (no event read path)", { host: hostEntity({ idType: "serial" }) }],
    [
      "only a candidate that is itself a join row (no recursive gating)",
      {
        host: hostEntity({
          parentRef: {
            entityTypeField: "entityType",
            entityIdField: "entityId",
            allowedTypes: ["x"],
          },
        }),
      },
    ],
  ])("%s denies every row", (_name, hosts) => {
    expect(clauseFor(hosts).kind).toBe("empty");
  });

  test("narrowTypes restricts the OR-chain to the named hosts", () => {
    const hosts = { host: hostEntity(), other: hostEntity(), third: hostEntity() };
    const all = sqlOf(clauseFor(hosts));
    const narrowed = sqlOf(clauseFor(hosts, { narrowTypes: new Set(["other"]) }));
    expect(branchesOf(all.sqlText)).toHaveLength(3);
    expect(branchesOf(narrowed.sqlText)).toHaveLength(1);
    expect(narrowed.params).toContain("other");
    expect(narrowed.params).not.toContain("host");
  });

  test("a registered entity missing from allowedTypes gets no branch", () => {
    const clause = sqlOf(clauseFor({ host: hostEntity(), unlisted: hostEntity() }));
    expect(branchesOf(clause.sqlText)).toHaveLength(1);
    expect(clause.params).toContain("host");
    expect(clause.params).not.toContain("unlisted");
  });

  test("the host's soft-delete filter applies by default and lifts under includeDeleted", () => {
    const hosts = { host: hostEntity({ softDelete: true }) };
    expect(sqlOf(clauseFor(hosts)).sqlText).toContain('"is_deleted" = FALSE');
    expect(sqlOf(clauseFor(hosts, { includeDeleted: true })).sqlText).not.toContain("is_deleted");
  });

  test("a shape guard matches the host id, so a foreign id form cannot raise 22P02", () => {
    const clause = sqlOf(clauseFor({ host: hostEntity() }));
    expect(clause.sqlText).toContain("CASE WHEN");
    expect(clause.sqlText).toContain("::uuid");
    // Bound, never inlined: shiftParams would rewrite a literal carrying `$` on combine.
    expect(clause.params[0]).toBe("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$");
    expect(clause.sqlText).not.toContain("[0-9a-f]");
  });

  test("the tenant predicate is bound once and reused across branches", () => {
    const clause = sqlOf(clauseFor({ host: hostEntity(), other: hostEntity() }));
    expect(clause.params.filter((param) => param === CLAUSE_TENANT)).toHaveLength(1);
    // uuid shape + 2 tenant params + one host-name param per branch.
    expect(clause.params).toHaveLength(5);
  });

  test("a system-mode db drops the tenant predicate, mirroring list()", () => {
    const clause = sqlOf(clauseFor({ host: hostEntity() }, {}, {}, "system"));
    expect(clause.sqlText).not.toContain("tenant_id");
    expect(clause.params).not.toContain(CLAUSE_TENANT);
  });

  test("a dropped branch reserves no placeholder: every $N still binds its own value", () => {
    const hosts = { dropped: ownedBy("notAColumn"), kept: ownedBy("ownerId") };
    const clause = sqlOf(clauseFor(hosts));

    const indices = [...clause.sqlText.matchAll(/\$(\d+)/g)].map((match) => Number(match[1]));
    expect(Math.max(...indices)).toBeLessThanOrEqual(clause.params.length);
    expect(Math.min(...indices)).toBeGreaterThanOrEqual(1);

    const keptSlot = clause.params.indexOf("kept") + 1;
    expect(keptSlot).toBeGreaterThan(0);
    expect(clause.sqlText).toContain(`"entity_type" = $${keptSlot}`);
    expect(clause.params).toContain(user.id);
    expect(clause.params).not.toContain("dropped");
  });
});

describe("combineClauses", () => {
  const empty = { kind: "empty" } as const;
  const pass = { kind: "pass" } as const;
  const sqlA = { kind: "sql", sqlText: '"a" = $1', params: ["av"] } as const;
  const sqlB = { kind: "sql", sqlText: '"b" = $1 OR "c" = $2', params: ["bv", "cv"] } as const;

  test("empty on either side denies", () => {
    expect(combineClauses(empty, sqlA).kind).toBe("empty");
    expect(combineClauses(sqlA, empty).kind).toBe("empty");
  });

  test("pass is neutral", () => {
    expect(combineClauses(pass, sqlA)).toEqual(sqlA);
    expect(combineClauses(sqlA, pass)).toEqual(sqlA);
    expect(combineClauses(pass, pass).kind).toBe("pass");
  });

  test("the second clause's placeholders are shifted past the first's params", () => {
    const combined = sqlOf(combineClauses(sqlA, sqlB));
    expect(combined.sqlText).toBe('("a" = $1 AND "b" = $2 OR "c" = $3)');
    expect(combined.params).toEqual(["av", "bv", "cv"]);
  });
});

describe("buildParentRefClause on a global host", () => {
  const globalHost = globalHostEntity();
  const readableHost = globalHostEntity({ systemRowsReadable: true });
  const HOST_ID = "33333333-3333-4333-8333-333333333333";
  const globalHostIds = new Map([["global-host", [HOST_ID]]]);
  // Reference data is classified on the registry table, not on the entity.
  const registryTable = buildEntityTable(globalHost);
  declareSystemRowsReadable(registryTable);

  test("a tenant-scoped statement without resolved host ids leaves the global host arm out", () => {
    expect(clauseFor({ "global-host": globalHost })).toEqual({ kind: "empty" });
  });

  test("resolved host ids replace the EXISTS, and no unused shared parameter is bound", () => {
    expect(clauseFor({ "global-host": globalHost }, {}, { globalHostIds })).toEqual({
      kind: "sql",
      sqlText:
        '(("read_test_joins"."entity_type" = $1 AND "read_test_joins"."entity_id"::text = ANY($2::text[])))',
      params: ["global-host", [HOST_ID]],
    });
  });

  test.each<[string, "tenant" | "system", EntityDefinition, Partial<ParentVisibility>]>([
    ["in a system-mode statement", "system", globalHost, {}],
    ["when marked systemRowsReadable", "tenant", readableHost, {}],
    [
      "when only its registry table is classified (reference data)",
      "tenant",
      globalHost,
      { resolveTable: () => registryTable },
    ],
  ])("a global host keeps its EXISTS arm %s", (_name, mode, host, visibility) => {
    const { sqlText } = sqlOf(clauseFor({ "global-host": host }, {}, visibility, mode));
    expect(sqlText).toContain('EXISTS (SELECT 1 FROM "read_test_global_hosts"');
  });

  const whereHost = globalHostEntity({
    access: {
      read: {
        TenantMember: {
          kind: "where",
          where: (_user, ctx) => ({
            sqlText: `${ctx.tableName}.owner_id = $${ctx.paramStart}`,
            params: ["x"],
          }),
        },
      },
    },
  });

  test.each<[string, EntityDefinition, "empty" | "sql"]>([
    ["skips a host whose access.read is a where-rule", whereHost, "empty"],
    ["skips a readable host", readableHost, "empty"],
    ["covers a plain global host", globalHost, "sql"],
  ])("the host check %s", (_name, host, kind) => {
    const clause = buildParentRefGate(
      joinEntity,
      joinTable,
      "read_test_joins",
      user,
      clauseDb("tenant"),
      { entities: new Map([["global-host", host]]) },
      {},
      "globalHostsOnly",
    );
    expect(clause.kind).toBe(kind);
  });

  test("a tenant host next to a resolved global host binds the shared params itself", () => {
    const hosts = { "global-host": globalHost, host: hostEntity() };
    const clause = sqlOf(clauseFor(hosts, {}, { globalHostIds }));
    expect(clause.params.slice(0, 2)).toEqual(["global-host", [HOST_ID]]);
    expect(clause.params.slice(3, 5)).toEqual([CLAUSE_TENANT, SYSTEM_TENANT_ID]);
    expect(clause.params.at(-1)).toBe("host");
    expect(clause.sqlText).toContain('EXISTS (SELECT 1 FROM "read_test_hosts"');
  });
});
