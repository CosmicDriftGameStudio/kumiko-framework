// scaffoldApp — generate a runnable Kumiko app workspace from a name.
//
// Used by `kumiko new app <name>`. Produces the minimal app shape that
// `KUMIKO_DRY_RUN_ENV=boot bun bin/main.ts` and `kumiko check` run green
// against. Every framework-owned file (deploy, workflows, bunfigs, presets,
// kumiko/schema.ts) comes from the managed-files registry, the same renders
// `kumiko check managed` compares against.
//
// Generated files are emitted already formatted to Biome's output (import
// order, 100-col wrapping, trailing commas) so a fresh app passes `biome check`.
// Static files (package.json, tsconfig, .env, README) stay text-based.

import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { APP_CONFIG_FILE } from "@cosmicdrift/kumiko-framework/config";
import { escapeHtml } from "@cosmicdrift/kumiko-renderer/headless";
import { resolveFrameworkVersion } from "./framework-version.ts";
import { isKebabSegment } from "./kebab.ts";
import { PREPARE_SCRIPT, resolveManagedAppFacts, syncManagedFiles } from "./managed-files/index.ts";
import { renderAgentsMd, renderClaudeMd, renderMountedFeatureList } from "./scaffold-agent-docs.ts";
import {
  BLANK_ENV_EXAMPLE_ADMIN_BLOCK,
  blankReadmeCopy,
  type ReadmeCopy,
  renderBlankEnvSchema,
  renderBlankMain,
  renderBlankServer,
  type ScaffoldStarter,
} from "./scaffold-blank-starter.ts";
import {
  renderDemoSeedFile,
  renderDemoTasksFeatureFile,
  renderDemoTasksI18n,
  renderDemoTasksIndex,
  renderDemoTasksWebIndex,
} from "./scaffold-demo-tasks.ts";
import {
  effectiveScaffoldFeatures,
  type ScaffoldFeatureEntry,
  writeInitMigration,
} from "./scaffold-features.ts";
import {
  deriveTenantId,
  type ImportSpec,
  MAX_LINE_WIDTH,
  renderAdminAuthBlock,
  renderDefaultAppShellElement,
  renderSortedImports,
} from "./scaffold-render-helpers.ts";

export { SCAFFOLD_STARTERS, type ScaffoldStarter } from "./scaffold-blank-starter.ts";

// Structural twin of `ScaffoldTestSetup` from @cosmicdrift/kumiko-testing/scaffold —
// dev-server cannot import that package (it depends on dev-server), callers pass it in.
export type ScaffoldTestSetup = {
  readonly files: Readonly<Record<string, string>>;
  readonly scripts: Readonly<Record<string, string>>;
  readonly devDependencies: Readonly<Record<string, string>>;
  readonly rulesMarkdown: string;
};

export type ScaffoldTestSetupFactory = (input: {
  readonly appName: string;
  readonly frameworkVersion: string;
  readonly starter?: ScaffoldStarter;
}) => ScaffoldTestSetup;

// Exact pin (no caret): the generated files are formatted to this Biome's output,
// and a scaffold-lint test keeps it equal to the monorepo's own Biome version.
export const SCAFFOLD_BIOME_VERSION = "2.6.12";

const SCAFFOLD_GITIGNORE = `node_modules/
dist/
dist-server/
.env
test-results/
playwright-report/
`;

export type ScaffoldAppOptions = {
  /** kebab-case app name (e.g. "my-shop"). Becomes package-name + folder. */
  readonly name: string;
  /** Absolute or cwd-relative target dir. Default: <cwd>/<name>. */
  readonly destination?: string;
  /** Base dir a relative `destination` (or the name-default) resolves
   *  against. Defaults to process.cwd(). Callers with their own cwd-notion
   *  (the CLI's ctx.cwd) MUST pass it so the scaffold lands where the
   *  command's output claims it does. */
  readonly cwd?: string;
  /** Exact version pin for @cosmicdrift/* deps. Default: the running framework version
   *  (resolveFrameworkVersion); scaffoldApp throws when that cannot be resolved. */
  readonly frameworkVersion?: string;
  /** Bundled-features to mount in run-config.ts. Default: secrets + auth-foundation + sessions
   *  (the historical foundation). create-kumiko-app passes the picker output
   *  here so the generated APP_FEATURES reflects the user's selection. */
  readonly features?: ReadonlyArray<ScaffoldFeatureEntry>;
  /** Test wiring (scripts, example tests, e2e) — `renderTestSetup` from
   *  @cosmicdrift/kumiko-testing/scaffold. Without it the app gets the managed
   *  bunfigs but no example tests and fewer standard scripts. */
  readonly testSetup?: ScaffoldTestSetupFactory;
  /** Infra tag written to `package.json#kumiko.deploy.infraRef`; without it the managed workflows use CURRENT_INFRA_REF of the installed framework. */
  readonly infraRef?: string;
  /** "demo" (default): demo tasks feature, admin seeded from DEMO_ADMIN_PASSWORD.
   *  "blank": no demo; the creator is seeded from KUMIKO_BOOTSTRAP_ADMIN_EMAIL without a password. */
  readonly starter?: ScaffoldStarter;
};

