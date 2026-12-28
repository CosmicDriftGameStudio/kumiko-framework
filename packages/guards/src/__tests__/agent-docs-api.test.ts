import { describe, expect, test } from "bun:test";
import { renderAgentDocs } from "../_lib/agent-docs";
import { firstSentence } from "../_lib/agent-docs-shared";
import {
  API_ENTRY_FIXTURE_FILES,
  ENGINE_FIXTURE_SOURCE,
  FRAMEWORK_ENGINE_FIXTURE_PATH,
} from "./agent-docs-entry-fixture";
import { useTempDirs } from "./source-fixtures";

function manifestFeature(name: string, description: string, requires: readonly string[]) {
  return {
    name,
    description,
    requires,
    optionalRequires: [],
    exposesApis: [],
    usesApis: [],
    configKeys: [],
    secrets: [],
  };
}

const BASE_FILES: Readonly<Record<string, string>> = {
  ...API_ENTRY_FIXTURE_FILES,
  "samples/apps/use-all-bundled/feature-manifest.json": JSON.stringify({
    features: [
      manifestFeature("mail", "Sends mail through a provider. Retries are handled by jobs.", [
        "jobs",
        "secrets",
      ]),
      manifestFeature("mail-env", "Sends mail with credentials from the environment.", []),
      manifestFeature("sample-labels", "Labels of the sample app.", []),
    ],
  }),
  "packages/renderer/src/web/index.ts": "export {};\n",
};

const tempDir = useTempDirs();
const repo = (overrides: Readonly<Record<string, string>> = {}) =>
  tempDir("agent-docs-api-", { ...BASE_FILES, ...overrides });

function renderedFile(root: string, rel: string): string {
  const content = renderAgentDocs(root).get(rel);
  if (content === undefined) throw new Error(`${rel} was not generated`);
  return content;
}

const engineWith = (...lines: string[]) => ({
  [FRAMEWORK_ENGINE_FIXTURE_PATH]: [ENGINE_FIXTURE_SOURCE, ...lines, ""].join("\n"),
});
const MAIL_FEATURE_PATH = "packages/bundled-features/src/mail/feature.ts";
const mailFeature = (...lines: string[]) => ({ [MAIL_FEATURE_PATH]: lines.join("\n") });

describe("agent docs API reference", () => {
  test("renders options types as property lists with the first doc sentence", () => {
    const engine = renderedFile(repo(), "api/framework-engine.md");
    expect(engine).toContain("type DemoScreenOptions = { // Options of a demo screen.\n");
    expect(engine).toContain("  id: string;\n");
    expect(engine).toContain("  columns?: ListColumnSpec[]; // Columns shown in the list.\n");
    expect(engine).toContain('  density: "compact" | "comfortable";\n');
    expect(engine).toContain(
      "function defineDemoScreen(options: DemoScreenOptions): DemoScreenOptions; // Builds a demo screen.",
    );
    expect(engine).toContain(
      "const DemoRoles: { admin; user; owner; reader; writer; auditor; operator };",
    );
    expect(engine).not.toContain("Second sentence");
    expect(engine).not.toContain("Line comment");
  });

  test("renders each overload of a function once", () => {
    const root = repo(
      engineWith(
        "export function pick(key: string): string;",
        "export function pick(key: number): number;",
        "export function pick(key: string | number): string | number {",
        "  return key;",
        "}",
      ),
    );
    const lines = renderedFile(root, "api/framework-engine.md").split("\n");
    expect(lines.filter((line) => line.startsWith("function pick("))).toEqual([
      "function pick(key: string): string;",
      "function pick(key: number): number;",
    ]);
  });

  test("leaves out @internal declarations and members, and what only they reference", () => {
    const all = [...renderAgentDocs(repo()).values()].join("\n");
    expect(all).not.toContain("InternalOnly");
    expect(all).not.toContain("secretHook");
    expect(all).not.toContain("HiddenHook");
  });

  test("lists referenced but unexported types once in api/types.md", () => {
    const root = repo();
    const types = renderedFile(root, "api/types.md");
    expect(types).toContain("type Sizing = {\n  width: number;\n};");
    expect(types).not.toContain("ListColumnSpec");
    expect(renderedFile(root, "api/framework-engine.md")).toContain(
      "type ListColumnSpec = { // One list column.",
    );
  });

  test("lists an unexported const that an exported type reaches through typeof", () => {
    const root = repo(
      engineWith(
        "const TONE_KEYS = ['calm', 'loud'] as const;",
        "export type ToneKey = (typeof TONE_KEYS)[number];",
      ),
    );
    expect(renderedFile(root, "api/types.md")).toContain("TONE_KEYS");
  });

  test("renders public accessors of exported classes and their types", () => {
    const root = repo(
      engineWith(
        "type StateSnapshot = { phase: string };",
        "type StateInput = { phase: string; force: boolean };",
        "export class StateHolder {",
        "  get state(): StateSnapshot { return { phase: 'x' }; }",
        "  set input(value: StateInput) {}",
        "  private get hidden(): number { return 1; }",
        "}",
      ),
    );
    const engine = renderedFile(root, "api/framework-engine.md");
    expect(engine).toContain("  state: StateSnapshot;\n");
    expect(engine).toContain("  input: StateInput;\n");
    expect(engine).not.toContain("hidden");
    const types = renderedFile(root, "api/types.md");
    expect(types).toContain("StateSnapshot");
    expect(types).toContain("StateInput");
  });

  test("points a later entry point at the file that already documents a shared export", () => {
    expect(renderedFile(repo(), "api/framework-ui-types.md")).toContain(
      "Also exported here, documented in `api/framework-engine.md`: `DemoScreenOptions`",
    );
  });

  test("indexes every entry point and writes no absolute paths", () => {
    const root = repo();
    const docs = renderAgentDocs(root);
    expect(docs.get("api.md")).toContain(
      "| `@cosmicdrift/kumiko-renderer/web` | `api/renderer-web.md` | 0 |",
    );
    for (const content of docs.values()) {
      expect(content).not.toContain(root);
      expect(content).not.toContain("import(");
    }
  });

  test.each<[string, Record<string, string>, RegExp]>([
    [
      "an entry point is missing from the package exports",
      {
        "packages/dev-server/package.json": JSON.stringify({
          name: "@cosmicdrift/kumiko-dev-server",
          exports: {},
        }),
      },
      /exports\["\.\/testing"\]\.types/,
    ],
    [
      "a re-export does not resolve",
      { "packages/framework/src/db/index.ts": 'export { gone } from "./missing.ts";\n' },
      /cannot resolve re-export "\.\/missing\.ts"/,
    ],
  ])("fails when %s", (_name, overrides, error) => {
    const root = repo(overrides);
    expect(() => renderAgentDocs(root)).toThrow(error);
  });
});

