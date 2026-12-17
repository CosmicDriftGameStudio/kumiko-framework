import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runUpgradeCli } from "@cosmicdrift/kumiko-framework/upgrade-cli";
import { migrationDmlAffectsMessage } from "../guard-migration-dml";

const REAL_REPO_ROOT = join(import.meta.dir, "../../../..");
const INSTALLED = "0.429.0";
// Same needles as the published entry: the text ones alone never match a quoted, multi-line statement.
const ENTRY = {
  version: "0.428.0",
  title: "New Migration-DML Guard",
  affects: ["migration-dml", "INSERT INTO read_", "UPDATE read_"],
};

type MarkerFile = {
  readonly pendingManual?: readonly { title: string }[];
  readonly resolvedManual?: readonly { title: string; resolution: string }[];
};

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  dirs.length = 0;
});

function appWith(files: Record<string, string>): string {
  const cwd = mkdtempSync(join(tmpdir(), "kumiko-migration-dml-affects-"));
  dirs.push(cwd);
  const all: Record<string, string> = {
    "packages/bundled-features/package.json": JSON.stringify({ version: INSTALLED }),
    "packages/framework/src/changes.json": JSON.stringify([
      { ...ENTRY, type: "breaking", migration: "freeze the baseline" },
    ]),
    "app.ts": "export const unrelated = 1;\n",
    ...files,
  };
  for (const [relPath, content] of Object.entries(all)) {
    mkdirSync(join(cwd, relPath, ".."), { recursive: true });
    writeFileSync(join(cwd, relPath), content, "utf-8");
  }
  Bun.spawnSync(["git", "init", "-q"], { cwd });
  return cwd;
}

async function apply(
  cwd: string,
  withDetector = true,
): Promise<{ marker: MarkerFile; log: string }> {
  const lines: string[] = [];
  const exit = await runUpgradeCli(
    ["--from", "0.427.0", "--apply"],
    cwd,
    { log: (line) => lines.push(line), err: () => {} },
    {
      repoRoot: REAL_REPO_ROOT,
      affectsDetectors: withDetector
        ? new Map([["migration-dml", migrationDmlAffectsMessage]])
        : new Map(),
    },
  );
  expect(exit).toBe(0);
  const marker = JSON.parse(
    readFileSync(join(cwd, ".kumiko/upgrade-state.json"), "utf-8"),
  ) as MarkerFile;
  return { marker, log: lines.join("\n") };
}

describe("upgrade entry for the Migration-DML Guard uses the guard's rule", () => {
  test("a quoted, multi-line INSERT into a read_ table keeps the entry open and names the baseline command", async () => {
    const cwd = appWith({
      "kumiko/migrations/0001_seed.sql":
        'INSERT INTO "read_x" (id, name)\nSELECT id, name FROM src;\n',
    });
    const { marker, log } = await apply(cwd);
    expect(marker.pendingManual?.map((entry) => entry.title)).toEqual([ENTRY.title]);
    expect(marker.resolvedManual ?? []).toEqual([]);
    expect(log).toContain('kumiko-guards guards --write-baseline --guard="Migration-DML Guard"');
  });

  test("without such a migration the entry is not-applicable", async () => {
    const cwd = appWith({
      "kumiko/migrations/0001_schema.sql": 'CREATE TABLE "read_x" (id uuid);\n',
    });
    const { marker } = await apply(cwd);
    expect(marker.pendingManual ?? []).toEqual([]);
    expect(marker.resolvedManual).toEqual([
      expect.objectContaining({ title: ENTRY.title, resolution: "not-applicable" }),
    ]);
  });

  test("DML frozen in the baseline does not keep the entry open", async () => {
    const cwd = appWith({
      "kumiko/migrations/0001_seed.sql": 'INSERT INTO "read_x" (id)\nSELECT id FROM src;\n',
      ".kumiko-migration-dml-baseline.json": JSON.stringify({
        format: 1,
        perFile: { "kumiko/migrations/0001_seed.sql": 1 },
      }),
    });
    const { marker } = await apply(cwd);
    expect(marker.resolvedManual).toEqual([
      expect.objectContaining({ title: ENTRY.title, resolution: "not-applicable" }),
    ]);
  });

  test("a baseline with headroom keeps the entry open because the guard fails it", async () => {
    const headroom = appWith({
      "kumiko/migrations/0001_seed.sql": 'INSERT INTO "read_x" (id)\nSELECT id FROM src;\n',
      ".kumiko-migration-dml-baseline.json": JSON.stringify({
        format: 1,
        perFile: { "kumiko/migrations/0001_seed.sql": 5 },
      }),
    });
    const { marker, log } = await apply(headroom);
    expect(marker.pendingManual?.map((entry) => entry.title)).toEqual([ENTRY.title]);
    expect(marker.resolvedManual ?? []).toEqual([]);
    expect(log).toContain("has headroom");
    expect(log).toContain("--write-baseline");
    expect(log).not.toContain("not frozen");
  });

  test("a broken baseline file keeps the entry open", async () => {
    const broken = await apply(appWith({ ".kumiko-migration-dml-baseline.json": "{ nope" }));
    expect(broken.marker.pendingManual?.map((entry) => entry.title)).toEqual([ENTRY.title]);
    expect(broken.log).toContain("is unusable");
  });

  test("an unquoted INSERT frozen in the baseline is decided by the guard alone: not-applicable", async () => {
    const cwd = appWith({
      "kumiko/migrations/0001_seed.sql": "INSERT INTO read_x (id) SELECT id FROM src;\n",
      ".kumiko-migration-dml-baseline.json": JSON.stringify({
        format: 1,
        perFile: { "kumiko/migrations/0001_seed.sql": 1 },
      }),
    });
    const { marker } = await apply(cwd);
    expect(marker.pendingManual ?? []).toEqual([]);
    expect(marker.resolvedManual).toEqual([
      expect.objectContaining({ title: ENTRY.title, resolution: "not-applicable" }),
    ]);
  });

  test("a throwing detector keeps the entry open and logs the error", async () => {
    const lines: string[] = [];
    const cwd = appWith({});
    const exit = await runUpgradeCli(
      ["--from", "0.427.0", "--apply"],
      cwd,
      { log: (line) => lines.push(line), err: () => {} },
      {
        repoRoot: REAL_REPO_ROOT,
        affectsDetectors: new Map([
          [
            "migration-dml",
            () => {
              throw new Error("disk on fire");
            },
          ],
        ]),
      },
    );
    expect(exit).toBe(0);
    expect(lines.join("\n")).toContain("disk on fire");
    const marker = JSON.parse(
      readFileSync(join(cwd, ".kumiko/upgrade-state.json"), "utf-8"),
    ) as MarkerFile;
    expect(marker.pendingManual?.map((entry) => entry.title)).toEqual([ENTRY.title]);
  });

  test("without an injected detector the needle falls back to the text search", async () => {
    const mentioning = appWith({ "notes.md": "see migration-dml\n" });
    expect((await apply(mentioning, false)).marker.pendingManual?.map((e) => e.title)).toEqual([
      ENTRY.title,
    ]);
    const quoted = appWith({
      "kumiko/migrations/0001_seed.sql": 'INSERT INTO "read_x" (id)\nSELECT id FROM src;\n',
    });
    expect((await apply(quoted, false)).marker.resolvedManual).toEqual([
      expect.objectContaining({ title: ENTRY.title, resolution: "not-applicable" }),
    ]);
  });
});
