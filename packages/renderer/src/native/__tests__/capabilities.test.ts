import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { nativeGapNames } from "@cosmicdrift/kumiko-guards/native-parity";
import { FIELD_TYPE_NAMES } from "@cosmicdrift/kumiko-types/fields";
import type { ScreenDefinition } from "@cosmicdrift/kumiko-types/screen";
import {
  type CapabilityGroup,
  NATIVE_CAPABILITIES,
  type NativeCapability,
} from "../capabilities.ts";

const NATIVE_DIR = join(import.meta.dir, "..");

// A Record keyed by the union makes an added screen type fail to compile here.
const SCREEN_TYPES: Record<ScreenDefinition["type"], true> = {
  entityList: true,
  projectionList: true,
  projectionDetail: true,
  dashboard: true,
  timeline: true,
  entityEdit: true,
  actionForm: true,
  configEdit: true,
  secretsEdit: true,
  secretMint: true,
  custom: true,
};

// Names assembled from a map or a list, which nativeGapNames cannot read; each must stay a literal in its file.
const DYNAMIC_GAP_SOURCES: Readonly<Record<string, readonly string[]>> = {
  "dropped-toolbar-gaps.tsx": ["Toolbar export", "Toolbar download"],
  "dashboard-body.tsx": [
    "dashboard-filter",
    "dashboard-header-actions",
    "dashboard-record",
    "dashboard-progress-list",
    "dashboard-custom",
  ],
};

function nativeSourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === "__tests__") return [];
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return nativeSourceFiles(path);
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

function reportedGapNames(): Set<string> {
  const names = new Set<string>();
  for (const file of nativeSourceFiles(NATIVE_DIR)) {
    for (const name of nativeGapNames(readFileSync(file, "utf8"))) names.add(name);
  }
  return names;
}

function rowsOf(group: CapabilityGroup): readonly NativeCapability[] {
  return NATIVE_CAPABILITIES.filter((row) => row.group === group);
}

describe("native capabilities", () => {
  test("every screen type has a screen row", () => {
    const keys = new Set(rowsOf("screen").map((row) => row.key));
    for (const type of Object.keys(SCREEN_TYPES)) expect(keys.has(type)).toBe(true);
  });

  test("every field type has a field row", () => {
    const keys = new Set(rowsOf("field").map((row) => row.key));
    for (const type of FIELD_TYPE_NAMES) expect(keys.has(type)).toBe(true);
  });

  test("keys are unique within a group", () => {
    const seen = new Set<string>();
    for (const row of NATIVE_CAPABILITIES) {
      const id = `${row.group}:${row.key}`;
      expect(seen.has(id)).toBe(false);
      seen.add(id);
    }
  });

  test("every gap the native renderer reports sits in exactly one row", () => {
    const rowsByName = new Map<string, number>();
    for (const row of NATIVE_CAPABILITIES) {
      for (const name of row.missing ?? []) rowsByName.set(name, (rowsByName.get(name) ?? 0) + 1);
    }
    for (const name of reportedGapNames())
      expect({ name, rows: rowsByName.get(name) }).toEqual({ name, rows: 1 });
  });

  test("no row lists a gap the code does not report", () => {
    const reported = reportedGapNames();
    const dynamic = new Set(Object.values(DYNAMIC_GAP_SOURCES).flat());
    for (const row of NATIVE_CAPABILITIES) {
      for (const name of row.missing ?? []) {
        expect({ name, known: reported.has(name) || dynamic.has(name) }).toEqual({
          name,
          known: true,
        });
      }
    }
  });

  test("dynamic gap names are still literals in their source file", () => {
    for (const [file, names] of Object.entries(DYNAMIC_GAP_SOURCES)) {
      const source = readFileSync(join(NATIVE_DIR, file), "utf8");
      for (const name of names) expect(source).toContain(`"${name}"`);
    }
  });

  test("partial or no support on a phone says what is missing", () => {
    for (const row of NATIVE_CAPABILITIES) {
      const limited = row.ios !== "yes" || row.android !== "yes";
      if (!limited) continue;
      const explained = (row.missing?.length ?? 0) > 0 || (row.note ?? "") !== "";
      expect({ key: row.key, explained }).toEqual({ key: row.key, explained: true });
    }
  });
});
