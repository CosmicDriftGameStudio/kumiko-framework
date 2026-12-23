// The member read runs in a savepoint that is always discarded; it must hand back the callback's
// value (including undefined), keep writes out, and leave the outer tx writable.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { createTestDb, type TestDb } from "@cosmicdrift/kumiko-testing/stack";
import type { DbTx } from "../../db/connection.ts";
import { asRawClient } from "../../db/query.ts";
import {
  activeRowLevelSecurityScope,
  runInRowLevelSecurityScope,
  tenantRowLevelSecurityScope,
} from "../../db/row-level-security-scope.ts";
import { MemberReadTimeoutError } from "../../errors/classes.ts";
import { AccessDeniedError } from "../../errors/index.ts";
import { testTenantId } from "../../seeding/seed-users.ts";
import type { DispatchContext } from "../dispatch-context.ts";
import { runInMemberReadOnlyTransaction } from "../member-read-only-transaction.ts";

let testDb: TestDb;
beforeAll(async () => {
  testDb = await createTestDb();
  await asRawClient(testDb.db).unsafe("CREATE TABLE member_ro_probe (id integer PRIMARY KEY)");
});
afterAll(() => testDb.cleanup());

const dispatchContext = (memberReadTimeoutMs = 10_000): DispatchContext =>
  // @cast-boundary test-fixture — the read-only runner only reads appContext.db and memberReadTimeoutMs from the dispatch context
  ({ appContext: { db: testDb.db }, memberReadTimeoutMs }) as unknown as DispatchContext;

type Read<T> = (tx: DbTx) => Promise<T>;
const onPool = <T>(read: Read<T>, timeoutMs?: number) =>
  runInMemberReadOnlyTransaction(dispatchContext(timeoutMs), undefined, read);
const inOuterTx = <T>(read: Read<T>, timeoutMs?: number) =>
  testDb.db.begin((outer: DbTx) =>
    runInMemberReadOnlyTransaction(dispatchContext(timeoutMs), outer, read),
  );
const insertProbe = (tx: DbTx) =>
  asRawClient(tx).unsafe("INSERT INTO member_ro_probe (id) VALUES (1)");
const probes = () => asRawClient(testDb.db).unsafe("SELECT id FROM member_ro_probe");

test("the callback's value is returned, undefined included", async () => {
  const [row] = await onPool((tx) => asRawClient(tx).unsafe<{ n: number }>("SELECT 7 AS n"));
  expect(row?.n).toBe(7);
  expect(await onPool(async () => undefined)).toBeUndefined();
});

test("a write inside the member read is denied and nothing persists", async () => {
  await expect(onPool(insertProbe)).rejects.toBeInstanceOf(AccessDeniedError);
  expect(await probes()).toHaveLength(0);
});

test("the outer tx stays writable and is not time-limited afterwards", async () => {
  await testDb.db.begin(async (outer: DbTx) => {
    const read = runInMemberReadOnlyTransaction(dispatchContext(50), outer, async () => 42);
    expect(await read).toBe(42);
    const [row] = await asRawClient(outer).unsafe<{ setting: string }>(
      "SELECT current_setting('statement_timeout') AS setting",
    );
    expect(row?.setting).toEqual(expect.any(String));
    expect(row?.setting).not.toBe("50ms");
    await insertProbe(outer);
  });
  expect(await probes()).toHaveLength(1);
});

test.each([
  ["on the pool", onPool],
  ["in an outer tx", inOuterTx],
])("%s the callback keeps the caller's scope and a slow read times out", async (_path, run) => {
  const scope = tenantRowLevelSecurityScope(testTenantId(1));
  const seen = await runInRowLevelSecurityScope(scope, () =>
    run(async () => activeRowLevelSecurityScope()),
  );
  expect(seen).toEqual(scope);

  const attempt = run((tx) => asRawClient(tx).unsafe("SELECT pg_sleep(2)"), 50);
  await expect(attempt).rejects.toBeInstanceOf(MemberReadTimeoutError);
  await expect(attempt).rejects.toMatchObject({ code: "member_read_timeout" });
});
