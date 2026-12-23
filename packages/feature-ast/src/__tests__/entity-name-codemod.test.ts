import { describe, expect, it } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Project } from "ts-morph";
import { transformEntityNames } from "../scripts/codemod/entity-name.ts";
import { createTypeAwareProject } from "../scripts/codemod/type-aware-project.ts";

const FIXTURES_DIR = join(import.meta.dir, "fixtures", "entity-name");

function projectOf(files: readonly string[]): Project {
  const project = createTypeAwareProject(undefined);
  for (const file of files) project.addSourceFileAtPath(file);
  return project;
}

// Every fixture imports the framework engine; one program for all fixtures, built and checked
// once at load, keeps each test to the transform instead of a multi-second program build.
const FIXTURE_PROJECT = projectOf(
  readdirSync(FIXTURES_DIR, { recursive: true, encoding: "utf-8" })
    .filter((entry) => entry.endsWith(".ts"))
    .map((entry) => join(FIXTURES_DIR, entry)),
);
FIXTURE_PROJECT.getProgram().compilerObject.getTypeChecker();

function transform(file: string) {
  return transformEntityNames(FIXTURE_PROJECT, [file]).get(resolve(file));
}

const read = (...path: string[]) => readFileSync(join(FIXTURES_DIR, ...path), "utf8");

// [fixture, rewrites, manual]
const FIXTURE_CASES: [string, number, number][] = [
  ["same-file", 4, 0],
  ["second-name", 3, 0],
  ["crud-and-executor", 6, 0],
  ["inline-untouched", 0, 0],
  ["unresolved", 1, 2],
  ["inline-create-entity", 16, 0],
  ["name-expression", 4, 2],
  ["already-named", 7, 0],
  ["resolved-identifier", 10, 0],
  ["site-form", 4, 0],
  ["shared-helper", 0, 2],
];

describe("entity-name codemod fixtures", () => {
  it.each(FIXTURE_CASES)("%s: output matches the expected file", (name, rewrites, manual) => {
    const result = transform(join(FIXTURES_DIR, `${name}.input.ts`));
    expect(result?.output).toBe(read(`${name}.expected.ts`));
    expect(result?.rewrites ?? []).toHaveLength(rewrites);
    expect(result?.manual ?? []).toHaveLength(manual);
  });

  it.each(FIXTURE_CASES)(
    "%s: a second run on the expected file changes nothing",
    (name, _rewrites, manual) => {
      const second = transform(join(FIXTURES_DIR, `${name}.expected.ts`));
      expect(second?.output).toBe(read(`${name}.expected.ts`));
      expect(second?.rewrites ?? []).toHaveLength(0);
      expect(second?.manual ?? []).toHaveLength(manual);
    },
  );
});

describe("entity-name codemod across files", () => {
  const dir = join(FIXTURES_DIR, "cross-file-entity");
  const entityFile = join(dir, "entity.ts");
  const featureFile = join(dir, "feature.ts");

  it("writes the name into the entity file and drops it at the use in another file", () => {
    const results = transformEntityNames(FIXTURE_PROJECT, [entityFile, featureFile]);
    expect(results.get(resolve(entityFile))?.output).toBe(
      read("cross-file-entity", "expected", "entity.ts"),
    );
    expect(results.get(resolve(featureFile))?.output).toBe(
      read("cross-file-entity", "expected", "feature.ts"),
    );
  });

  it("reports the unresolved cases with the reason", () => {
    const result = transform(join(FIXTURES_DIR, "unresolved.input.ts"));
    const reasons = (result?.manual ?? []).map((site) => site.description);
    expect(reasons).toHaveLength(2);
    for (const reason of reasons) expect(reason).toContain("name is not a string literal");
  });
});
