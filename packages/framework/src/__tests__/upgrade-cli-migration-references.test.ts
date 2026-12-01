import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as z from "zod";
import {
  findFeaturesDirs,
  findPackageChangelogFiles,
  resolveCodemodScript,
} from "../upgrade-cli.ts";
import { findFeatureChangelogFiles } from "../upgrade-cli-internals.ts";

const REAL_REPO_ROOT = join(import.meta.dir, "../../../..");

const changelogEntriesSchema = z.array(
  z.object({ version: z.string(), title: z.string(), migration: z.string().optional() }),
);

describe("changes.json migration texts", () => {
  test("a migration text never points at a scripts/codemod script that does not exist", () => {
    const changesJsonFiles = [
      ...findPackageChangelogFiles(REAL_REPO_ROOT),
      ...findFeaturesDirs(REAL_REPO_ROOT).flatMap((dir) => findFeatureChangelogFiles(dir)),
    ];
    const offenders: string[] = [];
    for (const file of changesJsonFiles) {
      const entries = changelogEntriesSchema.parse(JSON.parse(readFileSync(file, "utf-8")));
      for (const entry of entries) {
        for (const [scriptPath] of (entry.migration ?? "").matchAll(
          /scripts\/codemod\/[\w-]+\.ts/g,
        )) {
          if (resolveCodemodScript(REAL_REPO_ROOT, scriptPath) !== null) continue;
          offenders.push(`${file} · ${entry.version} "${entry.title}": ${scriptPath}`);
        }
      }
    }

    expect(offenders).toEqual([]);
  });
});
