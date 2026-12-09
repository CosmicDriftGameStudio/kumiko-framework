#!/usr/bin/env bun
/**
 * Native-Parity Guard — every entry of the `CorePrimitives` contract is either bound natively
 * in `packages/renderer/src/native/primitives.tsx` or frozen in the "web only" list in
 * `.kumiko-native-parity-baseline.json` (repo root, `perFile: { "<Name>": 1 }`).
 *
 * The list is a ratchet: it may only shrink. Binding an entry natively without removing it from
 * the list fails too, so the list never carries stale names. Prints `nativ n von N`.
 *
 * Re-freeze after binding an entry:
 *   bun packages/guards/src/run-repo-checks.ts --write-baseline --guard=guard-native-parity
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { baselineRatchet, type RepoCheck, reportResults, runRepoChecks } from "./_lib/guard-kit";
import { type RepoRoot, resolveRepoRoots } from "./_lib/roots";

const BASELINE_FILE = ".kumiko-native-parity-baseline.json";
const CONTRACT_FILE = "packages/renderer/src/primitives.tsx";
const NATIVE_FILE = "packages/renderer/src/native/primitives.tsx";

const CONTRACT_BLOCK = /export type CorePrimitives = \{([\s\S]*?)\n\};/;
const CONTRACT_KEY = /^\s+readonly (\w+)\??:/gm;
const REGISTRY_BODY = /createNativePrimitives\([^)]*\)[^{]*\{\s*return \{([\s\S]*?)\n\s*\};/;
const PLACEHOLDER_CALL = /^createPlaceholder\s*(<[^>]*>)?\s*\(/;
const PLACEHOLDER_BINDING = /\b(?:const|let)\s+(\w+)\s*=\s*createPlaceholder\s*(?:<[^>]*>)?\s*\(/g;
const REGISTRY_ENTRY = /^\s+(\w+):\s*(\S.*?),?\s*$/gm;

export function contractNames(source: string): string[] {
  const block = CONTRACT_BLOCK.exec(source)?.[1] ?? "";
  return [...block.matchAll(CONTRACT_KEY)].flatMap((m) => (m[1] === undefined ? [] : [m[1]]));
}

export function nativeNames(source: string): Set<string> {
  const body = REGISTRY_BODY.exec(source)?.[1] ?? "";
  const bound = new Set<string>();
  const placeholderBindings = new Set(
    [...source.matchAll(PLACEHOLDER_BINDING)].flatMap((m) => (m[1] === undefined ? [] : [m[1]])),
  );
  for (const m of body.matchAll(REGISTRY_ENTRY)) {
    const [, name, value] = m;
    if (name === undefined || value === undefined) continue;
    if (PLACEHOLDER_CALL.test(value) || placeholderBindings.has(value)) continue;
    bound.add(name);
  }
  return bound;
}

type Parity = {
  readonly root: RepoRoot;
  readonly total: number;
  readonly native: number;
  readonly webOnly: Record<string, number>;
};

function parityOf(roots: readonly RepoRoot[]): Parity | undefined {
  for (const root of roots) {
    if (root.kind !== "framework") continue;
    const nativeFile = path.join(root.absPath, NATIVE_FILE);
    const contractFile = path.join(root.absPath, CONTRACT_FILE);
    if (!fs.existsSync(nativeFile) || !fs.existsSync(contractFile)) continue;
    const names = contractNames(fs.readFileSync(contractFile, "utf-8"));
    const bound = nativeNames(fs.readFileSync(nativeFile, "utf-8"));
    const webOnly = Object.fromEntries(names.filter((n) => !bound.has(n)).map((n) => [n, 1]));
    return {
      root,
      total: names.length,
      native: names.length - Object.keys(webOnly).length,
      webOnly,
    };
  }
  return undefined;
}

function ratchetFor(root: RepoRoot) {
  return baselineRatchet({
    file: path.join(root.absPath, BASELINE_FILE),
    formatVersion: 1,
    unit: "web-only entries",
  });
}

const REMEDIATION =
  "Bind the entry in native/primitives.tsx instead of listing it. A new web-only entry is not allowed; " +
  "after binding one natively, shrink the list with `--write-baseline --guard=guard-native-parity`.";

export const check: RepoCheck = {
  name: "guard-native-parity",
  hint: `Every CorePrimitives entry is native or frozen in ${BASELINE_FILE}; the list only shrinks.`,
  run(roots) {
    const parity = parityOf(roots);
    if (parity === undefined) return { violations: [], matchedFiles: 0, notApplicable: true };
    return {
      violations: ratchetFor(parity.root).check(parity.webOnly, REMEDIATION),
      warnings: [
        {
          file: NATIVE_FILE,
          line: 1,
          message: `Native-Parity: nativ ${parity.native} von ${parity.total}, nur Web ${Object.keys(parity.webOnly).length}`,
        },
      ],
      matchedFiles: 1,
      notApplicable: false,
    };
  },
  writeBaseline(roots) {
    const parity = parityOf(roots);
    if (parity === undefined) throw new Error(`${NATIVE_FILE} not found: nothing to freeze.`);
    ratchetFor(parity.root).write(parity.webOnly);
  },
};

if (import.meta.main) {
  if (process.argv.slice(2).includes("--write-baseline")) {
    await check.writeBaseline?.(resolveRepoRoots());
    process.exit(0);
  }
  const failed = reportResults(await runRepoChecks([check]));
  process.exit(failed > 0 ? 1 : 0);
}
