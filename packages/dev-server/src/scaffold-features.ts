// Which bundled features a scaffolded app mounts, and the init migration they produce.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  collectTableMetas,
  generateMigration,
  writeSnapshotJson,
} from "@cosmicdrift/kumiko-framework/db";
import type { FeatureDefinition } from "@cosmicdrift/kumiko-framework/engine";
import { DEFAULT_ROW_LEVEL_SECURITY_MODE } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { composeFeatures } from "@cosmicdrift/kumiko-server-runtime/compose-features";
import { BLANK_STARTER_DELIVERY_FEATURE, type ScaffoldStarter } from "./scaffold-blank-starter.ts";
import { createDemoTasksFeature } from "./scaffold-demo-tasks.ts";

// Single bundled-feature entry the scaffolder mounts into run-config.ts.
// importPath is the from-spec ("@cosmicdrift/kumiko-bundled-features/jobs"),
// exportName the named import, callExpression the form that lands in the
// APP_FEATURES array literal — `${exportName}()` for factory-style features.
export type ScaffoldFeatureEntry = {
  readonly name: string;
  readonly importPath: string;
  readonly exportName: string;
  readonly callExpression: string;
  /** Runtime args for factory-style exports that need config the codegen text can't parse back out (e.g. `{ scopes: {} }`). Omit for zero-arg factories and object-style exports. */
  readonly callArgs?: readonly unknown[];
};

const FOUNDATION_FEATURES: ReadonlyArray<ScaffoldFeatureEntry> = [
  {
    name: "secrets",
    importPath: "@cosmicdrift/kumiko-bundled-features/secrets",
    exportName: "createSecretsFeature",
    callExpression: "createSecretsFeature()",
  },
  // sessions' `sessionStore` extension requires auth-foundation to be mounted.
  {
    name: "auth-foundation",
    importPath: "@cosmicdrift/kumiko-bundled-features/auth-foundation",
    exportName: "createAuthFoundationFeature",
    callExpression: "createAuthFoundationFeature()",
  },
  {
    name: "sessions",
    importPath: "@cosmicdrift/kumiko-bundled-features/sessions",
    exportName: "createSessionsFeature",
    callExpression: "createSessionsFeature()",
  },
];

// audit needs the user and tenant tables, so the rest of the security baseline
// (crypto-shredding, rate-limiting, audit) only follows a mounted sessions entry.
const SECURITY_BASELINE_FEATURE: ScaffoldFeatureEntry = {
  name: "security-baseline",
  importPath: "@cosmicdrift/kumiko-dev-server/compose-security-stack",
  exportName: "composeSecurityStack",
  callExpression: "...composeSecurityStack({ includeSessions: false })",
  callArgs: [{ includeSessions: false }],
};

// composeFeatures({ includeBundled: true }) auto-mounts these four foundation features.
// Listing them again in APP_FEATURES caused duplicate-registration warnings in
// scaffolded `bun dev`; filtering also protects direct scaffoldApp() calls that
// pass all bundled-feature entries, keeping these four out of run-config.ts.
const COMPOSE_AUTO_MOUNTED_NAMES = new Set(["config", "user", "tenant", "auth-email-password"]);

export function effectiveScaffoldFeatures(
  features: ReadonlyArray<ScaffoldFeatureEntry> | undefined,
  starter: ScaffoldStarter,
): ReadonlyArray<ScaffoldFeatureEntry> {
  // Fallback decided BEFORE filtering: if the caller passed features (even
  // if every one of them is an auto-mounted name), an all-filtered-out empty
  // result is the correct outcome — falling back to FOUNDATION_FEATURES here
  // would silently substitute a different feature set than the caller asked
  // for.
  const base = features?.length ? features : FOUNDATION_FEATURES;
  const effective = base.filter((f) => !COMPOSE_AUTO_MOUNTED_NAMES.has(f.name));
  const needsDelivery =
    starter === "blank" && !effective.some((f) => f.name === BLANK_STARTER_DELIVERY_FEATURE.name);
  return withSecurityBaseline(
    needsDelivery ? [...effective, BLANK_STARTER_DELIVERY_FEATURE] : effective,
  );
}

function withSecurityBaseline(
  features: ReadonlyArray<ScaffoldFeatureEntry>,
): ReadonlyArray<ScaffoldFeatureEntry> {
  const sessionsIndex = features.findIndex((f) => f.name === "sessions");
  if (sessionsIndex === -1 || features.some((f) => f.name === SECURITY_BASELINE_FEATURE.name)) {
    return features;
  }
  return [
    ...features.slice(0, sessionsIndex + 1),
    SECURITY_BASELINE_FEATURE,
    ...features.slice(sessionsIndex + 1),
  ];
}

async function instantiateFeature(
  entry: ScaffoldFeatureEntry,
): Promise<readonly FeatureDefinition[]> {
  const mod = (await import(entry.importPath)) as Record<string, unknown>;
  const exp = mod[entry.exportName];
  if (exp === undefined) {
    throw new Error(
      `scaffoldApp: ${entry.importPath} missing export ${entry.exportName} for ${entry.callExpression}`,
    );
  }
  const looksCallable = entry.callExpression.endsWith(")");
  if (looksCallable !== (typeof exp === "function")) {
    const actual = typeof exp === "function" ? "callable" : "not callable";
    throw new Error(
      `scaffoldApp: ${entry.importPath} export ${entry.exportName} is ${actual} but callExpression "${entry.callExpression}" says otherwise`,
    );
  }
  if (typeof exp !== "function") return [exp as FeatureDefinition];
  // A stack factory such as composeSecurityStack returns several features.
  const made: FeatureDefinition | readonly FeatureDefinition[] = exp(...(entry.callArgs ?? []));
  return Array.isArray(made) ? made : [made];
}

async function instantiateScaffoldFeatures(
  features: ReadonlyArray<ScaffoldFeatureEntry> | undefined,
  starter: ScaffoldStarter,
): Promise<readonly FeatureDefinition[]> {
  const instances: FeatureDefinition[] = [];
  for (const entry of effectiveScaffoldFeatures(features, starter)) {
    instances.push(...(await instantiateFeature(entry)));
  }
  if (starter === "demo") instances.push(createDemoTasksFeature());
  return instances;
}

export async function writeInitMigration(
  destination: string,
  features: ReadonlyArray<ScaffoldFeatureEntry> | undefined,
  starter: ScaffoldStarter,
): Promise<void> {
  const instances = await instantiateScaffoldFeatures(features, starter);
  const composed = composeFeatures(instances, { includeBundled: true });
  const metas = collectTableMetas(composed);
  const result = generateMigration({
    metas,
    rowLevelSecurity: DEFAULT_ROW_LEVEL_SECURITY_MODE,
    prevSnapshot: null,
    name: "init",
    sequenceNumber: 1,
  });
  const migrationsDir = join(destination, "kumiko", "migrations");
  mkdirSync(migrationsDir, { recursive: true });
  writeFileSync(join(migrationsDir, result.filename), result.sqlContent);
  writeSnapshotJson(join(migrationsDir, ".snapshot.json"), result.snapshot);
}
