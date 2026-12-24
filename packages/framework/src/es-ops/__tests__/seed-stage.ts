// The seed runner is boot-time code without an HTTP route, so the tests call it directly.

import { afterEach, beforeAll, beforeEach } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  emptyStackBeforeEachTest,
  resetTestTables,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { DbRunner } from "../../db/connection.ts";
import { selectMany } from "../../db/query.ts";
import type { FeatureDefinition } from "../../engine/index.ts";
import { createSeedMigrationContext } from "../context.ts";
import { createEsOperationsTable, esOperationsTable } from "../operations-schema.ts";
import { runPendingSeedMigrations } from "../runner.ts";

type RunOptions = Parameters<typeof runPendingSeedMigrations>[0];

/** A booting app with `feature`: an empty database and an empty seeds directory for each test. */
export function seedingApp(feature: FeatureDefinition) {
  const stack = setupTestStackForSuite(() => ({ features: [feature] }));
  let seedsDir: string;

  beforeAll(() => createEsOperationsTable(stack.db));
  emptyStackBeforeEachTest(stack);
  beforeEach(async () => {
    await resetTestTables(stack.db, [esOperationsTable]);
    seedsDir = mkdtempSync(join(tmpdir(), "es-ops-"));
  });
  afterEach(() => rmSync(seedsDir, { recursive: true, force: true }));

  const contextOn = (dbRunner: DbRunner) =>
    createSeedMigrationContext({ dispatcher: stack.dispatcher, dbRunner });

  return {
    stack,
    contextOn,

    /** A path in the seeds directory of this test. */
    seedsPath: (name: string) => join(seedsDir, name),

    /** Writes the seed `id`; `run` is the source of its run function. */
    seed(id: string, run: string, { skippable = false, imports = "" } = {}): void {
      const fields = `description: "${id}", skippable: ${skippable}, run: ${run}`;
      writeFileSync(join(seedsDir, `${id}.ts`), `${imports}\nexport default { ${fields} };`);
    },

    /** One boot: runs the pending seeds. */
    boot: (overrides: Partial<RunOptions> = {}) =>
      runPendingSeedMigrations({
        db: stack.db,
        seedsDir,
        appliedBy: "boot",
        registry: stack.registry,
        createContext: contextOn,
        logger: () => {},
        ...overrides,
      }),

    async markerIds(): Promise<string[]> {
      return (await selectMany<{ id: string }>(stack.db, esOperationsTable)).map(({ id }) => id);
    },
  };
}