export type ScaffoldAppResult = {
  readonly destination: string;
  readonly files: readonly string[];
  readonly appName: string;
};

function resolveScaffoldTarget(options: ScaffoldAppOptions): {
  destination: string;
  version: string;
} {
  if (!isKebabSegment(options.name)) {
    throw new Error(`scaffoldApp: name must be kebab-case (a-z, 0-9, -); got "${options.name}"`);
  }
  const cwd = options.cwd ?? process.cwd();
  const destination = resolve(cwd, options.destination ?? options.name);
  if (existsSync(destination)) {
    throw new Error(`scaffoldApp: ${destination} already exists — refusing to overwrite`);
  }
  const version = options.frameworkVersion ?? resolveFrameworkVersion();
  if (version === undefined) {
    throw new Error(
      "scaffoldApp: cannot resolve the framework version; pass frameworkVersion explicitly",
    );
  }
  return { destination, version };
}

export async function scaffoldApp(options: ScaffoldAppOptions): Promise<ScaffoldAppResult> {
  const { destination, version } = resolveScaffoldTarget(options);
  const starter = options.starter ?? "demo";
  const isBlank = starter === "blank";
  const testSetup = options.testSetup?.({
    appName: options.name,
    frameworkVersion: version,
    ...(isBlank && { starter }),
  });

  const mounted = effectiveScaffoldFeatures(options.features, starter);
  const hasAssistant = mounted.some((f) => f.name === "ai-agent");

  const files: string[] = [];
  const emit = (relativePath: string, content: string, mode?: number): void => {
    const path = join(destination, relativePath);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content, { mode });
    files.push(relativePath);
  };

  emit(
    "package.json",
    renderPackageJson(options.name, version, mounted, testSetup, options.infraRef),
  );
  emit("kumiko.json", renderKumikoManifest());
  // Without the marker the first upgrade would take the just raised version as its start and report nothing new.
  emit(".kumiko/upgrade-state.json", `${JSON.stringify({ version }, null, 2)}\n`);
  emit(".gitignore", SCAFFOLD_GITIGNORE);
  emit("src/run-config.ts", renderRunConfig(options.features, starter));
  if (!isBlank) {
    emit("src/features/tasks/feature.ts", renderDemoTasksFeatureFile());
    emit("src/features/tasks/i18n.ts", renderDemoTasksI18n());
    emit("src/features/tasks/index.ts", renderDemoTasksIndex());
    emit("src/features/tasks/web/index.ts", renderDemoTasksWebIndex());
    emit("src/seed.ts", renderDemoSeedFile());
  }
  emit(APP_CONFIG_FILE, renderAppConfig());
  emit("bin/main.ts", isBlank ? renderBlankMain(options.name) : renderMain(options.name));
  emit("bin/server.ts", isBlank ? renderBlankServer(options.name) : renderServer(options.name));
  emit("bin/env-schema.ts", isBlank ? renderBlankEnvSchema() : renderEnvSchema(options.name));
  emit("src/client.tsx", renderClient(options.name, starter, mounted));
  emit("src/styles.css", renderStylesCss(hasAssistant));
  emit("public/index.html", renderIndexHtml(options.name));
  const envExample = renderEnvExample(options.name, starter);
  emit(".env.example", envExample);
  emit(".env", withGeneratedSecrets(envExample), 0o600);
  emit("docker-compose.yml", renderDockerCompose());

  await writeInitMigration(destination, options.features, starter);
  files.push("kumiko/migrations/0001_init.sql", "kumiko/migrations/.snapshot.json");

  for (const [relativePath, content] of Object.entries(testSetup?.files ?? {})) {
    emit(relativePath, content);
  }

  const managedFacts = resolveManagedAppFacts({
    appRoot: destination,
    appName: options.name,
    uiRoots: SCAFFOLD_UI_ROOTS,
    // A new app becomes its own repo, also when scaffolded inside a parent checkout.
    atGitRoot: true,
  });
  const managed = syncManagedFiles(managedFacts, { write: true, adopt: false });
  files.push(...managed.filter((a) => a.action === "create").map((a) => a.path));

  const testRules = testSetup === undefined ? "" : `\n${testSetup.rulesMarkdown}`;
  emit("README.md", `${renderReadme(options.name, options.features, starter)}${testRules}`);
  emit(
    "AGENTS.md",
    renderAgentsMd({
      productName: options.name,
      features: options.features,
      starter,
      scriptNames: Object.keys(appScripts(testSetup)),
    }),
  );
  emit("CLAUDE.md", renderClaudeMd());

  return { destination, files, appName: options.name };
}

