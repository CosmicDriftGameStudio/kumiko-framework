import { afterAll, beforeAll } from "bun:test";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  resetBlindIndexKeyForTests,
  resetPiiSubjectKmsForTests,
  testDatabaseUrl,
  withEnvForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { applicationRoleUrlOf, createTestDb, type TestDb } from "@cosmicdrift/kumiko-testing/stack";
import { runCli } from "../index";

/** Runs one command in-process. Like a finished process, it leaves no key service behind. */
export async function runKumiko(cwd: string, argv: readonly string[]) {
  const logs: string[] = [];
  const errors: string[] = [];
  const out = { log: (line: string) => logs.push(line), err: (line: string) => errors.push(line) };
  try {
    const code = await runCli({ argv, cwd, out });
    return {
      code,
      logs: logs.join("\n"),
      errors: errors.join("\n"),
      output: [...logs, ...errors].join("\n"),
    };
  } finally {
    resetPiiSubjectKmsForTests();
    resetBlindIndexKeyForTests();
  }
}

/** A directory of its own for the enclosing file or describe block. */
export function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), "kumiko-cli-"));
  afterAll(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

type AppFixture =
  "projection-app" | "waitlist-app" | "backfill-pii-app" | "backfill-pii-missing-dependency-app";

/** An app directory whose kumiko.config.ts is `fixtures/<fixture>.ts`. */
export function appDirectory(fixture: AppFixture): string {
  const directory = temporaryDirectory();
  const source = JSON.stringify(join(import.meta.dir, "fixtures", `${fixture}.ts`));
  writeFileSync(join(directory, "kumiko.config.ts"), `export { default } from ${source};\n`);
  return directory;
}

type AppOnDatabaseOptions = {
  /** The database belongs to the non-bypass application role with row level security on. */
  readonly applicationRole?: boolean;
  readonly prepare?: (db: TestDb["db"]) => Promise<void>;
};

/** An app with a database of its own. The env names that database and complete subject keys. */
export function appOnDatabase(fixture: AppFixture, options: AppOnDatabaseOptions = {}) {
  const { applicationRole = false, prepare } = options;
  const directory = appDirectory(fixture);
  const settings: Record<string, string> = {};
  let testDb: TestDb | undefined;

  beforeAll(async () => {
    testDb = await createTestDb({ applicationRole });
    const url = new URL(testDatabaseUrl());
    url.pathname = `/${testDb.dbName}`;
    settings["DATABASE_URL"] = applicationRole
      ? applicationRoleUrlOf(testDatabaseUrl(), testDb.dbName)
      : url.toString();
    // Its schema is created lazily, so the test database stands in for the dedicated cluster.
    settings["SUBJECT_KEYS_DATABASE_URL"] = url.toString();
    settings["PLATFORM_KEK"] = randomBytes(32).toString("base64");
    settings["KUMIKO_BLIND_INDEX_KEY"] = randomBytes(32).toString("base64");
    await prepare?.(testDb.db);
  });
  // Reads the settings in its own beforeAll, after the one above has filled them.
  withEnvForSuite(settings);
  afterAll(() => testDb?.cleanup());

  return {
    run: (...argv: readonly string[]) => runKumiko(directory, argv),
    get db(): TestDb["db"] {
      if (!testDb) throw new Error("the test database is read before it has started");
      return testDb.db;
    },
  };
}
