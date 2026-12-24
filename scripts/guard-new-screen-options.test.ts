import { afterEach, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gitEnv } from "@cosmicdrift/kumiko-guards";
import { findUnexplainedScreenOptions } from "./guard-new-screen-options";

const SCREEN = "packages/types/src/screen.ts";
const BASE = "export type List = { readonly confirmLabel?: string; readonly id: string };\n";
const ADDED =
  "export type List = { readonly confirmLabel?: string; readonly id: string; readonly confirmText?: string[] };\n";

let repo = "";

function write(path: string, content: string): void {
  mkdirSync(dirname(join(repo, path)), { recursive: true });
  writeFileSync(join(repo, path), content);
}

function git(...args: string[]): void {
  const result = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...args], {
    cwd: repo,
    env: gitEnv(),
  });
  if (result.exitCode !== 0) throw new Error(result.stderr.toString());
}

function branchWith(screen: string): void {
  repo = mkdtempSync(join(tmpdir(), "screen-options-"));
  git("init", "-q");
  write(SCREEN, BASE);
  git("add", ".");
  git("commit", "-qm", "base");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  write(SCREEN, screen);
}

describe("guard-new-screen-options", () => {
  afterEach(() => rmSync(repo, { recursive: true, force: true }));

  it("names a new option without a reason", () => {
    branchWith(ADDED);
    expect(findUnexplainedScreenOptions(repo, "origin/main")).toEqual(["List.confirmText"]);
  });

  it("accepts a new option that a changeset of the branch explains", () => {
    branchWith(ADDED);
    write(".changeset/x.md", "---\n---\n\nExisting options: confirmLabel is one line only\n");
    expect(findUnexplainedScreenOptions(repo, "origin/main")).toEqual([]);
  });

  it("names an option copied into a second type", () => {
    branchWith(`${BASE}export type Detail = { readonly confirmLabel?: string };\n`);
    expect(findUnexplainedScreenOptions(repo, "origin/main")).toEqual(["Detail.confirmLabel"]);
  });

  it("compares with the given base, so an option released on it is not new", () => {
    branchWith(ADDED);
    git("commit", "-qam", "released");
    git("update-ref", "refs/remotes/origin/release/0.1", "HEAD");
    expect(findUnexplainedScreenOptions(repo, "origin/release/0.1")).toEqual([]);
  });

  it.each([
    "type Confirm = { readonly confirmLabel?: string };\nexport type List = Confirm & { readonly id: string };\n",
    "type Confirm<T> = { readonly confirmLabel?: T };\nexport type List = Confirm<string> & { readonly id: string };\n",
  ])("ignores an option moved into a shared type", (screen) => {
    branchWith(screen);
    expect(findUnexplainedScreenOptions(repo, "origin/main")).toEqual([]);
  });
});