function appScripts(testSetup: ScaffoldTestSetup | undefined): Record<string, string> {
  return {
    dev: "bun --watch bin/server.ts",
    build: "bun kumiko-build",
    start: "bun run bin/main.ts",
    boot: "KUMIKO_DRY_RUN_ENV=boot bun bin/main.ts",
    typecheck: "bun check --no-script",
    lint: "biome check .",
    check: "kumiko check",
    ...(testSetup?.scripts ?? { test: "bun --config=bunfig.toml test --dots" }),
    "schema:apply": "bun kumiko-schema apply",
    "schema:generate": "bun kumiko-schema generate",
    prepare: PREPARE_SCRIPT,
  };
}

function renderPackageJson(
  name: string,
  version: string,
  features: ReadonlyArray<ScaffoldFeatureEntry>,
  testSetup: ScaffoldTestSetup | undefined,
  infraRef: string | undefined,
): string {
  // Feature packages outside the base set (the AI packages) are pinned like the framework.
  const featurePackages = features
    .map((f) => f.importPath.split("/").slice(0, 2).join("/"))
    .filter((packageName) => packageName.startsWith("@cosmicdrift/"));
  return `${JSON.stringify(
    {
      name,
      version: "0.1.0",
      private: true,
      type: "module",
      // `bun check` is built in from 1.4.4; older Bun resolves it to the app's `check` script.
      engines: { bun: ">=1.4.5" },
      ...(infraRef !== undefined && { kumiko: { deploy: { infraRef } } }),
      scripts: appScripts(testSetup),
      dependencies: sortedByName({
        ...Object.fromEntries(featurePackages.map((packageName) => [packageName, version])),
        "@cosmicdrift/kumiko-bundled-features": version,
        "@cosmicdrift/kumiko-dev-server": version,
        "@cosmicdrift/kumiko-framework": version,
        "@cosmicdrift/kumiko-locale-de": version,
        "@cosmicdrift/kumiko-renderer": version,
        "@cosmicdrift/kumiko-server-runtime": version,
        react: "^19.2.6",
        "react-dom": "^19.2.6",
        zod: "^4.6.7",
      }),
      devDependencies: sortedByName({
        "@biomejs/biome": SCAFFOLD_BIOME_VERSION,
        "@cosmicdrift/kumiko-cli": version,
        "@tailwindcss/cli": "^4.3.0",
        "@types/react": "^19.2.0",
        "@types/react-dom": "^19.2.0",
        "bun-types": "^1.5.0",
        tailwindcss: "^4.3.0",
        typescript: "^6.0.3",
        ...testSetup?.devDependencies,
      }),
    },
    null,
    2,
  )}\n`;
}

function sortedByName(record: Readonly<Record<string, string>>): Record<string, string> {
  return Object.fromEntries(Object.entries(record).sort(([a], [b]) => (a < b ? -1 : 1)));
}

function renderRunConfig(
  features: ReadonlyArray<ScaffoldFeatureEntry> | undefined,
  starter: ScaffoldStarter,
): string {
  const effective = effectiveScaffoldFeatures(features, starter);
  const hasTasks = starter === "demo";
  const featureImports = [...Map.groupBy(effective, (entry) => entry.importPath)].map(
    ([specifier, entries]) => ({
      specifier,
      names: [...new Set(entries.map((entry) => entry.exportName))],
    }),
  );
  const imports: ImportSpec[] = [
    ...featureImports,
    { specifier: "@cosmicdrift/kumiko-locale-de", names: ["localeDe"] },
    ...(hasTasks ? [{ specifier: "./features/tasks", names: ["tasksFeature"] }] : []),
  ];

  const callExprs = [
    ...effective.map((f) => f.callExpression),
    "localeDe()",
    ...(hasTasks ? ["tasksFeature"] : []),
  ];
  const oneLineFeatures = `export const APP_FEATURES = [${callExprs.join(", ")}] as const;`;
  const appFeatures =
    oneLineFeatures.length <= MAX_LINE_WIDTH
      ? oneLineFeatures
      : `export const APP_FEATURES = [\n${callExprs.map((c) => `  ${c},`).join("\n")}\n] as const;`;

  return `// Single source of truth for your app's feature composition.
// config/user/tenant/auth-email-password are added automatically
// via composeFeatures(includeBundled:true) when runProdApp is called
// with \`auth: {…}\` (see bin/main.ts).
//
// Add new features:
//   - bunx @cosmicdrift/kumiko-cli add feature <name>  (DX-2, automatic)
//   - or: hand-edit + add the import below

${renderSortedImports(imports)}

${appFeatures}

export const HAS_AUTH = true;
`;
}

