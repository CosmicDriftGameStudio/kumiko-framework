// The frozen export surface: its file format and how it is read, from disk or from the merge-base.

import { readFileSync } from "node:fs";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import { git } from "./roots";

export const BASELINE_FILE = ".kumiko-public-exports-baseline.json";
export const BASELINE_FORMAT_VERSION = 1;

export type ExportsByKey = Readonly<Record<string, readonly string[]>>;
export type PackageExportsMap = Readonly<Record<string, ExportsByKey>>;

export type BaselinePayload = {
  readonly format: number;
  readonly generated: string;
  readonly asOfVersion: string;
  readonly packages: PackageExportsMap;
};

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((v) => typeof v === "string");
}

function isExportsByKey(value: unknown): value is ExportsByKey {
  return isPlainObject(value) && Object.values(value).every(isStringArray);
}

function isPackageExportsMap(value: unknown): value is PackageExportsMap {
  return isPlainObject(value) && Object.values(value).every(isExportsByKey);
}

type BaselineParse =
  | { readonly kind: "ok"; readonly baseline: BaselinePayload }
  | { readonly kind: "unreadable"; readonly detail: string }
  | { readonly kind: "format-drift"; readonly detail: string };

function parseBaseline(raw: unknown): BaselineParse {
  if (!isPlainObject(raw)) return { kind: "format-drift", detail: "not a JSON object" };
  const { format, generated, asOfVersion, packages } = raw;
  if (format !== BASELINE_FORMAT_VERSION) {
    return {
      kind: "format-drift",
      detail: `expected format=${BASELINE_FORMAT_VERSION}, got ${String(format ?? "<missing>")}`,
    };
  }
  if (
    typeof generated !== "string" ||
    typeof asOfVersion !== "string" ||
    !isPackageExportsMap(packages)
  ) {
    return { kind: "format-drift", detail: "generated/asOfVersion/packages malformed" };
  }
  return { kind: "ok", baseline: { format, generated, asOfVersion, packages } };
}

export function readBaselineFile(baselinePath: string): BaselineParse {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(baselinePath, "utf-8"));
  } catch (e) {
    return { kind: "unreadable", detail: e instanceof Error ? e.message : String(e) };
  }
  return parseBaseline(raw);
}

export type BaseBaselineRead =
  | { readonly kind: "absent" }
  | { readonly kind: "ok"; readonly baseline: BaselinePayload }
  | { readonly kind: "error"; readonly detail: string };

export function readBaseBaseline(cwd: string, baseRef: string): BaseBaselineRead {
  if (baseRef === "" || baseRef.startsWith("-")) {
    return {
      kind: "error",
      detail: `--base must be a ref name such as origin/main (got "${baseRef}"); an empty value or a leading "-" would be read as a git option.`,
    };
  }
  const mergeBase = git(cwd, ["merge-base", baseRef, "HEAD"]);
  if (mergeBase === undefined) {
    return {
      kind: "error",
      detail: `git merge-base ${baseRef} HEAD failed — is ${baseRef} known locally? On shallow checkouts fetch the full history or the ref.`,
    };
  }
  const listed = git(cwd, ["ls-tree", "--name-only", mergeBase, "--", BASELINE_FILE]);
  if (listed === undefined) return { kind: "error", detail: `git ls-tree ${mergeBase} failed.` };
  if (listed === "") return { kind: "absent" };
  const shown = git(cwd, ["show", `${mergeBase}:./${BASELINE_FILE}`]);
  if (shown === undefined)
    return { kind: "error", detail: `git show ${mergeBase}:${BASELINE_FILE} failed.` };
  let raw: unknown;
  try {
    raw = JSON.parse(shown);
  } catch (e) {
    console.error(
      `  Baseline on ${baseRef} unreadable (${e instanceof Error ? e.message : String(e)}); nothing to ratchet against.`,
    );
    return { kind: "absent" };
  }
  const parsed = parseBaseline(raw);
  if (parsed.kind !== "ok") {
    console.error(
      `  Baseline on ${baseRef} is ${parsed.kind} (${parsed.detail}); nothing to ratchet against.`,
    );
    return { kind: "absent" };
  }
  return { kind: "ok", baseline: parsed.baseline };
}
