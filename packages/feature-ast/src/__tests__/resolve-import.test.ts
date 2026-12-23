import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import { Project, type SourceFile } from "ts-morph";
import {
  findImportBindingForLocalName,
  resolveExportedVariable,
  resolveModuleFile,
} from "../extractors/resolve-import.ts";
import { resolveSameFileObjectLiteral } from "../extractors/shared.ts";
import { parseFeatureFile, parseSourceFile } from "../parse.ts";
import { featureSource, memoryProject, sourceFile } from "./source-fixtures.ts";

const fixturePath = (name: string) => resolve(__dirname, "fixtures", name);

function loadFixture(name: string): SourceFile {
  const project = new Project({
    skipAddingFilesFromTsConfig: true,
    skipFileDependencyResolution: true,
  });
  return project.addSourceFileAtPath(fixturePath(name));
}

const load = (name: string) => loadFixture(`resolve-import/${name}.ts`);

describe("resolveModuleFile", () => {
  test("resolves a relative specifier to the real source file", () => {
    const resolved = resolveModuleFile(load("entry"), "./star-barrel");
    expect(String(resolved?.getFilePath())).toBe(fixturePath("resolve-import/star-barrel.ts"));
  });

  test("returns undefined for an unresolvable package", () => {
    const specifier = "@totally-unresolvable/not-a-real-package";
    expect(resolveModuleFile(load("entry"), specifier)).toBeUndefined();
  });
});

describe("findImportBindingForLocalName", () => {
  test("follows an aliased named import to the module's original export name", () => {
    const binding = findImportBindingForLocalName(load("entry"), "RENAMED");
    expect(binding).toEqual({ moduleSpecifier: "./star-barrel", importedName: "ALIASED" });
  });

  test("returns undefined for a name with no import declaration", () => {
    expect(findImportBindingForLocalName(load("entry"), "NOT_IMPORTED")).toBeUndefined();
  });
});

describe("resolveExportedVariable", () => {
  test("follows a cross-file aliased re-export (export { X as Y } from ...)", () => {
    const decl = resolveExportedVariable(load("alias-reexport"), "ALIASED");
    expect(decl?.getName()).toBe("ORIGIN_VALUE");
    expect(decl?.getInitializer()?.getText()).toContain("origin-value");
  });

  test("follows an export * barrel to a nested aliased re-export", () => {
    const decl = resolveExportedVariable(load("star-barrel"), "ALIASED");
    expect(decl?.getName()).toBe("ORIGIN_VALUE");
  });

  test("follows a local re-export of an imported binding (import + export {} with no from)", () => {
    const decl = resolveExportedVariable(load("local-rebind"), "LOCAL_EXPORT");
    expect(decl?.getName()).toBe("ORIGIN_VALUE");
    expect(String(decl?.getSourceFile().getFilePath())).toBe(
      fixturePath("resolve-import/origin.ts"),
    );
  });

  test("terminates instead of looping forever on a mutual export * cycle", () => {
    expect(resolveExportedVariable(load("cycle-a"), "NOTHING_EXPORTED_HERE")).toBeUndefined();
  });

  test("returns undefined for a name that is never exported anywhere in the chain", () => {
    expect(resolveExportedVariable(load("star-barrel"), "DOES_NOT_EXIST")).toBeUndefined();
  });
});

const OUTER_NAME = { preamble: 'const NAME = "outer";\n' };

function expectUnresolved(sf: SourceFile): void {
  const result = parseSourceFile(sf);
  expect(result.patterns).toEqual([]);
  expect(result.errors).toEqual([expect.objectContaining({ methodName: "extendsRegistrar" })]);
}

