import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runUpgradeCli } from "../upgrade-cli.ts";
import { manualEntryId } from "../upgrade-marker-parse.ts";

const REAL_REPO_ROOT = join(import.meta.dir, "../../../..");
const INSTALLED = "0.349.0";
const ENTRY = { version: "0.348.0", title: "fooBar renamed" };
const SECOND_ENTRY = { version: "0.348.0", title: "bazQux renamed" };
const entryId = manualEntryId(ENTRY.version, ENTRY.title);
const secondEntryId = manualEntryId(SECOND_ENTRY.version, SECOND_ENTRY.title);

type MarkerFile = {
  readonly pendingManual?: readonly { id: string }[];
  readonly resolvedManual?: readonly { id: string; resolution: string }[];
};

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  dirs.length = 0;
});

// The marker already sits on the installed version, so the entry is only open from an earlier run.
function app(options: {
  readonly files?: Record<string, string>;
  readonly gitInit: boolean;
  readonly withSecondEntry?: boolean;
}) {
  const entries = [
    { ...ENTRY, affects: ["fooBar"] },
    ...(options.withSecondEntry ? [{ ...SECOND_ENTRY, affects: ["bazQux"] }] : []),
  ];
  const cwd = mkdtempSync(join(tmpdir(), "kumiko-upgrade-affects-"));
  dirs.push(cwd);
  const files: Record<string, string> = {
    "packages/bundled-features/package.json": JSON.stringify({ version: INSTALLED }),
    "packages/framework/src/changes.json": JSON.stringify(
      entries.map((entry) => ({ ...entry, type: "breaking", migration: "rename it by hand" })),
    ),
    ".kumiko/upgrade-state.json": JSON.stringify({
      version: INSTALLED,
      appliedAt: "2024-01-01T00:00:00Z",
      codemods: [],
      pendingManual: entries.map(({ version, title }) => ({
        id: manualEntryId(version, title),
        version,
        title,
      })),
    }),
    "app.ts": "export const unrelated = 1;\n",
    ...options.files,
  };
  for (const [relPath, content] of Object.entries(files)) {
    const full = join(cwd, relPath);
    mkdirSync(join(full, ".."), { recursive: true });
    writeFileSync(full, content, "utf-8");
  }
  if (options.gitInit) Bun.spawnSync(["git", "init", "-q"], { cwd });
  return cwd;
}

async function applyAndReadMarker(cwd: string): Promise<MarkerFile> {
  const exit = await runUpgradeCli(
    ["--apply"],
    cwd,
    { log: () => {}, err: () => {} },
    {
      repoRoot: REAL_REPO_ROOT,
    },
  );
  expect(exit).toBe(0);
  return JSON.parse(readFileSync(join(cwd, ".kumiko/upgrade-state.json"), "utf-8")) as MarkerFile;
}

function expectResolved(marker: MarkerFile): void {
  expect(marker.pendingManual ?? []).toEqual([]);
  expect(marker.resolvedManual).toEqual([
    expect.objectContaining({ id: entryId, resolution: "not-applicable" }),
  ]);
}

function expectStillPending(marker: MarkerFile): void {
  expect(marker.pendingManual?.map((entry) => entry.id)).toEqual([entryId]);
  expect(marker.resolvedManual ?? []).toEqual([]);
}

// One scan answers every open entry of the run: the entry the app mentions stays, the other goes.
function expectOnlySecondStillPending(marker: MarkerFile): void {
  expect(marker.pendingManual?.map((entry) => entry.id)).toEqual([secondEntryId]);
  expect(marker.resolvedManual).toEqual([
    expect.objectContaining({ id: entryId, resolution: "not-applicable" }),
  ]);
}

describe("upgrade --apply: affects scan re-checks entries still open from earlier runs", () => {
  test("git: an open entry the app never mentions is resolved as not-applicable", async () => {
    expectResolved(await applyAndReadMarker(app({ gitInit: true })));
  });

  test("git: mentions only in nested node_modules and CHANGELOG.md do not count", async () => {
    const cwd = app({
      files: {
        "web/node_modules/x/index.js": "fooBar();\n",
        "web/CHANGELOG.md": "renamed fooBar\n",
      },
      gitInit: true,
    });
    expectResolved(await applyAndReadMarker(cwd));
  });

  test("git: two open entries in one run are decided separately", async () => {
    const cwd = app({
      files: { "src/feature.ts": "bazQux();\n" },
      gitInit: true,
      withSecondEntry: true,
    });
    expectOnlySecondStillPending(await applyAndReadMarker(cwd));
  });

  test("git: an open entry the app mentions stays pending", async () => {
    const cwd = app({ files: { "src/feature.ts": "fooBar();\n" }, gitInit: true });
    expectStillPending(await applyAndReadMarker(cwd));
  });
});

describe("upgrade --apply: affects scan in an app directory without git", () => {
  test("an app that never mentions the affects is resolved", async () => {
    expectResolved(await applyAndReadMarker(app({ gitInit: false })));
  });

  test("a file that mentions an affects entry keeps the entry pending", async () => {
    const cwd = app({ files: { "src/feature.ts": "fooBar();\n" }, gitInit: false });
    expectStillPending(await applyAndReadMarker(cwd));
  });

  test("two open entries in one run are decided separately", async () => {
    const cwd = app({
      files: { "src/feature.ts": "bazQux();\n" },
      gitInit: false,
      withSecondEntry: true,
    });
    expectOnlySecondStillPending(await applyAndReadMarker(cwd));
  });

  test("a mention only in a nested node_modules does not count", async () => {
    const cwd = app({ files: { "web/node_modules/x/index.js": "fooBar();\n" }, gitInit: false });
    expectResolved(await applyAndReadMarker(cwd));
  });

  test("mentions only in node_modules and CHANGELOG.md do not count", async () => {
    const cwd = app({
      files: {
        "node_modules/x/index.js": "fooBar();\n",
        "CHANGELOG.md": "renamed fooBar\n",
        "web/CHANGELOG.md": "renamed fooBar\n",
      },
      gitInit: false,
    });
    expectResolved(await applyAndReadMarker(cwd));
  });
});
