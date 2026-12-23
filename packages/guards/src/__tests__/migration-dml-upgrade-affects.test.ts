import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runUpgradeCli } from "@cosmicdrift/kumiko-framework/upgrade-cli";
import { migrationDmlAffectsMessage } from "../guard-migration-dml";
import { useTempDirs } from "./source-fixtures";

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

const tempDir = useTempDirs();
const SEED = "kumiko/migrations/0001_seed.sql";
const PLAIN_SEED = 'INSERT INTO "read_x" (id)\nSELECT id FROM src;\n';
const baseline = (count: number) => ({
  ".kumiko-migration-dml-baseline.json": JSON.stringify({ format: 1, perFile: { [SEED]: count } }),
});
const NOT_APPLICABLE = [
  expect.objectContaining({ title: ENTRY.title, resolution: "not-applicable" }),
];

function appWith(files: Record<string, string>): string {
  const cwd = tempDir("kumiko-migration-dml-affects-", {
    "packages/bundled-features/package.json": JSON.stringify({ version: INSTALLED }),
    "packages/framework/src/changes.json": JSON.stringify([
      { ...ENTRY, type: "breaking", migration: "freeze the baseline" },
    ]),
    "app.ts": "export const unrelated = 1;\n",
    ...files,
  });
  Bun.spawnSync(["git", "init", "-q"], { cwd });
  return cwd;
}

type Detector = typeof migrationDmlAffectsMessage | (() => never);

async function apply(
  cwd: string,
  detector: Detector | null = migrationDmlAffectsMessage,
): Promise<{ marker: MarkerFile; log: string }> {
  const lines: string[] = [];
  const exit = await runUpgradeCli(
    ["--from", "0.427.0", "--apply"],
    cwd,
    { log: (line) => lines.push(line), err: () => {} },
    {
      repoRoot: REAL_REPO_ROOT,
      affectsDetectors: new Map(detector === null ? [] : [["migration-dml", detector]]),
    },
  );
  expect(exit).toBe(0);
  const marker = JSON.parse(
    readFileSync(join(cwd, ".kumiko/upgrade-state.json"), "utf-8"),
  ) as MarkerFile;
  return { marker, log: lines.join("\n") };
}

const pendingTitles = (marker: MarkerFile) => marker.pendingManual?.map((entry) => entry.title);

describe("upgrade entry for the Migration-DML Guard uses the guard's rule", () => {
  test.each<[string, Record<string, string>, string[], string[]]>([
    [
      "a quoted, multi-line INSERT into a read_ table, naming the baseline command",
      { [SEED]: 'INSERT INTO "read_x" (id, name)\nSELECT id, name FROM src;\n' },
      ['kumiko-guards guards --write-baseline --guard="Migration-DML Guard"'],
      [],
    ],
    [
      "a baseline with headroom, because the guard fails it",
      { [SEED]: PLAIN_SEED, ...baseline(5) },
      ["has headroom", "--write-baseline"],
      ["not frozen"],
    ],
    [
      "a broken baseline file",
      { ".kumiko-migration-dml-baseline.json": "{ nope" },
      ["is unusable"],
      [],
    ],
  ])("stays open: %s", async (_name, files, logged, notLogged) => {
    const { marker, log } = await apply(appWith(files));
    expect(pendingTitles(marker)).toEqual([ENTRY.title]);
    expect(marker.resolvedManual ?? []).toEqual([]);
    for (const text of logged) expect(log).toContain(text);
    for (const text of notLogged) expect(log).not.toContain(text);
  });

  test.each<[string, Record<string, string>]>([
    [
      "no migration with DML",
      { "kumiko/migrations/0001_schema.sql": 'CREATE TABLE "read_x" (id uuid);\n' },
    ],
    ["DML frozen in the baseline", { [SEED]: PLAIN_SEED, ...baseline(1) }],
    [
      "an unquoted INSERT frozen in the baseline (decided by the guard alone)",
      { [SEED]: "INSERT INTO read_x (id) SELECT id FROM src;\n", ...baseline(1) },
    ],
  ])("is not-applicable: %s", async (_name, files) => {
    const { marker } = await apply(appWith(files));
    expect(marker.pendingManual ?? []).toEqual([]);
    expect(marker.resolvedManual).toEqual(NOT_APPLICABLE);
  });

  test("a throwing detector keeps the entry open and logs the error", async () => {
    const { marker, log } = await apply(appWith({}), () => {
      throw new Error("disk on fire");
    });
    expect(log).toContain("disk on fire");
    expect(pendingTitles(marker)).toEqual([ENTRY.title]);
  });

  test("without an injected detector the needle falls back to the text search", async () => {
    const mentioning = appWith({ "notes.md": "see migration-dml\n" });
    expect(pendingTitles((await apply(mentioning, null)).marker)).toEqual([ENTRY.title]);
    const quoted = appWith({ [SEED]: PLAIN_SEED });
    expect((await apply(quoted, null)).marker.resolvedManual).toEqual(NOT_APPLICABLE);
  });
});
