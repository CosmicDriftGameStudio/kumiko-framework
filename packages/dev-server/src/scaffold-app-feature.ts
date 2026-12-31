// scaffoldAppFeature — DX-2. Scaffolds a fresh feature inside an
// existing Kumiko-app workspace + auto-mounts it in src/run-config.ts.
//
// Sister to `scaffoldFeature` (which targets samples/recipes/ for the
// framework workspace). This one targets `src/features/<name>/` of an
// already-scaffolded app (output of `kumiko new app`).
//
// Auto-mount via ts-morph: opens src/run-config.ts, finds
// `export const APP_FEATURES = [...]`, prepends import + appends entry.
// User's promise "defineFeature → nichts woanders eintragen" is met
// for the run-config side; the schema is derived from the mounted features.

import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Project, SyntaxKind } from "ts-morph";
import { isKebabSegment } from "./kebab.ts";

export type ScaffoldAppFeatureOptions = {
  /** kebab-case feature name (e.g. "product-catalog"). */
  readonly name: string;
  /** App workspace root. Defaults to cwd. */
  readonly appRoot?: string;
};

export type ScaffoldAppFeatureResult = {
  readonly featureName: string;
  readonly featureDir: string;
  readonly files: readonly string[];
  /** Whether src/run-config.ts was auto-mounted. False if run-config
   *  is missing — caller gets the scaffolded files but must hand-mount. */
  readonly autoMounted: boolean;
};

export function scaffoldAppFeature(options: ScaffoldAppFeatureOptions): ScaffoldAppFeatureResult {
  // Segment-strict guard: a trailing/double hyphen (`product-`, `foo--bar`)
  // would make kebabToCamel produce an invalid identifier.
  if (!isKebabSegment(options.name)) {
    throw new Error(
      `scaffoldAppFeature: name must be kebab-case (a-z, 0-9, -); got "${options.name}"`,
    );
  }
  const appRoot = resolve(options.appRoot ?? process.cwd());
  const featureDir = join(appRoot, "src", "features", options.name);
  if (existsSync(featureDir)) {
    throw new Error(`scaffoldAppFeature: ${featureDir} already exists — refusing to overwrite`);
  }
  mkdirSync(featureDir, { recursive: true });

  // App-feature layout (see bundled-features/tenant):
  // feature.ts only registers the feature; schema/ contains entities; i18n.ts
  // contains server keys; web/ contains the client side; __tests__/ contains
  // the boot test.
  // handlers/ and lib/ are created when the first handler or logic module is added.
  mkdirSync(join(featureDir, "schema"), { recursive: true });
  mkdirSync(join(featureDir, "web"), { recursive: true });
  mkdirSync(join(featureDir, "__tests__"), { recursive: true });

  const files: string[] = [];
  const write = (relative: string, content: string): void => {
    writeFileSync(join(featureDir, relative), content);
    files.push(`src/features/${options.name}/${relative}`);
  };
  write("feature.ts", renderFeature(options.name));
  write("index.ts", renderIndex(options.name));
  write("constants.ts", renderConstants(options.name));
  write("i18n.ts", renderI18n(options.name));
  write(join("schema", `${options.name}-item.ts`), renderEntity(options.name));
  write(join("schema", "index.ts"), renderSchemaIndex(options.name));
  write(join("web", "index.ts"), renderWebIndex(options.name));
  write(join("__tests__", "feature.boot.test.ts"), renderBootTest(options.name));

  const runConfigPath = join(appRoot, "src", "run-config.ts");
  let autoMounted = false;
  if (existsSync(runConfigPath)) {
    try {
      autoMounted = mountInRunConfig(runConfigPath, options.name);
    } catch (err) {
      // Roll back the freshly-written feature dir so a re-run isn't blocked
      // by this function's own "already exists" guard. Without this, a
      // shape-mismatch in run-config leaves feature.ts + index.ts on disk and
      // the user is stuck having to hand-delete before retrying.
      rmSync(featureDir, { recursive: true, force: true });
      throw err;
    }
  }

  return {
    featureName: options.name,
    featureDir,
    files,
    autoMounted,
  };
}

function renderFeature(name: string): string {
  const camel = kebabToCamel(name);
  return `// ${name} feature — scaffolded by \`kumiko add feature\`. Edit freely.
//
// Convention (reference: the bundled features, e.g. tenant/):
//   feature.ts  — registration only (r.crud / r.screen / r.queryHandler / …)
//   schema/     — entity definitions
//   handlers/   — one file per handler (defineQueryHandler / defineWriteHandler)
//   lib/        — pure domain logic
//   web/        — client side (index.ts, one screen per file)
//   i18n.ts     — server translation keys
//
// Docs: https://docs.kumiko.rocks/en/patterns/ for the \`r.*\` API.

import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { ${constName(name)} } from "./constants";
import { ${camel}TranslationKeys } from "./i18n";
import { ${camel}ItemEntity } from "./schema";

// Who may read and write. Add the roles of your app.
const ${camel}Access = { access: { roles: ["TenantAdmin"] } } as const;

export const ${camel}Feature = defineFeature(${constName(name)}, (r) => {
  // Entity plus its create, update, delete, list and detail handlers. The list screen needs them.
  r.crud(${camel}ItemEntity, { write: ${camel}Access, read: ${camel}Access });

  // Declarative list screen.
  // For query-driven tables use type "projectionList", for metric
  // grids type "dashboard".
  r.screen({
    id: "items",
    type: "entityList",
    entity: "${name}-item",
    columns: ["title"],
    defaultSort: { field: "title", dir: "asc" },
  });

  r.translations({ keys: ${camel}TranslationKeys });

  r.nav({ id: "items", label: "screen:items.title", screen: "${name}:screen:items" });
});
`;
}