// dev matches runDevApp's default; e2e sits one above so both runs fit side by side.
const SCAFFOLD_DEV_PORT = 4173;
const SCAFFOLD_E2E_PORT = 4174;

function renderAppConfig(): string {
  const imports = renderSortedImports([
    { specifier: "@cosmicdrift/kumiko-framework/config", names: ["defineAppConfig"] },
    {
      specifier: "@cosmicdrift/kumiko-server-runtime/compose-features",
      names: ["composeFeatures"],
    },
    { specifier: "./src/run-config", names: ["APP_FEATURES", "HAS_AUTH"] },
  ]);
  return `// The one place the tooling reads: features for schema, migrations and agent
// lint, client entries, and the ports this app claims (see \`kumiko ports\`).
// features is the composed list, so the bundled auth features count too.

${imports}

export default defineAppConfig({
  features: composeFeatures([...APP_FEATURES], { includeBundled: HAS_AUTH }),
  validateBootOptions: { requireFieldValueTranslations: true },
  client: { entries: ["src/client.tsx"] },
  ports: { dev: ${SCAFFOLD_DEV_PORT}, e2e: ${SCAFFOLD_E2E_PORT} },
});
`;
}

function renderEnvSchema(appName: string): string {
  const imports = renderSortedImports([
    { specifier: "@cosmicdrift/kumiko-dev-server/env-schema", names: ["frameworkCoreEnvSchema"] },
    { specifier: "@cosmicdrift/kumiko-framework/config", names: ["allAppFeatures"] },
    { specifier: "@cosmicdrift/kumiko-framework/env", names: ["composeEnvSchema"] },
    {
      specifier: "@cosmicdrift/kumiko-framework/observability",
      names: ["prometheusMetricsEnvSchema"],
    },
    { specifier: "zod", names: ["z"] },
  ]);
  // The schema must cover the SAME features runProdApp mounts at boot:
  // `auth: { admin: … }` makes runProdApp auto-mix config/user/tenant/
  // auth-email-password, so their JWT_SECRET (min-32) declaration is part of the
  // boot gate. kumiko.config.ts already holds that composed list.
  return `// Env contract of the production processes (bin/main.ts, bin/kumiko.ts).
// Importing it must not read process.env; validation happens in runProdApp.

${imports}
import appConfig from "../kumiko.config";

export const envSchema = composeEnvSchema({
  core: frameworkCoreEnvSchema,
  features: allAppFeatures(appConfig),
  extend: z.object({
    ...prometheusMetricsEnvSchema.shape,
    DEMO_ADMIN_PASSWORD: z
      .string()
      .min(12)
      .describe(
        "Password of the admin seeded on first boot (admin@${appName}.local). Generate with: openssl rand -hex 24",
      )
      .meta({ kumiko: { pulumi: { secret: true } } }),
  }),
});
`;
}

function renderMain(appName: string): string {
  const tenantId = deriveTenantId(appName);
  const imports = renderSortedImports([
    { specifier: "@cosmicdrift/kumiko-server-runtime", names: ["productionKmsMode", "runProdApp"] },
    { specifier: "@cosmicdrift/kumiko-framework/engine", names: ["TenantId"], typeOnly: true },
    {
      specifier: "@cosmicdrift/kumiko-framework/crypto",
      names: ["resolveKmsWiring"],
    },
    {
      specifier: "@cosmicdrift/kumiko-framework/observability",
      names: ["resolveObservabilityWiring"],
    },
    { specifier: "../src/run-config", names: ["APP_FEATURES"] },
    { specifier: "../kumiko.config", names: [], defaultName: "appConfig" },
    { specifier: "./env-schema", names: ["envSchema"] },
  ]);
  const authBlock = renderAdminAuthBlock(appName, [
    "// runProdApp validates envSchema before seeding: a missing or short value aborts the boot.",
    'password: process.env["DEMO_ADMIN_PASSWORD"] ?? "",',
    'displayName: "Admin",',
  ]);

  // Subject-key KMS is optional locally (plaintext + loud warning) but required
  // under NODE_ENV=production unless kumiko.config.ts sets kmsMode, which also resolves the *_CIPHERTEXT
  // form via the Key Manager.
  return `// biome-ignore-all lint/style/noProcessEnv: KMS wiring, the metrics token and the demo admin password are read before runProdApp parses the env contract, and the scaffold has no bin/env.ts
// Production-bootstrap. KUMIKO_DRY_RUN_ENV=boot exits after
// composeFeatures + validateBoot + createRegistry without DB/Redis-connect
// (see @cosmicdrift/kumiko-server-runtime runProdApp).

${imports}

const DEFAULT_TENANT_ID = "${tenantId}" as TenantId;

const kmsOpts = {
  logPrefix: "[${appName}]",
  plaintextReason:
    "no PLATFORM_KEK / SUBJECT_KEYS_DATABASE_URL / KUMIKO_BLIND_INDEX_KEY set — see .env.example",
} as const;

// kmsMode in kumiko.config.ts is the production decision here and in schema apply (bin/kumiko.ts).
const kmsMode = productionKmsMode(appConfig.kmsMode, process.env);
const kmsWiring = kmsMode !== undefined ? { kmsMode } : resolveKmsWiring(process.env, kmsOpts);

await runProdApp({
  features: APP_FEATURES,
  ...(appConfig.validateBootOptions && { validateBootOptions: appConfig.validateBootOptions }),
  ...(appConfig.rowLevelSecurity && { rowLevelSecurity: appConfig.rowLevelSecurity }),
  envSchema,
  staticDir: "./dist",
  ...kmsWiring,
  ...resolveObservabilityWiring(process.env["PROMETHEUS_METRICS_TOKEN"]),
${authBlock}
});
`;
}

