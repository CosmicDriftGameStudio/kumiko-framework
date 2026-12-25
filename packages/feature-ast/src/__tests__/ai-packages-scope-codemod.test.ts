import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  aiPackagesScopeCodemod,
  transformAiPackagesScopeSource,
} from "../scripts/codemod/ai-packages-scope.ts";
import { runCodemod } from "../scripts/codemod/codemod-support.ts";

const OLD = "@cosmicdriftgamestudio/kumiko-";
const NEW = "@cosmicdrift/kumiko-";
const MOVED = [
  "ai-foundation",
  "ai-agent",
  "ai-tasks",
  "ai-pipeline",
  "ai-provider-anthropic",
  "ai-provider-openai-compat",
  "prompt-store",
  "oauth-server",
];
const UNTOUCHED = [
  `${OLD}ai-generate`,
  `${OLD}ai-patch`,
  `${OLD}document-ingest-provider-pdf`,
  `${OLD}ad-reward`,
  `${OLD}ai-agent-extra`,
];

const transform = (source: string, file = "source.ts") =>
  transformAiPackagesScopeSource(source, file);

describe("ai-packages-scope codemod: TypeScript", () => {
  it.each(MOVED)("renames %s with and without a subpath", (name) => {
    const result = transform(
      `import a from "${OLD}${name}";\nimport b from '${OLD}${name}/web/x';\n`,
    );
    expect(result.output).toBe(
      `import a from "${NEW}${name}";\nimport b from '${NEW}${name}/web/x';\n`,
    );
    expect(result.rewrites).toHaveLength(2);
    expect(result.manual).toEqual([]);
  });

  it.each([
    ["re-export", `export * from "NAME";`],
    ["named re-export", `export { a } from "NAME";`],
    ["type import", `import type { A } from "NAME";`],
    ["import type expression", `type A = import("NAME").A;`],
    ["dynamic import", `await import("NAME");`],
    ["require", `require("NAME");`],
    ["mock.module", `mock.module("NAME", () => ({}));`],
    ["declare module", `declare module "NAME" {}`],
    ["plain string", `const packages = ["NAME"];`],
    ["template without substitution", "const name = `NAME`;"],
  ])("renames a %s", (_kind, template) => {
    const result = transform(template.replace("NAME", `${OLD}ai-agent`));
    expect(result.output).toBe(template.replace("NAME", `${NEW}ai-agent`));
    expect(result.rewrites).toHaveLength(1);
  });

  it("renames JSX attribute strings in tsx", () => {
    const result = transform(`export const a = <Pkg name="${OLD}ai-tasks" />;`, "a.tsx");
    expect(result.output).toContain(`name="${NEW}ai-tasks"`);
  });

  it.each(UNTOUCHED)("leaves %s alone", (name) => {
    const source = `import a from "${name}";\nimport b from "${name}/sub";\n`;
    expect(transform(source)).toEqual({ output: source, rewrites: [], manual: [] });
  });

  it("reports mentions it does not rewrite", () => {
    const result = transform(
      `// see ${OLD}ai-agent.\nconst path = "node_modules/${OLD}ai-tasks/src";\n`,
    );
    expect(result.rewrites).toEqual([]);
    expect(result.manual.map((site) => site.line)).toEqual([1, 2]);
  });
});

describe("ai-packages-scope codemod: CSS", () => {
  it("renames @import and @source lines, also inside node_modules paths", () => {
    const source = `@import "${OLD}ai-agent/styles.css";\n  @source "../../node_modules/${OLD}ai-tasks/src/**/*.tsx";\n@source "../node_modules/${OLD}oauth-server";\n`;
    const result = transform(source, "app.css");
    expect(result.output).toBe(source.replaceAll(OLD, NEW));
    expect(result.rewrites).toHaveLength(3);
    expect(result.manual).toEqual([]);
  });

  it("leaves the packages that did not move alone", () => {
    const source = UNTOUCHED.map((name) => `@import "${name}/styles.css";`).join("\n");
    expect(transform(source, "app.css")).toEqual({ output: source, rewrites: [], manual: [] });
  });
});