describe("same-file shadowing (regression for the getSymbol()/getDefinitionNodes() removal)", () => {
  test("an inner const declared inside setup() shadows a same-named outer const", () => {
    const body = '  const NAME = "inner";\n  r.extendsRegistrar(NAME, {});';
    const result = parseSourceFile(sourceFile(featureSource(body, OUTER_NAME)));
    expect(result.errors).toEqual([]);
    expect(result.patterns).toMatchObject([{ kind: "extendsRegistrar", extensionName: "inner" }]);
  });

  test("a non-literal inner const shadows a same-named import instead of its value", () => {
    const project = memoryProject();
    project.createSourceFile("names.ts", `export const NAME = "imported";\n`);
    const body = "  const NAME = compute();\n  r.extendsRegistrar(NAME, {});";
    const source = featureSource(body, { preamble: 'import { NAME } from "./names";\n' });
    expectUnresolved(project.createSourceFile("shadow-import.ts", source));
  });

  test.each<[string, string]>([
    [
      "a function parameter",
      'function wrap(NAME) { r.extendsRegistrar(NAME, {}); }\n  wrap("shadowed-by-param");',
    ],
    [
      "a destructured parameter",
      "const run = ({ NAME }) => { r.extendsRegistrar(NAME, {}); };\n  run({ NAME: 'x' });",
    ],
    [
      "a destructured local const",
      "const { NAME } = { NAME: 'x' };\n  r.extendsRegistrar(NAME, {});",
    ],
    ["an array-destructured local const", "const [NAME] = ['x'];\n  r.extendsRegistrar(NAME, {});"],
    ["a for...of variable", "for (const NAME of ['x']) { r.extendsRegistrar(NAME, {}); }"],
    ["a for...in variable", "for (const NAME in { x: 1 }) { r.extendsRegistrar(NAME, {}); }"],
    ["a classic for variable", "for (let NAME = 'x'; ; ) { r.extendsRegistrar(NAME, {}); break; }"],
    ["a catch variable", "try { throw 1; } catch (NAME) { r.extendsRegistrar(NAME, {}); }"],
    ["a method parameter", "const o = { m(NAME) { r.extendsRegistrar(NAME, {}); } };\n  o.m('x');"],
    [
      "a constructor parameter",
      "class C { constructor(NAME) { r.extendsRegistrar(NAME, {}); } }\n  new C('x');",
    ],
    [
      "an accessor parameter",
      "const o = { set v(NAME) { r.extendsRegistrar(NAME, {}); } };\n  o.v = 'x';",
    ],
  ])("%s shadows an outer const instead of resolving to it", (_label, body) => {
    expectUnresolved(sourceFile(featureSource(`  ${body}`, OUTER_NAME)));
  });
});

function referenceIn(files: Record<string, string>) {
  const project = memoryProject();
  for (const [name, content] of Object.entries(files)) project.createSourceFile(name, content);
  const sf = project.getSourceFileOrThrow("use.ts");
  return sf.getVariableDeclarationOrThrow("x").getInitializerOrThrow();
}

describe("resolveSameFileObjectLiteral", () => {
  test("does not follow an imported binding into another file", () => {
    const reference = referenceIn({
      "config.ts": "export const CONFIG = { a: 1 };",
      "use.ts": 'import { CONFIG } from "./config";\nconst x = CONFIG;\n',
    });
    expect(resolveSameFileObjectLiteral(reference)).toBeUndefined();
  });

  test("resolves a same-file const to its object literal", () => {
    const reference = referenceIn({ "use.ts": "const CONFIG = { a: 1 };\nconst x = CONFIG;\n" });
    expect(resolveSameFileObjectLiteral(reference)?.getText()).toBe("{ a: 1 }");
  });
});

describe("parseFeatureFile resolves cross-file constants without a Program", () => {
  test("an aliased export-star event-name constant and registrar wrapper both resolve", () => {
    const result = parseFeatureFile(fixturePath("cross-file-alias-chain/feature.ts"));
    expect(result.errors).toEqual([]);
    expect(result.patterns.map((p) => p.kind)).toEqual(["defineEvent", "nav"]);
    expect(result.patterns[0]).toMatchObject({ eventName: "session-revoked" });
    expect(result.patterns[1]).toMatchObject({ kind: "nav", definition: { id: "aliased" } });
  });
});