function renderServer(appName: string): string {
  const tenantId = deriveTenantId(appName);
  const imports = renderSortedImports([
    { specifier: "@cosmicdrift/kumiko-dev-server", names: ["runDevApp"] },
    { specifier: "@cosmicdrift/kumiko-framework/engine", names: ["TenantId"], typeOnly: true },
    { specifier: "../src/run-config", names: ["APP_FEATURES"] },
    { specifier: "../kumiko.config", names: [], defaultName: "appConfig" },
    { specifier: "../src/seed", names: ["seedDemoTasks"] },
  ]);
  const authBlock = renderAdminAuthBlock(appName, [
    'password: "changeme",',
    'displayName: "Admin",',
  ]);

  return `// Dev bootstrap. \`bun --watch bin/server.ts\` (see package.json scripts.dev)
// starts a full-featured dev server with auto-reload on code changes.
// setupTestStack creates missing entity tables automatically — a new
// r.entity(...) in a feature becomes a CREATE TABLE on the next reboot,
// no manual \`kumiko schema apply\` needed (that's prod-only).
// Persistent DB via KUMIKO_DEV_DB_NAME (.env) so admin + data survive reboots.

${imports}

const DEFAULT_TENANT_ID = "${tenantId}" as TenantId;

await runDevApp({
  features: APP_FEATURES,
  ...(appConfig.validateBootOptions && { validateBootOptions: appConfig.validateBootOptions }),
  welcomeBanner: true,
  clientEntry: "./src/client.tsx",
  seeds: [seedDemoTasks],
${authBlock}
});
`;
}

const AUDIT_CLIENT_PLUGIN = {
  specifier: "@cosmicdrift/kumiko-bundled-features/audit/web",
  name: "auditClient",
};

// Features whose screens name custom components by string: without the plugin the screen renders
// "... not registered".
const FEATURE_CLIENT_PLUGINS: Readonly<Record<string, { specifier: string; name: string }>> = {
  "user-profile": {
    specifier: "@cosmicdrift/kumiko-bundled-features/user-profile/web",
    name: "userProfileClient",
  },
  "user-data-rights": {
    specifier: "@cosmicdrift/kumiko-bundled-features/user-data-rights/web",
    name: "userDataRightsClient",
  },
  audit: AUDIT_CLIENT_PLUGIN,
  // composeSecurityStack mounts audit.
  "security-baseline": AUDIT_CLIENT_PLUGIN,
  sessions: {
    specifier: "@cosmicdrift/kumiko-bundled-features/sessions/web",
    name: "sessionsClient",
  },
  delivery: {
    specifier: "@cosmicdrift/kumiko-bundled-features/delivery/web",
    name: "deliveryClient",
  },
  "compliance-profiles": {
    specifier: "@cosmicdrift/kumiko-bundled-features/compliance-profiles/web",
    name: "complianceProfilesClient",
  },
  "prompt-store": { specifier: "@cosmicdrift/kumiko-prompt-store/web", name: "promptStoreClient" },
};