describe("firstSentence", () => {
  test("does not end a sentence at an article reference", () => {
    expect(firstSentence("GDPR (Art. 20) export. More text.")).toBe("GDPR (Art. 20) export.");
  });
});

describe("agent docs feature index", () => {
  const index = (overrides?: Record<string, string>) =>
    renderedFile(repo(overrides), "features-index.md");

  test.each<[string, Record<string, string>, string]>([
    [
      "lists purpose, the factory named after the feature and its requirements",
      {},
      '- `mail`: Sends mail through a provider.\n  `import { createMailFeature } from "@cosmicdrift/kumiko-bundled-features/mail"`; requires `jobs`, `secrets`',
    ],
    [
      "derives the flag call when an exported factory switches to the defining one",
      {},
      '  `import { createMailFeature } from "@cosmicdrift/kumiko-bundled-features/mail"`, call `createMailFeature({ fromEnv: true })`',
    ],
    [
      "lists every factory of the subpath when the defining one is not exported",
      mailFeature(
        'function build() { return defineFeature("mail", () => {}); }',
        "export function createMailFeature() {}",
        "export function createMailTestFeature() {}",
      ),
      "`import { createMailFeature, createMailTestFeature } from",
    ],
    [
      "says so when no package export provides a factory",
      mailFeature(
        'function build() { return defineFeature("mail", () => {}); }',
        "export const mailLabels = {};",
      ),
      "  Import: no factory found in the package exports; requires",
    ],
    [
      "names the factory that answers the feature as one of its fields",
      mailFeature(
        'function build() { return defineFeature("mail", () => {}); }',
        "export function createMail() { return { feature: build() }; }",
      ),
      "call `createMail(…).feature`",
    ],
    [
      "imports a feature exported as a constant by its own name",
      mailFeature(
        'export const mailFeature = defineFeature("mail", () => {});',
        "export function createOtherFeature() {}",
      ),
      "`import { mailFeature } from",
    ],
  ])("%s", (_name, overrides, expected) => {
    expect(index(overrides)).toContain(expected);
  });

  test.each<[string, Record<string, string>, string]>([
    [
      "does not derive a flag call from an inverted comparison",
      mailFeature(
        'const MAIL_ENV_FEATURE = "mail-env";',
        "function createMailEnvFeature() { return defineFeature(MAIL_ENV_FEATURE, () => {}); }",
        "export function createMailFeature(options = {}) {",
        '  return options.fromEnv !== true ? defineFeature("mail", () => {}) : createMailEnvFeature();',
        "}",
      ),
      "call `createMailFeature(",
    ],
    ["leaves out features that no package defines", {}, "sample-labels"],
  ])("%s", (_name, overrides, unexpected) => {
    expect(index(overrides)).not.toContain(unexpected);
  });
});