describe("ai-packages-scope codemod: package.json", () => {
  const manifest = (body: Record<string, unknown>) => `${JSON.stringify(body, null, 2)}\n`;

  it("renames keys in every dependency section, takes the framework version and sorts", () => {
    const source = manifest({
      name: "app",
      dependencies: {
        "@cosmicdrift/kumiko-framework": "0.431.0",
        [`${OLD}ai-agent`]: "1.2.3",
        hono: "4.0.0",
      },
      devDependencies: { [`${OLD}ai-tasks`]: "1.2.3" },
      peerDependencies: { [`${OLD}ai-pipeline`]: "*" },
      optionalDependencies: { [`${OLD}prompt-store`]: "1.0.0" },
      overrides: { [`${OLD}oauth-server`]: "1.0.0", zod: "4.0.0" },
    });
    const result = transform(source, "/app/package.json");
    expect(result.output).toBe(
      manifest({
        name: "app",
        dependencies: {
          [`${NEW}ai-agent`]: "0.431.0",
          "@cosmicdrift/kumiko-framework": "0.431.0",
          hono: "4.0.0",
        },
        devDependencies: { [`${NEW}ai-tasks`]: "0.431.0" },
        peerDependencies: { [`${NEW}ai-pipeline`]: "0.431.0" },
        optionalDependencies: { [`${NEW}prompt-store`]: "0.431.0" },
        overrides: { [`${NEW}oauth-server`]: "0.431.0", zod: "4.0.0" },
      }),
    );
    expect(result.manual).toEqual([]);
  });

  it("keeps the version and warns without a framework entry", () => {
    const source = manifest({ dependencies: { [`${OLD}ai-agent`]: "1.2.3" } });
    const result = transform(source, "/app/package.json");
    expect(result.output).toBe(manifest({ dependencies: { [`${NEW}ai-agent`]: "1.2.3" } }));
    expect(result.manual).toHaveLength(1);
    expect(result.manual[0]?.description).toContain("keeps its old version");
  });

  it("does not reformat anything outside the touched section", () => {
    const source = `{\n\t"files": ["a", "b"],\n\t"dependencies": {\n\t\t"${OLD}ai-agent": "1"\n\t}\n}`;
    expect(transform(source, "package.json").output).toBe(source.replace(OLD, NEW));
  });

  it("drops the old key when the new name is already listed", () => {
    const source = manifest({
      dependencies: { [`${NEW}ai-agent`]: "0.431.0", [`${OLD}ai-agent`]: "1.2.3" },
    });
    expect(transform(source, "package.json").output).toBe(
      manifest({ dependencies: { [`${NEW}ai-agent`]: "0.431.0" } }),
    );
  });

  it("leaves the packages that did not move alone", () => {
    const source = manifest({
      dependencies: Object.fromEntries(UNTOUCHED.map((name) => [name, "1.0.0"])),
    });
    expect(transform(source, "package.json")).toEqual({ output: source, rewrites: [], manual: [] });
  });
});

describe("ai-packages-scope codemod: whole directory", () => {
  let root = "";
  const files: Record<string, string> = {
    "src/a.ts": `import a from "${OLD}ai-agent";\n`,
    "src/types.d.ts": `declare module "${OLD}ai-tasks" {}\n`,
    "src/app.css": `@import "${OLD}ai-agent/styles.css";\n`,
    "apps/web/package.json": `{\n  "dependencies": {\n    "${OLD}ai-agent": "1.0.0",\n    "@cosmicdrift/kumiko-framework": "0.431.0"\n  }\n}\n`,
    "node_modules/x/package.json": `{ "dependencies": { "${OLD}ai-agent": "1.0.0" } }\n`,
    "bunfig.toml": `"${OLD}ai-agent"\n`,
  };
  const read = () =>
    Object.fromEntries(
      Object.keys(files).map((file) => [file, readFileSync(join(root, file), "utf8")]),
    );
  const run = async (...flags: string[]) => {
    const log = spyOn(console, "log").mockImplementation(() => {});
    try {
      const argv = [root, "--no-format", ...flags];
      const exitCode = await runCodemod(aiPackagesScopeCodemod(argv), argv);
      return { exitCode, output: log.mock.calls.join("\n") };
    } finally {
      log.mockRestore();
    }
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "ai-packages-scope-"));
    for (const dir of ["src", "apps/web", "node_modules/x"])
      mkdirSync(join(root, dir), { recursive: true });
    for (const [file, content] of Object.entries(files)) writeFileSync(join(root, file), content);
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it.each(["js", "jsx", "mjs", "cjs", "mts", "cts"])("rewrites .%s files", async (extension) => {
    const file = join(root, `src/x.${extension}`);
    writeFileSync(file, `import a from "${OLD}ai-agent";\n`);
    await run();
    expect(readFileSync(file, "utf8")).toBe(`import a from "${NEW}ai-agent";\n`);
  });

  it("inherits the framework version from a package.json further up, or keeps the old one", async () => {
    const nested = join(root, "apps/web/server/package.json");
    const orphan = join(root, "src/package.json");
    mkdirSync(join(root, "apps/web/server"));
    for (const file of [nested, orphan]) {
      writeFileSync(file, `{ "dependencies": { "${OLD}ai-agent": "1.0.0" } }\n`);
    }
    const { output } = await run();
    expect(readFileSync(nested, "utf8")).toBe(
      `{ "dependencies": { "${NEW}ai-agent": "0.431.0" } }\n`,
    );
    expect(readFileSync(orphan, "utf8")).toBe(
      `{ "dependencies": { "${NEW}ai-agent": "1.0.0" } }\n`,
    );
    expect(output).toContain("manual: 1");
  });

  it("lists the sites and writes nothing with --dry-run", async () => {
    const { exitCode, output } = await run("--dry-run");
    expect(exitCode).toBe(0);
    expect(output).toContain("rewritable: 4 site(s) in 4 file(s)");
    expect(read()).toEqual(files);
  });

  it("rewrites every kind outside node_modules and changes nothing on a second run", async () => {
    await run();
    const first = read();
    for (const file of ["src/a.ts", "src/types.d.ts", "src/app.css", "apps/web/package.json"]) {
      expect(first[file]).not.toContain(OLD);
    }
    expect(first["node_modules/x/package.json"]).toBe(files["node_modules/x/package.json"]);
    expect(first["bunfig.toml"]).toBe(files["bunfig.toml"]);
    const second = await run();
    expect(second.output).toContain("rewritten: 0 site(s)");
    expect(read()).toEqual(first);
  });
});