function renderClient(
  appName: string,
  starter: ScaffoldStarter,
  mounted: ReadonlyArray<ScaffoldFeatureEntry>,
): string {
  const hasAssistant = mounted.some((f) => f.name === "ai-agent");
  const featurePlugins = [...new Set(mounted.flatMap((f) => FEATURE_CLIENT_PLUGINS[f.name] ?? []))];
  const assistantImport = {
    specifier: "@cosmicdrift/kumiko-ai-agent/web",
    names: ["AgentLayer", "AgentTrigger", "aiAgentClient"],
  };
  const hasTasks = starter === "demo";
  const headerActions = hasAssistant
    ? `headerActions={
        <>
          <AgentTrigger />
          <UserMenu />
        </>
      }`
    : "headerActions={<UserMenu />}";
  const clientFeatures = [
    "localeDeClient()",
    "emailPasswordClient()",
    ...featurePlugins.map((plugin) => `${plugin.name}()`),
    ...(hasTasks ? ["tasksClient"] : []),
    ...(hasAssistant ? ["aiAgentClient()"] : []),
  ];
  const inlineClientFeatures = `  clientFeatures: [${clientFeatures.join(", ")}],`;
  const clientFeaturesLine =
    inlineClientFeatures.length <= MAX_LINE_WIDTH
      ? inlineClientFeatures
      : `  clientFeatures: [\n${clientFeatures.map((call) => `    ${call},`).join("\n")}\n  ],`;
  const imports = renderSortedImports([
    ...(hasAssistant ? [assistantImport] : []),
    ...featurePlugins.map(({ specifier, name }) => ({ specifier, names: [name] })),
    {
      specifier: "@cosmicdrift/kumiko-bundled-features/auth-email-password/web",
      names: ["emailPasswordClient", "UserMenu", "useShellUser"],
    },
    { specifier: "@cosmicdrift/kumiko-locale-de/web", names: ["localeDeClient"] },
    ...(hasTasks ? [{ specifier: "./features/tasks/web", names: ["tasksClient"] }] : []),
    {
      specifier: "@cosmicdrift/kumiko-renderer/web",
      names: ["type AppSchema", "createKumikoApp", "DefaultAppShell"],
    },
    { specifier: "react", names: ["ReactNode"], typeOnly: true },
  ]);
  return `// Browser entry. runDevApp's clientEntry option bundles this file to
// /client.js and the default HTML loads it. createKumikoApp fetches the
// AppSchema itself from the authenticated GET /api/schema and mounts
// the routes.
//
// AppShell wraps DefaultAppShell to supply \`brand\` — createKumikoApp's
// shell option only injects schema + children. Without \`shell\` the
// active screen renders with no layout wrapper (a bare banner after
// login instead of the app). emailPasswordClient() brings the login
// screen + session provider — without it /login stays empty.
//
// Add new client plugins (e.g. notificationsClient()) to clientFeatures
// here — symmetric to APP_FEATURES on the server side.

${imports}

function AppShell({ children, schema }: { children: ReactNode; schema: AppSchema }): ReactNode {
  const user = useShellUser();
  return (
${renderDefaultAppShellElement(appName, [headerActions])}
      {children}${hasAssistant ? "\n      <AgentLayer />" : ""}
    </DefaultAppShell>
  );
}

createKumikoApp({
  shell: AppShell,
${clientFeaturesLine}
});
`;
}

function renderEnvExample(appName: string, starter: ScaffoldStarter): string {
  const devDb = `${appName.replace(/-/g, "_")}_dev`;
  const adminBlock =
    starter === "blank"
      ? BLANK_ENV_EXAMPLE_ADMIN_BLOCK
      : `# DEMO_ADMIN_PASSWORD: password of the admin seeded on first prod boot
# (admin@${appName}.local). Required by \`bun run boot\` and \`bun run start\`,
# min 12 chars. Uncomment and generate with: openssl rand -hex 24
# DEMO_ADMIN_PASSWORD=
`;
  return `# bun dev (runDevApp → setupTestStack) needs TEST_DATABASE_URL.
# Production (bun bin/main.ts → runProdApp) needs DATABASE_URL.
# Both default to the same local Postgres — runDevApp creates its own
# "<KUMIKO_DEV_DB_NAME>" database underneath.
TEST_DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5432/postgres
DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5432/app
REDIS_URL=redis://127.0.0.1:6379

# KUMIKO_TRUSTED_PROXY_HOPS: trusted reverse-proxy hops in front of the app. Required in
# production (runProdApp refuses to boot without it); 0 when the app is exposed directly.
KUMIKO_TRUSTED_PROXY_HOPS=0

# JWT_SECRET: min 32 chars. Generate with: openssl rand -base64 32
JWT_SECRET=change-me-min-32-chars-change-me-min-32

# KUMIKO_SECRETS_MASTER_KEY_V1: base64-encoded 32 bytes (AES-256 KEK).
# Generate with: openssl rand -base64 32
KUMIKO_SECRETS_MASTER_KEY_V1=

${adminBlock}
# PROMETHEUS_METRICS_TOKEN: bearer token for /metrics, min 32 chars. Empty or unset
# keeps /metrics off. Generate with: openssl rand -base64 32
# PROMETHEUS_METRICS_TOKEN=

# Subject-keys KMS for PII fields (user, tenant-invitation, fileRef). All-or-none.
# Left commented out → local boot with plaintext PII + warning (an empty value is invalid); NODE_ENV=production requires
# the trio (runProdApp kmsMode "required"); prod may supply any key as
# <NAME>_CIPHERTEXT (Key Manager). Generate PLATFORM_KEK / KUMIKO_BLIND_INDEX_KEY
# with: openssl rand -base64 32. SUBJECT_KEYS_DATABASE_URL must be a dedicated
# subject-keys cluster (not the app DB) — see kms-adapter.md.
# PLATFORM_KEK=
# Separate Postgres instance for subject keys — never DATABASE_URL (retention
# must outlive app-DB backups for crypto-shredding).
# SUBJECT_KEYS_DATABASE_URL=
# KUMIKO_BLIND_INDEX_KEY=

# Dev-only: persistent DB for \`bun dev\`. Without this var every reboot starts
# a fresh kumiko_test_<random> DB → admin login + data gone on every edit.
# With it the DB persists across reboots (schema pushes are idempotent).
KUMIKO_DEV_DB_NAME=${devDb}
`;
}

