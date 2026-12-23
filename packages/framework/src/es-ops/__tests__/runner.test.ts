// Unit tests for the runner. Heavy lifting (Tx, applied-set-diff,
// dispatcher-call) is tested against Postgres in the integration test.
// These tests cover only pure-logic paths that do not need a real DB.

import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runPendingSeedMigrations } from "../runner.ts";

async function withSeedsDir(
  files: readonly { name: string; content: string }[],
  run: (dir: string) => Promise<void>,
): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "es-ops-test-"));
  try {
    for (const f of files) writeFileSync(join(dir, f.name), f.content);
    await run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Minimal DB-Stub — Runner uses bun-db helpers (selectMany, insertOne) +
// asRawClient(tx).unsafe(...) for the advisory lock + re-check + insert.
// Returns parsed rows based on the SQL text shape:
//   SELECT * FROM "kumiko_es_operations" ...  → applied-set rows
//   SELECT pg_advisory_xact_lock(...)         → ignored
//   SELECT 1 FROM "kumiko_es_operations" ...  → empty (= not applied)
//   INSERT INTO "kumiko_es_operations" ...    → record + add to applied
function makeStubDb(initialApplied: readonly string[] = []) {
  const inserts: Array<Record<string, unknown>> = [];
  const applied = new Set(initialApplied);
  const unsafe = async (
    sqlText: string,
    params?: readonly unknown[],
  ): Promise<readonly unknown[]> => {
    if (/SELECT \* FROM "kumiko_es_operations"/.test(sqlText)) {
      return Array.from(applied).map((id) => ({
        id,
        operationType: "seed-migration",
      }));
    }
    if (/INSERT INTO "kumiko_es_operations"/.test(sqlText)) {
      const id = String(params?.[0]);
      inserts.push({ id });
      applied.add(id);
      return [{ id }];
    }
    // pg_advisory_xact_lock + re-check both yield empty → "not applied, run".
    return [];
  };
  const db = {
    unsafe,
    begin: async (cb: (tx: unknown) => Promise<unknown>) => cb(db),
    transaction: async (cb: (tx: unknown) => Promise<void>) => {
      await cb(db);
    },
  };
  return { db, inserts, applied };
}

const runSeeds = (db: ReturnType<typeof makeStubDb>["db"], seedsDir: string) =>
  runPendingSeedMigrations({
    db: db as never,
    seedsDir,
    appliedBy: "boot",
    createContext: () => ({}) as never,
    logger: () => {},
  });

describe("runPendingSeedMigrations", () => {
  test("no seeds dir → no-op", async () => {
    const result = await runSeeds(makeStubDb().db, "/path/does/not/exist");
    expect(result.appliedIds).toEqual([]);
    expect(result.skippedIds).toEqual([]);
  });

  test("listSeedFiles: filtert non-seed Files raus, sortiert chronologisch", async () => {
    const files = [
      { name: "2026-05-20-fix-roles.ts", content: makeSeedFile("fix-roles") },
      { name: "2026-05-19-init.ts", content: makeSeedFile("init") },
      { name: "_helper.ts", content: makeSeedFile("helper") }, // _-prefix → skip
      { name: "README.md", content: "" }, // .md → skip
      { name: ".hidden.ts", content: "" }, // dot-prefix → skip
    ];
    await withSeedsDir(files, async (dir) => {
      const result = await runSeeds(makeStubDb().db, dir);
      expect(result.appliedIds).toEqual(["2026-05-19-init", "2026-05-20-fix-roles"]);
    });
  });

  test("skippable + env-flag → skip without run", async () => {
    const content = makeSeedFile("skip-me", { skippable: true });
    await withSeedsDir([{ name: "2026-05-20-skip-me.ts", content }], async (dir) => {
      const envKey = "KUMIKO_SKIP_ES_OPS_2026_05_20_SKIP_ME";
      process.env[envKey] = "1";
      try {
        const { db, inserts } = makeStubDb();
        const result = await runSeeds(db, dir);
        expect(result.appliedIds).toEqual([]);
        expect(result.skippedIds).toEqual(["2026-05-20-skip-me"]);
        // No marker is written, so it would run on the next boot without the flag.
        expect(inserts).toHaveLength(0);
      } finally {
        delete process.env[envKey];
      }
    });
  });

  test("already-applied seed is skipped", async () => {
    const files = [
      { name: "2026-05-19-init.ts", content: makeSeedFile("init") },
      { name: "2026-05-20-new.ts", content: makeSeedFile("new") },
    ];
    await withSeedsDir(files, async (dir) => {
      const { db, inserts } = makeStubDb(["2026-05-19-init"]);
      const result = await runSeeds(db, dir);
      expect(result.appliedIds).toEqual(["2026-05-20-new"]);
      expect(inserts).toHaveLength(1);
      expect(inserts[0]?.["id"]).toBe("2026-05-20-new");
    });
  });

  test("seed file without a default export → clear error", async () => {
    const files = [{ name: "2026-05-20-broken.ts", content: "export const notDefault = {};" }];
    await withSeedsDir(files, async (dir) => {
      await expect(runSeeds(makeStubDb().db, dir)).rejects.toThrow(
        /must export a SeedMigration as default/,
      );
    });
  });

  test("seed.run throws → abort + no marker", async () => {
    const files = [
      { name: "2026-05-20-good.ts", content: makeSeedFile("good") },
      { name: "2026-05-21-fails.ts", content: makeSeedFile("fails", { fail: true }) },
      { name: "2026-05-22-never.ts", content: makeSeedFile("never") },
    ];
    await withSeedsDir(files, async (dir) => {
      const { db, inserts } = makeStubDb();
      await expect(runSeeds(db, dir)).rejects.toThrow();
      // good ran, fails threw, and never was never attempted.
      expect(inserts.map((r) => r["id"])).toEqual(["2026-05-20-good"]);
    });
  });
});

// --- Test-Helpers -----------------------------------------------------------

function makeSeedFile(
  description: string,
  options: { skippable?: boolean; fail?: boolean } = {},
): string {
  return `
export default {
  description: ${JSON.stringify(description)},
  ${options.skippable ? "skippable: true," : ""}
  run: async () => {
    ${options.fail ? "throw new Error('intentional fail');" : ""}
  },
};
`;
}
