import { describe, expect, test } from "bun:test";
import { parseSourceFile } from "../parse.ts";
import { renderFeatureFile } from "../render.ts";
import { memoryProject, parseSource } from "./source-fixtures.ts";

function parseOptions(options: string) {
  return parseSource(`
const EXT_MY_EXTENSION = "my-extension";
defineFeature("fn-options", (r) => {
  r.applyExtension({ name: EXT_MY_EXTENSION, entity: "photo", ${options} });
});
`);
}

const FUNCTION_VALUES: [string, string][] = [
  ["typed arrow", "(x: Foo) => x.bar"],
  ["untyped arrow", "(x) => x.bar"],
  ["async arrow", "async (x) => await x.bar()"],
  ["function expression", "function (a) { return a + 1; }"],
];

describe("useExtension options with function values", () => {
  test.each(FUNCTION_VALUES)("%s: keys stay visible and the function is __raw", (_label, fn) => {
    const result = parseOptions(`label: "x", isPublic: ${fn}`);
    expect(result.errors).toEqual([]);
    expect(result.patterns).toHaveLength(1);
    expect(result.patterns[0]).toMatchObject({
      kind: "useExtension",
      options: { label: "x", isPublic: { __raw: fn } },
    });
  });

  test.each(FUNCTION_VALUES)("%s: render roundtrip keeps the function text", (_label, fn) => {
    const rendered = renderFeatureFile({
      featureName: "fn-options",
      patterns: parseOptions(`isPublic: ${fn}`).patterns,
      imports: ['const EXT_MY_EXTENSION = "my-extension";'],
    });
    expect(rendered).toContain(fn);
    const second = parseSource(rendered);
    expect(second.errors).toEqual([]);
    expect(second.patterns[0]).toMatchObject({ options: { isPublic: { __raw: fn } } });
  });
});

describe("useExtension name imported from a package specifier", () => {
  test("reads the name from an `export declare const` literal type in a .d.ts", () => {
    const project = memoryProject();
    const fs = project.getFileSystem();
    const pkg = "/node_modules/ext-pkg";
    fs.writeFileSync(
      `${pkg}/package.json`,
      JSON.stringify({ name: "ext-pkg", types: "./index.d.ts" }),
    );
    fs.writeFileSync(`${pkg}/index.d.ts`, 'export { EXT_FROM_DTS } from "./names.js";\n');
    fs.writeFileSync(`${pkg}/names.d.ts`, 'export declare const EXT_FROM_DTS: "from-dts";\n');
    const sf = project.createSourceFile(
      "/app/feature.ts",
      `
import { EXT_FROM_DTS } from "ext-pkg";
defineFeature("pkg-name", (r) => {
  r.applyExtension({ name: EXT_FROM_DTS, entity: "photo", isPublic: () => true });
});
`,
    );
    const result = parseSourceFile(sf);
    expect(result.errors).toEqual([]);
    expect(result.patterns[0]).toMatchObject({
      kind: "useExtension",
      extensionName: "from-dts",
      extensionNameRaw: "EXT_FROM_DTS",
    });
  });
});

describe("r.secret options with function values", () => {
  test.each<[string, string]>([
    ["expression arrow without parameter", '() => "••••••••"'],
    ["block body with parameter", "(plaintext) => { return plaintext.slice(0, 2); }"],
  ])("%s: parsed as __raw and render roundtrip is stable", (_label, redact) => {
    const first = parseSource(`
defineFeature("secret-fn", (r) => {
  r.secret({ name: "api-key", label: "API key", redact: ${redact} });
});
`);
    expect(first.errors).toEqual([]);
    expect(first.patterns[0]).toMatchObject({
      kind: "secret",
      shortName: "api-key",
      options: { label: "API key", redact: { __raw: redact } },
    });
    const rendered = renderFeatureFile({
      featureName: "secret-fn",
      patterns: first.patterns,
      imports: [],
    });
    expect(rendered).toContain(redact);
    const second = parseSource(rendered);
    expect(second.errors).toEqual([]);
    expect(second.patterns[0]).toMatchObject({ options: { redact: { __raw: redact } } });
  });

  test("metric options still reject function values", () => {
    const result = parseSource(
      'defineFeature("m", (r) => { r.metric({ name: "x", help: "h", fn: () => 1 }); });',
    );
    expect(result.errors).not.toEqual([]);
  });
});
