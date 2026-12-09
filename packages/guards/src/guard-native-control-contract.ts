#!/usr/bin/env bun
/**
 * Native control contract guard — every meaning of the control list in
 * `packages/renderer/src/native/control-contract.ts` that a binding is to bring has an entry in
 * that binding's controls (`iosSystemControls`, `androidSystemControls`), and every entry of a
 * binding belongs to a meaning or is a listed platform service. A meaning the table gives to the
 * core or the app must not appear in the binding, so the table never goes stale.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { type RepoCheck, reportResults, runRepoChecks } from "./_lib/guard-kit";

const CONTRACT_FILE = "packages/renderer/src/native/control-contract.ts";

const PLATFORMS = ["ios", "android"] as const;
type Platform = (typeof PLATFORMS)[number];

const BINDINGS: Record<Platform, { readonly file: string; readonly exportName: string }> = {
  ios: {
    file: "packages/renderer/src/native-ios/ios-system-controls.tsx",
    exportName: "iosSystemControls",
  },
  android: {
    file: "packages/renderer/src/native-android/android-system-controls.tsx",
    exportName: "androidSystemControls",
  },
};

export type ContractTable = {
  readonly CONTROL_MEANINGS: readonly {
    readonly meaning: string;
    readonly key?: string;
    readonly ios: string;
    readonly android: string;
  }[];
  readonly PLATFORM_SERVICE_KEYS: readonly string[];
};

const ENTRY_KEY = /^ {2}(\w+)\s*[:,]/gm;

/** The top-level keys of the object literal a binding exports as its controls. */
export function bindingKeys(source: string, exportName: string): string[] {
  const start = new RegExp(`export const ${exportName}\\b[^=]*=\\s*\\{`).exec(source);
  if (start === null) return [];
  const body = source.slice(start.index + start[0].length);
  const end = body.search(/^\};/m);
  const literal = end === -1 ? body : body.slice(0, end);
  return [...literal.matchAll(ENTRY_KEY)].flatMap((m) => (m[1] === undefined ? [] : [m[1]]));
}

type Violation = { readonly file: string; readonly line: number; readonly message: string };

export function contractViolations(
  table: ContractTable,
  keysByPlatform: Readonly<Record<Platform, readonly string[]>>,
): Violation[] {
  const violations: Violation[] = [];
  const meaningKeys = new Set(
    table.CONTROL_MEANINGS.flatMap((m) => (m.key === undefined ? [] : [m.key])),
  );
  for (const platform of PLATFORMS) {
    const keys = new Set(keysByPlatform[platform]);
    const { file, exportName } = BINDINGS[platform];
    for (const entry of table.CONTROL_MEANINGS) {
      if (entry.key === undefined) continue;
      const provider = entry[platform];
      if (provider === "binding" && !keys.has(entry.key)) {
        violations.push({
          file,
          line: 1,
          message: `"${entry.meaning}" has no binding on ${platform}: ${entry.key} is missing in ${exportName}.`,
        });
      }
      if (provider !== "binding" && keys.has(entry.key)) {
        violations.push({
          file,
          line: 1,
          message: `"${entry.meaning}" is listed as ${provider} on ${platform}, but ${exportName} brings ${entry.key}; update the table.`,
        });
      }
    }
    for (const key of keys) {
      if (!meaningKeys.has(key) && !table.PLATFORM_SERVICE_KEYS.includes(key)) {
        violations.push({
          file,
          line: 1,
          message: `${key} in ${exportName} belongs to no meaning of control-contract.ts and is no platform service.`,
        });
      }
    }
  }
  return violations;
}

function readKeys(rootPath: string, platform: Platform): string[] {
  const { file, exportName } = BINDINGS[platform];
  const absolute = path.join(rootPath, file);
  return fs.existsSync(absolute) ? bindingKeys(fs.readFileSync(absolute, "utf-8"), exportName) : [];
}

export const check: RepoCheck = {
  name: "guard-native-control-contract",
  hint: "Every meaning of the native control list has an entry in each binding that is to bring it, and every binding entry has a meaning.",
  async run(roots) {
    for (const root of roots) {
      if (root.kind !== "framework") continue;
      const contractFile = path.join(root.absPath, CONTRACT_FILE);
      if (!fs.existsSync(contractFile)) continue;
      const table: ContractTable = await import(contractFile);
      return {
        violations: contractViolations(table, {
          ios: readKeys(root.absPath, "ios"),
          android: readKeys(root.absPath, "android"),
        }),
        matchedFiles: 1 + Object.keys(BINDINGS).length,
        notApplicable: false,
      };
    }
    return { violations: [], matchedFiles: 0, notApplicable: true };
  },
};

if (import.meta.main) {
  const failed = reportResults(await runRepoChecks([check]));
  process.exit(failed > 0 ? 1 : 0);
}