function withGeneratedSecrets(envExample: string): string {
  return envExample.replace(
    /^(JWT_SECRET|KUMIKO_SECRETS_MASTER_KEY_V1)=.*$/gm,
    (_line, name: string) => `${name}=${randomBytes(32).toString("base64")}`,
  );
}

// Ports + credentials match the *_URL defaults in renderEnvExample, so
// `docker compose up -d` just works with the generated .env. Named pg volume
// so dev data survives `docker compose down` (pairs with KUMIKO_DEV_DB_NAME
// persistence) — the loopback-binding rationale is in the generated file's
// own comment (657/1), no need to duplicate it here.
function renderDockerCompose(): string {
  return `# Local Postgres + Redis for \`bun dev\`. Matches the *_URL defaults in .env.example.
# Start: docker compose up -d --wait   ·   Stop: docker compose down   ·   Reset: docker compose down -v
# Ports bind to 127.0.0.1 only — weak dev credentials must not be exposed on the LAN.
services:
  postgres:
    # Pinned to the project's own compose-file tag (663/1) — Alpine variant
    # (~90MB vs ~400MB) and a reproducible patch version, bump on PG18 minors.
    image: postgres:18.3-alpine
    # Bun.SQL dials its whole pool eagerly; the default of 100 is too tight for app + tests.
    command: postgres -c max_connections=300
    # -h: the temporary server of the first init listens on the socket only.
    healthcheck:
      test: ["CMD", "pg_isready", "-h", "127.0.0.1", "-U", "postgres"]
      interval: 1s
      retries: 60
    environment:
      POSTGRES_USER: postgres
      POSTGRES_PASSWORD: postgres
      POSTGRES_DB: app
    ports:
      - "127.0.0.1:5432:5432"
    volumes:
      - kumiko-pg:/var/lib/postgresql
  redis:
    image: redis:7
    ports:
      - "127.0.0.1:6379:6379"
volumes:
  kumiko-pg:
`;
}

function demoReadmeCopy(appName: string): ReadmeCopy {
  return {
    intro:
      "Scaffolded by `kumiko new app`. Includes a demo **tasks** feature with list +\nedit screens, sidebar nav, and seeded rows — `bun dev` shows a working admin UI\nafter login. Add more features via `bunx @cosmicdrift/kumiko-cli add feature <name>`.",
    runConfigNote:
      "Edit `src/run-config.ts` to add bundled features. The demo lives in\n`src/features/tasks/`.",
    devLogin: `The welcome banner prints the URL (default \`http://localhost:4173\`) and admin\nlogin. Sign in as \`admin@${appName}.local\` / \`changeme\`, then open **Tasks**\nin the sidebar — demo rows are pre-seeded.`,
    bootEnvNote:
      "a missing one exits 0 without validating the wiring, so uncomment\nand set `DEMO_ADMIN_PASSWORD` (min 12 chars, `openssl rand -hex 24`) in `.env`.",
    prodSeed: `The first prod boot seeds \`admin@${appName}.local\` with the password from\n\`DEMO_ADMIN_PASSWORD\` (required, min 12 chars). Log in with that.`,
    demoArchitectureLines:
      "- `src/features/tasks/` — demo feature (entity + handlers + screens + nav).\n- `src/seed.ts` — dev seed for demo tasks (`bun dev` only).\n",
  };
}

