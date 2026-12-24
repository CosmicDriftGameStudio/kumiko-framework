// Transactions of a TenantDb: the own one of runInOwnTransaction, savepoints opened in parallel
// and advisory locks per tenant.

import { describe, expect, test } from "bun:test";
import { waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import type { DbTx } from "@cosmicdrift/kumiko-types/db-connection";
import type { TenantDb } from "@cosmicdrift/kumiko-types/tenant-db-types";
import { createEntity } from "../../engine/index.ts";
import { AccessDeniedError, InternalError } from "../../errors/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import {
  asRawClient,
  runInSavepoint,
  runInSavepointIfSupported,
  transaction,
  unsafeLoggingClosedConnection,
} from "../query.ts";
import {
  runInRowLevelSecurityScope,
  tenantRowLevelSecurityScope,
  withRowLevelSecurityScope,
} from "../row-level-security-scope.ts";
import {
  assertPersonalDataWrite,
  createTenantDb,
  type TenantDbGrants,
  withExecutorManagedWrites,
} from "../tenant-db.ts";
import { tenantDbRunner } from "../tenant-db-runner.ts";
import { runInOwnTransaction } from "../tenant-db-scoped-rebind.ts";
import {
  dbStage,
  labelsIn,
  labelsOf,
  labelTable,
  openTransaction,
  plainText,
  TENANT_LAYERS,
  tenantDbOf,
} from "./db-stage.ts";

const { admin, otherTenant } = TestUsers;
const rows = labelTable("store_tdb_tx_rows");
const personEntity = createEntity({ name: "person", fields: { email: plainText } });
const ownScope = tenantRowLevelSecurityScope(admin.tenantId);
const nothing = async () => undefined;