function renderIndex(name: string): string {
  const camel = kebabToCamel(name);
  return `export { ${camel}Feature } from "./feature";\n`;
}

function renderConstants(name: string): string {
  return `export const ${constName(name)} = "${name}" as const;\n`;
}

function renderI18n(name: string): string {
  const camel = kebabToCamel(name);
  return `// Server-side translation keys (r.translations). Screen titles and
// field labels follow the framework conventions; the boot validator
// checks that none is missing.

export const ${camel}TranslationKeys = {
  "screen:items.title": { de: "Einträge", en: "Items" },
  "${name}:entity:${name}-item:field:title": { de: "Titel", en: "Title" },
};
`;
}

function renderEntity(name: string): string {
  const camel = kebabToCamel(name);
  return `// Entity definition: fields, annotations, transitions.
// Starter: one text column. Replace it with your domain.
import { createEntity, createTextField } from "@cosmicdrift/kumiko-framework/engine";

export const ${camel}ItemEntity = createEntity({
  name: "${name}-item",
  fields: {
    title: createTextField({
      required: true,
      sortable: true,
      personal: false,
      reason: "is_business_data",
    }),
  },
});
`;
}

function renderSchemaIndex(name: string): string {
  const camel = kebabToCamel(name);
  return `export { ${camel}ItemEntity } from "./${name}-item";\n`;
}

function renderWebIndex(name: string): string {
  const camel = kebabToCamel(name);
  return `// Client side of the feature: translations, components (custom screens),
// columnRenderers. Add it to createKumikoApp({ clientFeatures: [...] }) in
// src/app/client.tsx; that does NOT happen automatically. Screens: one file
// per screen in this folder.

import type { ClientFeatureDefinition } from "@cosmicdrift/kumiko-renderer/web";

export const ${camel}Client: ClientFeatureDefinition = {
  name: "${name}",
};
`;
}

function renderBootTest(name: string): string {
  const camel = kebabToCamel(name);
  return `import { describe, expect, test } from "bun:test";
import { validateBoot } from "@cosmicdrift/kumiko-framework/engine";
import { ${camel}Feature } from "../feature";

describe("${name} feature", () => {
  test("boots: entity, screens and translations are valid", () => {
    expect(() => validateBoot([${camel}Feature])).not.toThrow();
  });
});
`;
}

function kebabToCamel(name: string): string {
  return name.replace(/-([a-z0-9])/g, (_, c: string) => c.toUpperCase());
}

function constName(name: string): string {
  return `${name.replace(/-/g, "_").toUpperCase()}_FEATURE`;
}

// ts-morph: open run-config, prepend import, append APP_FEATURES entry.
// Returns true on success, throws on shape-mismatch — the caller rolls back
// the scaffolded feature dir and re-throws so a re-run isn't blocked.
function mountInRunConfig(runConfigPath: string, name: string): boolean {
  const camel = kebabToCamel(name);
  const project = new Project({
    skipAddingFilesFromTsConfig: true,
    skipFileDependencyResolution: true,
  });
  const sf = project.addSourceFileAtPath(runConfigPath);

  // Import and APP_FEATURES entry are checked independently so a half-applied
  // state self-heals: if the import exists but the entry was hand-removed (or
  // vice versa), re-running adds only the missing half instead of short-
  // circuiting on the import alone and leaving the feature unmounted.
  let changed = false;

  // 1. Prepend import after the last existing import — only if absent.
  if (!sf.getImportDeclaration(`./features/${name}`)) {
    const imports = sf.getImportDeclarations();
    const insertIndex =
      imports.length > 0 ? (imports[imports.length - 1]?.getChildIndex() ?? 0) + 1 : 0;
    sf.insertImportDeclaration(insertIndex, {
      moduleSpecifier: `./features/${name}`,
      namedImports: [`${camel}Feature`],
    });
    changed = true;
  }

  // 2. Find `export const APP_FEATURES = [...]` and append the entry — only if absent.
  const appFeaturesDecl = sf.getVariableDeclaration("APP_FEATURES");
  if (!appFeaturesDecl) {
    throw new Error(
      `mountInRunConfig: ${runConfigPath} has no 'APP_FEATURES' declaration — ` +
        `cannot auto-mount. Hand-edit: add '${camel}Feature' to APP_FEATURES.`,
    );
  }
  const initializer =
    appFeaturesDecl.getInitializerIfKind(SyntaxKind.AsExpression) ??
    appFeaturesDecl.getInitializer();
  if (!initializer) {
    throw new Error(`mountInRunConfig: APP_FEATURES has no initializer — cannot auto-mount.`);
  }
  // Strip `as const` wrapper if present.
  const arr =
    initializer.getKind() === SyntaxKind.AsExpression
      ? initializer.getFirstChildByKind(SyntaxKind.ArrayLiteralExpression)
      : initializer.asKind(SyntaxKind.ArrayLiteralExpression);
  if (!arr) {
    throw new Error(`mountInRunConfig: APP_FEATURES is not an array literal — cannot auto-mount.`);
  }
  const alreadyListed = arr.getElements().some((el) => el.getText() === `${camel}Feature`);
  if (!alreadyListed) {
    arr.addElement(`${camel}Feature`);
    changed = true;
  }

  if (changed) sf.saveSync();
  return true;
}

// Re-export so consumers can hint at the file (e.g. for kumiko-cli output).
export function runConfigPathForApp(appRoot: string): string {
  return join(appRoot, "src", "run-config.ts");
}