function renderReadme(
  appName: string,
  features: ReadonlyArray<ScaffoldFeatureEntry> | undefined,
  starter: ScaffoldStarter,
): string {
  const copy = starter === "blank" ? blankReadmeCopy(appName) : demoReadmeCopy(appName);
  const featureList = renderMountedFeatureList(features, starter);
  return `# ${appName}

${copy.intro}

## Mounted features

${featureList}

${copy.runConfigNote}

## First run (browser)

\`\`\`sh
bun install
docker compose up -d --wait   # local Postgres + Redis (skip if you already have them)
bun dev
\`\`\`

\`.env\` is not committed. If it is missing (a fresh clone), copy \`.env.example\` to
\`.env\` and set \`JWT_SECRET\` and \`KUMIKO_SECRETS_MASTER_KEY_V1\`.

${copy.devLogin}

## Boot-only smoke (no DB needed)

\`\`\`sh
bun run boot
\`\`\`

Runs \`KUMIKO_DRY_RUN_ENV=boot bun bin/main.ts\` — validates feature composition
+ env schema, exits 0 without touching DB/Redis. Useful in CI. It prints every
variable with its feature and status, never the value. An invalid value exits 1;
${copy.bootEnvNote}

Without \`PLATFORM_KEK\` / \`SUBJECT_KEYS_DATABASE_URL\` / \`KUMIKO_BLIND_INDEX_KEY\`
set (see \`.env.example\`), both \`bun run boot\` and \`bun run start\` boot with
PII fields (user, tenant-invitation, fileRef) stored in plaintext and a loud
warning — set all three before a real deploy.

## Production build + schema

\`\`\`sh
bun run build          # kumiko-build → dist/ + dist-server/
bun run schema:apply   # apply checked-in kumiko/migrations (needs DATABASE_URL)
bun run start          # runProdApp against dist/
\`\`\`

${copy.prodSeed}

After adding entities/features, regenerate migrations:

\`\`\`sh
bun run schema:generate <name>
\`\`\`

## Deploy

\`deploy/Dockerfile\` and \`deploy/Dockerfile.dockerignore\` are managed files for container
deploys. Build context = app repo root; migrations ship in \`kumiko/migrations/\`.

## Managed files

Files whose first line reads \`kumiko-managed\` (deploy/, .github/workflows/,
.husky/pre-push, the bunfigs, kumiko/schema.ts, bin/kumiko.ts) belong to the framework.
\`bun run check\` reports drift against the installed version;
\`bunx kumiko sync-managed --write\` restores them. To keep a local change, add
\`# kumiko-managed: local <reason>\` as line 2.

## Architecture

- \`src/run-config.ts\` — single source of truth: which features your app mounts (\`APP_FEATURES\`, \`HAS_AUTH\`).
${copy.demoArchitectureLines}- \`kumiko.config.ts\` — the composed feature list, client entries and ports the tooling reads.
- \`kumiko/schema.ts\` — generated (\`kumiko-managed\`): \`ENTITY_METAS\` from kumiko.config.ts for \`kumiko schema\`.
- \`bin/server.ts\` — dev-server entry (\`bun dev\`).
- \`bin/env-schema.ts\` — env contract of the production processes.
- \`bin/main.ts\` — production-bootstrap (\`bun run start\`).
- \`bin/kumiko.ts\` — schema, consumer and events CLI (\`runStandaloneCli\`) bundled into \`dist-server/kumiko.js\`.
- \`docker-compose.yml\` — local Postgres + Redis for \`bun dev\`.

For full docs see https://docs.kumiko.rocks.
`;
}

// No inline script: CSP is script-src 'self'.
function renderIndexHtml(appName: string): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1,interactive-widget=resizes-content" />
    <title>${escapeHtml(appName)}</title>
    <link rel="stylesheet" href="/styles.css" />
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/client.js"></script>
  </body>
</html>
`;
}

function renderStylesCss(hasAssistant: boolean): string {
  return [
    '@import "@cosmicdrift/kumiko-renderer/web/styles.css";',
    ...(hasAssistant ? ['@import "@cosmicdrift/kumiko-ai-agent/web/styles.css";'] : []),
    "",
    '@source "./**/*.{ts,tsx}";',
    "",
  ].join("\n");
}

// `kumiko check` fails a kind "app" without uiRoots, so a fresh app must declare them.
const SCAFFOLD_UI_ROOTS = ["src/features/*/web"] as const;

function renderKumikoManifest(): string {
  return `${JSON.stringify(
    {
      kind: "app",
      sourceRoots: ["src", "bin"],
      testGlobs: ["src/**/*.{test,integration}.{ts,tsx}"],
      uiRoots: SCAFFOLD_UI_ROOTS,
      excludes: ["**/node_modules/**", "**/dist/**"],
    },
    null,
    2,
  )}\n`;
}
