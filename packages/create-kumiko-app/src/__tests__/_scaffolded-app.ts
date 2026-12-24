import { afterAll, beforeAll, expect } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { runCreate } from "../index";

// Fixtures live under __tests__/.tmp-fixtures/ (gitignored) so Bun's node_modules walk-up from the
// generated files still finds the repo's hoisted @cosmicdrift/* symlinks; a system tmpdir sits
// outside the workspace and can't resolve them.
const FIXTURE_ROOT = join(import.meta.dir, ".tmp-fixtures");
const APP_NAME = "boot-fixture";

/** Complete env of a generated app whose database and Redis nobody answers. */
export const UNREACHABLE_SERVICES_ENV = {
  JWT_SECRET: "a".repeat(32),
  KUMIKO_SECRETS_MASTER_KEY_V1: Buffer.alloc(32, 7).toString("base64"),
  DATABASE_URL: "postgres://dummy:dummy@127.0.0.1:1/dummy",
  REDIS_URL: "redis://127.0.0.1:1",
} as const;

/** Scaffolds one `--yes` app for the surrounding describe and removes it afterwards. */
export function scaffoldForDescribe(): { readonly appDir: string } {
  let fixtureDir = "";

  beforeAll(async () => {
    mkdirSync(FIXTURE_ROOT, { recursive: true });
    fixtureDir = mkdtempSync(join(FIXTURE_ROOT, "boot-"));
    expect(await runCreate({ name: APP_NAME, yes: true, cwd: fixtureDir, log: () => {} })).toBe(0);
  });

  afterAll(() => {
    if (fixtureDir) rmSync(fixtureDir, { recursive: true, force: true });
  });

  return {
    get appDir() {
      return join(fixtureDir, APP_NAME);
    },
  };
}