describe.each(TENANT_LAYERS)("$layer", ({ applicationRole }) => {
  // Every transaction opens on `unscopedDb`: on `db` the system scope would lift the policies.
  const stage = dbStage({ applicationRole, tables: [rows] });
  const ownDb = (grants?: TenantDbGrants) =>
    createTenantDb({ db: stage.unscopedDb, tenantId: admin.tenantId, ...(grants && { grants }) });

  describe("runInOwnTransaction", () => {
    test("commits what it wrote and keeps the tenant filter inside", async () => {
      await tenantDbOf(stage.unscopedDb, otherTenant).insertOne(rows, { label: "foreign" });

      const seen = await runInOwnTransaction(ownDb(), async (tx) => {
        await tx.insertOne(rows, { label: "own", tenantId: otherTenant.tenantId });
        return tx.selectMany(rows);
      });

      expect(seen).toMatchObject([{ label: "own", tenantId: admin.tenantId }]);
      expect(await labelsIn(ownDb(), rows)).toEqual(["own"]);
    });

    test("rolls back its writes when the callback throws", async () => {
      const failing = runInOwnTransaction(ownDb(), async (tx) => {
        await tx.insertOne(rows, { label: "discarded" });
        throw new Error("boom");
      });
      await expect(failing).rejects.toThrow("boom");
      expect(await labelsOf(stage.db, rows)).toEqual([]);
    });

    test("refuses a hand-built TenantDb, a read-only one and one in a transaction", async () => {
      const handBuilt = { tenantId: admin.tenantId, mode: "tenant" } as unknown as TenantDb;
      const readOnly = ownDb({ memberReadOnly: true });

      await expect(runInOwnTransaction(handBuilt, nothing)).rejects.toThrow(InternalError);
      await expect(runInOwnTransaction(readOnly, nothing)).rejects.toThrow(InternalError);
      await expect(
        runInOwnTransaction(ownDb(), (tx) => runInOwnTransaction(tx, nothing)),
      ).rejects.toThrow(InternalError);
    });

    test("refuses a guard proxy without touching its properties", async () => {
      const touched: PropertyKey[] = [];
      const guard = new Proxy(
        {},
        {
          get(_target, property) {
            touched.push(property);
            throw new Error("systemScope guard: property access denied");
          },
        },
      ) as unknown as TenantDb;

      await expect(runInOwnTransaction(guard, nothing)).rejects.toThrow(InternalError);
      expect(touched).toEqual([]);
    });

    test("keeps a personal-data gate that only the runner carries", async () => {
      const gated = ownDb({
        personalDataGate: (_tableName, keys) => {
          if (keys.includes("email")) throw new AccessDeniedError({ message: "blocked" });
        },
        unsafeRaw: { reason: "test: derive runner-bound gate", grants: ["unsafeRaw"] },
      });
      // Like createTenantDb(ctx.db.unsafeRaw(), ...): the new TenantDb declares no gate itself.
      const { tenantId } = admin;
      const runnerBound = createTenantDb({ db: gated.unsafeRawAllTenants(), tenantId });
      const writeEmail = (db: TenantDb) => () =>
        assertPersonalDataWrite(db, "read_people", ["email"], personEntity);

      expect(writeEmail(runnerBound)).toThrow(AccessDeniedError);
      await runInOwnTransaction(runnerBound, async (tx) => {
        expect(writeEmail(tx)).toThrow(AccessDeniedError);
      });
    });
  });

  // Bun.SQL lets savepoints on one transaction overlap; the helpers must run them one at a time
  // while savepoints opened from inside a running one still nest without waiting for it.
  describe("savepoints opened in parallel on one transaction", () => {
    const inOwnScope = (write: (tx: DbTx) => Promise<unknown>) =>
      runInRowLevelSecurityScope(ownScope, () => transaction(stage.unscopedDb, write));
    const scopedOf = (tx: DbTx) => withRowLevelSecurityScope(tx, ownScope);
    const gatedOf = (tx: DbTx) => tenantDbRunner(tenantDbOf(tx, admin));
    const committed = () => labelsOf(stage.db, rows);
    const INSERT = `INSERT INTO "store_tdb_tx_rows" (tenant_id, label) VALUES ($1::uuid, $2)`;

    /** A savepoint body that inserts `label` after a pause, so that savepoints overlap. */
    const inserts = (label: string, pauseSeconds = 0) =>
      async function insertAfterPause(savepoint: unknown): Promise<void> {
        const raw = asRawClient(savepoint);
        await raw.unsafe("SELECT pg_sleep($1)", [pauseSeconds]);
        await raw.unsafe(INSERT, [admin.tenantId, label]);
      };
    const insertsAndFails = (pauseSeconds: number) =>
      async function insertAndFail(savepoint: unknown): Promise<void> {
        await inserts("discarded", pauseSeconds)(savepoint);
        await asRawClient(savepoint).unsafe("SELECT 1 FROM psp_no_such_table");
      };

    test("all commit, whichever handle of the transaction they come through", async () => {
      await inOwnScope((tx) =>
        Promise.all([
          runInSavepoint(tx, inserts("a-tx", 0.08)),
          runInSavepoint(scopedOf(tx), inserts("b-scoped", 0.06)),
          runInSavepointIfSupported(
            withExecutorManagedWrites(gatedOf(tx)),
            inserts("c-capable", 0.04),
          ),
          runInSavepointIfSupported(gatedOf(tx), inserts("d-gated", 0.02)),
          runInSavepoint(tx, inserts("e-tx")),
          runInSavepoint(scopedOf(tx), inserts("f-scoped")),
        ]),
      );
      expect(await committed()).toEqual([
        "a-tx",
        "b-scoped",
        "c-capable",
        "d-gated",
        "e-tx",
        "f-scoped",
      ]);
    });

    test("a failing one rolls back only its own rows", async () => {
      const results = await inOwnScope((tx) =>
        Promise.allSettled([
          runInSavepointIfSupported(tx, inserts("kept-1", 0.03)),
          runInSavepointIfSupported(tx, insertsAndFails(0)),
          runInSavepointIfSupported(tx, inserts("kept-2", 0.01)),
        ]),
      );
      expect(results).toMatchObject([
        { status: "fulfilled" },
        { status: "rejected" },
        { status: "fulfilled" },
      ]);
      expect(await committed()).toEqual(["kept-1", "kept-2"]);
    });

    test("a plain statement waits for the open one and survives its rollback", async () => {
      await inOwnScope((tx) =>
        Promise.all([
          runInSavepointIfSupported(gatedOf(tx), insertsAndFails(0.05)).catch(() => undefined),
          unsafeLoggingClosedConnection(gatedOf(tx), INSERT, [admin.tenantId, "audit"], {
            operation: "test insert",
          }),
        ]),
      );
      expect(await committed()).toEqual(["audit"]);
    });

    test("one opened inside another nests, also through the outer handle", async () => {
      await inOwnScope((tx) =>
        Promise.all([
          runInSavepoint(tx, async (outer) => {
            await inserts("outer", 0.02)(outer);
            await Promise.all([
              runInSavepoint(outer, inserts("inner-on-sp", 0.02)),
              runInSavepoint(tx, inserts("inner-on-tx")),
            ]);
          }),
          runInSavepoint(tx, inserts("sibling")),
          runInSavepoint(scopedOf(tx), inserts("sibling-scoped")),
        ]),
      );
      expect(await committed()).toEqual([
        "inner-on-sp",
        "inner-on-tx",
        "outer",
        "sibling",
        "sibling-scoped",
      ]);
    });

    test("one opened by a background task after its parent ended queues as a sibling", async () => {
      const parentEnded = Promise.withResolvers<void>();
      let background: Promise<void> = Promise.resolve();
      await inOwnScope(async (tx) => {
        await runInSavepoint(tx, async () => {
          background = parentEnded.promise.then(() =>
            runInSavepoint(tx, inserts("background", 0.05)),
          );
        });
        parentEnded.resolve();
        await Promise.all([background, runInSavepoint(tx, inserts("sibling", 0.02))]);
      });
      expect(await committed()).toEqual(["background", "sibling"]);
    });
  });

  describe("advisory locks", () => {
    const NAMESPACE = 0x74657374;
    const KEY = "shared-key";
    const ownKey = `${admin.tenantId}:${KEY}`;

    /** Whether another connection finds the lock of each tenant on KEY taken. */
    async function heldLocks() {
      const [held] = await asRawClient(stage.unscopedDb).unsafe(
        `SELECT NOT pg_try_advisory_xact_lock($1, hashtext($2)) AS own,
          NOT pg_try_advisory_xact_lock($1, hashtext($3)) AS foreign`,
        [NAMESPACE, ownKey, `${otherTenant.tenantId}:${KEY}`],
      );
      return held;
    }
    const lockOf = (user: typeof admin) => (tx: DbTx) =>
      tenantDbOf(tx, user).advisoryXactLock(NAMESPACE, KEY);

    test("the key is locked per tenant until the commit", async () => {
      const holder = await openTransaction(stage.unscopedDb, lockOf(admin));
      expect(await heldLocks()).toEqual({ own: true, foreign: false });

      // Resolves instead of queueing behind the lock of the other tenant.
      await transaction(stage.unscopedDb, lockOf(otherTenant));

      await holder.release();
      expect(await heldLocks()).toEqual({ own: false, foreign: false });
    });

    test("a second transaction of the same tenant waits for the commit of the first", async () => {
      const holder = await openTransaction(stage.unscopedDb, lockOf(admin));
      const acquired: string[] = [];
      const second = transaction(stage.unscopedDb, async (tx) => {
        await lockOf(admin)(tx);
        acquired.push("second");
      });

      await waitFor(async () => {
        const waiting = await asRawClient(stage.unscopedDb).unsafe(
          `SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND NOT granted
            AND classid = $1::oid AND objid = hashtext($2)::oid`,
          [NAMESPACE, ownKey],
        );
        return waiting.length > 0;
      });
      expect(acquired).toEqual([]);

      await Promise.all([holder.release(), second]);
      expect(acquired).toEqual(["second"]);
    });

    test("advisoryXactLockByKey locks the verbatim key, whatever the handle's tenant", async () => {
      const holder = await openTransaction(stage.unscopedDb, (tx) =>
        tenantDbOf(tx, otherTenant).advisoryXactLockByKey(NAMESPACE, ownKey),
      );
      expect(await heldLocks()).toEqual({ own: true, foreign: false });

      await holder.release();
      expect(await heldLocks()).toEqual({ own: false, foreign: false });
    });
  });
});
