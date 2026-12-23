import { describe, expect, test } from "bun:test";
import { symlinkSync } from "node:fs";
import { join } from "node:path";
import { parseStatusFrontmatter, statusDocHygieneWarnings } from "../_lib/doc-status";
import { check } from "../guard-doc-status";
import { fixtureRoot } from "./parent-workspace-fixture";
import { useTempDirs } from "./source-fixtures";

function frontmatter(lines: readonly string[]): string {
  return `---\n${lines.join("\n")}\n---\n\n# Title\n`;
}

describe("parseStatusFrontmatter", () => {
  test("accepts a complete reference doc", () => {
    const parsed = parseStatusFrontmatter(
      frontmatter(["status: reference", "verified: 2026-10-25"]),
    );
    expect(parsed.problems).toEqual([]);
    expect(parsed.frontmatter?.status).toBe("reference");
  });

  test("rejects a file without frontmatter or with an unclosed block", () => {
    expect(parseStatusFrontmatter("# Title\n").problems).toEqual([
      "no status frontmatter (file must start with '---')",
    ]);
    expect(parseStatusFrontmatter("---\nstatus: idea\n").problems).toEqual([
      "frontmatter is not closed (second '---' missing)",
    ]);
  });

  test("accepts CRLF line endings and a UTF-8 BOM", () => {
    const crlf = `﻿${frontmatter(["status: reference", "verified: 2026-10-25"])}`.replace(
      /\n/g,
      "\r\n",
    );
    const parsed = parseStatusFrontmatter(crlf);
    expect(parsed.problems).toEqual([]);
    expect(parsed.frontmatter?.verified).toBe("2026-10-25");
  });

  test("rejects an unknown status and a non-ISO verified date", () => {
    const parsed = parseStatusFrontmatter(
      frontmatter(["status: accepted", "verified: 25.10.2026"]),
    );
    expect(parsed.problems).toEqual([
      expect.stringContaining("status 'accepted' is invalid"),
      "verified '25.10.2026' is not an ISO date (YYYY-MM-DD)",
    ]);
  });

  test("enforces the status-dependent fields", () => {
    const missing = (status: string) =>
      parseStatusFrontmatter(frontmatter([`status: ${status}`, "verified: 2026-10-25"])).problems;
    expect(missing("shipped")).toEqual([expect.stringContaining("needs evidence")]);
    expect(missing("superseded")).toEqual(["status 'superseded' needs superseded-by"]);
    expect(missing("in-progress")).toEqual(["status 'in-progress' needs next (one line)"]);
    expect(missing("blocked")).toEqual(["status 'blocked' needs next (one line)"]);
  });

  test("accepts depends as a block list and rejects bullets under other fields", () => {
    const parsed = parseStatusFrontmatter(
      frontmatter([
        "status: idea",
        "verified: 2026-10-25",
        "depends:",
        "  - kumiko-platform:docs/plans/x.md",
      ]),
    );
    expect(parsed.frontmatter?.depends).toEqual(["kumiko-platform:docs/plans/x.md"]);
    const bullet = parseStatusFrontmatter(
      frontmatter([
        "status: idea",
        "verified: 2026-10-25",
        "next: x",
        "  - kumiko-platform:docs/x.md",
      ]),
    );
    expect(bullet.problems).toEqual([expect.stringContaining("block list item under 'next'")]);
  });
});

describe("statusDocHygieneWarnings", () => {
  const active = (status: string, verified: string) => [
    `status: ${status}`,
    `verified: ${verified}`,
    "issue: x#1",
    "next: x",
  ];
  const stale = [expect.stringContaining("over 90 days ago")];

  test.each<[string, string, string[], string[]]>([
    ["warns: active plan over 90 days old", "plans", active("in-progress", "2026-08-17"), stale],
    ["silent: active plan at 90 days", "plans", active("in-progress", "2026-08-18"), []],
    ["warns: stale blocked plan", "plans", active("blocked", "2026-01-01"), stale],
    ["silent: stale parked plan", "plans", ["status: parked", "verified: 2026-01-01"], []],
    [
      "warns: active spec without issue",
      "plans",
      ["status: in-progress", "verified: 2026-10-25", "next: x"],
      [expect.stringContaining("without issue")],
    ],
    [
      "warns: finished plan outside the archive",
      "plans",
      ["status: shipped", "verified: 2026-10-25", "evidence: #1"],
      [expect.stringContaining("move it to docs/archive/plans/")],
    ],
    [
      "warns about malformed depends refs only",
      "reference",
      [
        "status: idea",
        "verified: 2026-10-25",
        "depends: [kumiko-framework#12, infra:docs/x.md, owner/repo#3 (Sprint 2), docs/rfc#42.md]",
      ],
      ["depends 'docs/rfc#42.md' is neither 'repo#issue' nor 'repo:path.md'"],
    ],
  ])("%s", (_name, docDir, lines, expected) => {
    const relPath = `docs/${docDir}/a.md`;
    const doc = { relPath, ...parseStatusFrontmatter(frontmatter(lines)) };
    const today = Temporal.PlainDate.from("2026-11-16");
    expect(statusDocHygieneWarnings(doc, today)).toEqual(expected);
  });
});

describe("doc-status check over a repo", () => {
  const tempDir = useTempDirs();
  const valid = frontmatter(["status: reference", "verified: 2026-10-25"]);

  function makeRepo(files: Record<string, string>) {
    const dir = tempDir("doc-status-", files);
    return fixtureRoot("repo", dir, { kind: "app", sourceRoots: ["src"], testGlobs: [] });
  }

  test("reports broken docs and skips archive, templates and generated plan indexes", async () => {
    const root = makeRepo({
      "docs/reference/ok.md": valid,
      "docs/runbooks/broken.md": "# no frontmatter\n",
      "docs/plans/STATUS.md": "# generated\n",
      "docs/plans/archive/old.md": "# old\n",
      "docs/plans/templates/readme.md": "# template\n",
      "docs/guides/untracked.md": "# guides are not status docs\n",
    });
    const outcome = await check.run([root]);
    expect(outcome.matchedFiles).toBe(2);
    expect(outcome.violations).toEqual([
      {
        file: "docs/runbooks/broken.md",
        line: 1,
        message: "no status frontmatter (file must start with '---')",
      },
    ]);
  });

  test("a symlink to a parent directory is skipped instead of recursing forever", async () => {
    const root = makeRepo({ "docs/reference/ok.md": valid });
    symlinkSync("..", join(root.absPath, "docs/reference/shared"));
    const outcome = await check.run([root]);
    expect(outcome.matchedFiles).toBe(1);
    expect(outcome.violations).toEqual([]);
  });

  test("repo without status doc dirs is not applicable", async () => {
    const root = makeRepo({ "README.md": "# repo\n" });
    expect((await check.run([root])).notApplicable).toBe(true);
  });
});
