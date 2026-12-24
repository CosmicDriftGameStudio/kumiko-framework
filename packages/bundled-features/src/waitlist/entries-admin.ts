import type { TenantDb } from "@cosmicdrift/kumiko-framework/db";
import { collectErasureFailure, throwIfErasureFailed } from "../shared/index.ts";
import { platformActor, waitlistExecutor } from "./lib.ts";

const PAGE_SIZE = 200;

export type WaitlistRow = Record<string, unknown>;

// Pages by offset on a stable sort; the list is small (a marketing waitlist) and
// the callers hold the whole result anyway.
export async function listAllWaitlistRows(db: TenantDb): Promise<readonly WaitlistRow[]> {
  const rows: WaitlistRow[] = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const page = await waitlistExecutor.list(
      { sort: "submittedAt", sortDirection: "asc", limit: PAGE_SIZE, offset },
      platformActor(),
      db,
    );
    rows.push(...page.rows);
    if (page.rows.length < PAGE_SIZE) return rows;
  }
}

// Same erasure as the user-data delete hook: the forgotten-keys consumer shreds the keys once
// the forgets are committed, so a thrown failure rolls everything back.
export async function purgeWaitlistRows(db: TenantDb, rows: readonly WaitlistRow[]): Promise<void> {
  const failures: string[] = [];
  for (const row of rows) {
    const id = row["id"];
    if (typeof id !== "string") continue;
    const forgotten = await waitlistExecutor.forget({ id }, platformActor(), db);
    collectErasureFailure(forgotten, "waitlistEntry", id, failures);
  }
  throwIfErasureFailed(failures);
}
