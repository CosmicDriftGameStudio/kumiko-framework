// Captures a real closed-connection error instead of a hand-built fake —
// the production matcher checks driver-specific codes a fake can't reproduce.

import { isClosedConnectionError } from "@cosmicdrift/kumiko-framework/internal/stack-support";
import type { RawDbClient } from "@cosmicdrift/kumiko-types/db-connection";
import { requireEnv } from "../stack/db.ts";

export function testDatabaseUrl(): string {
  return requireEnv("TEST_DATABASE_URL");
}

type AdminClient = { unsafe(sql: string, params?: readonly unknown[]): Promise<unknown> };

export async function terminateBackendsByApplicationName(
  admin: AdminClient,
  applicationName: string,
): Promise<void> {
  await admin.unsafe(
    "select pg_terminate_backend(pid) from pg_stat_activity where application_name = $1",
    [applicationName],
  );
}

// The backend ends itself inside the running statement, so the driver reports the lost connection
// every time instead of only when a later read hits the short dead-connection window.
export async function captureClosedConnectionError(
  url: string = testDatabaseUrl(),
): Promise<unknown> {
  const pool = new Bun.SQL(url, { max: 1 });
  try {
    await pool.unsafe("select pg_terminate_backend(pg_backend_pid())");
  } catch (err) {
    if (isClosedConnectionError(err)) return err;
    throw err;
  } finally {
    await pool.close({ timeout: 0 });
  }
  throw new Error("captureClosedConnectionError: the terminated connection raised no error.");
}

export type FakePooledClient = RawDbClient & {
  readonly options: { readonly max: number };
  readonly calls: readonly {
    readonly sql: string;
    readonly params: readonly unknown[] | undefined;
  }[];
};

// Pooled (options.max 1, begin without savepoint/release) so unsafeReadRetrying retries it:
// the first reads throw `failures` in order, every later read answers `[row]`.
export function fakePooledClientFailingWith(
  failures: readonly unknown[],
  row: Record<string, unknown>,
): FakePooledClient {
  const remaining = [...failures];
  const calls: { sql: string; params: readonly unknown[] | undefined }[] = [];
  return {
    options: { max: 1 },
    calls,
    unsafe: async (sql, params) => {
      calls.push({ sql, params });
      if (remaining.length > 0) throw remaining.shift();
      return [row];
    },
    begin: () => Promise.reject(new Error("fakePooledClientFailingWith: begin is not used")),
  };
}
