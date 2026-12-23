// Unit tests for the test-stack-drift guard helpers. Synthetic in-memory
// ts-morph sources exercise the detection independent of the running monorepo,
// and the file-match predicate pins which integration suffixes are scanned.

import { describe, expect, test } from "bun:test";
import { Project, type SourceFile } from "ts-morph";
import { isIntegrationTestFile, scanFile } from "../guard-test-stack-drift";

function parseSource(file: string, source: string): SourceFile {
  const project = new Project({
    skipAddingFilesFromTsConfig: true,
    useInMemoryFileSystem: true,
  });
  return project.createSourceFile(file, source);
}

const integrationFile = "/repo/packages/framework/src/feature.integration.test.ts";
const dispatcherImport = 'import { createDispatcher } from "@cosmicdrift/kumiko-framework";';
const parallelStack = `${dispatcherImport}\nconst dispatcher = createDispatcher({});`;
const ignoreMarker =
  "// kumiko-lint-ignore-file test-stack-drift pure unit harness without any server";

function scan(source: string) {
  return scanFile(parseSource(integrationFile, source));
}

describe("isIntegrationTestFile", () => {
  test.each<[string, boolean]>([
    ["x.integration.test.ts", true],
    ["x.integration.ts", true],
    ["x.test.ts", false],
    ["x.ts", false],
  ])("%s matches: %p", (file, expected) => {
    expect(isIntegrationTestFile(`/repo/packages/framework/src/${file}`)).toBe(expected);
  });
});

describe("scanFile", () => {
  test.each<[string, string]>([
    [
      "a marker inside a string literal",
      `${dispatcherImport}
const fixture = "// kumiko-lint-ignore-file test-stack-drift fixture payload";
const dispatcher = createDispatcher({});`,
    ],
    [
      "the marker after the first statement",
      `${dispatcherImport}\n${ignoreMarker}\nconst dispatcher = createDispatcher({});`,
    ],
    [
      "the retired @no-server-stack marker",
      `// @no-server-stack: pure redis adapter test, no server needed\n${parallelStack}`,
    ],
  ])("%s does not opt the file out", (_name, source) => {
    expect(scan(source)).not.toBeNull();
  });

  test.each<[string, string]>([
    ["a real comment marker", `${ignoreMarker}\n${parallelStack}`],
    [
      "the file-wide ignore marker",
      `// kumiko-lint-ignore-file test-stack-drift pure redis adapter test, no server needed
${parallelStack}`,
    ],
    [
      "an aliased setupTestStack import as server entrypoint",
      `import { setupTestStack as stack } from "@cosmicdrift/kumiko-testing/helpers";
${dispatcherImport}
const s = stack();
const dispatcher = createDispatcher({});`,
    ],
    [
      "going through buildServer",
      `import { buildServer } from "@cosmicdrift/kumiko-framework";
import { createOutboxPoller } from "@cosmicdrift/kumiko-framework";
const server = buildServer({});
const poller = createOutboxPoller({});`,
    ],
    ["no pipeline internals", `import { connect } from "node:net";\nconst socket = connect(5432);`],
  ])("permits %s", (_name, source) => {
    expect(scan(source)).toBeNull();
  });

  test.each(["setupTestStack", "setupTestStackForSuite"])(
    "permits an integration test that goes through %s",
    (entrypoint) => {
      const source = `import { ${entrypoint} } from "@cosmicdrift/kumiko-testing/helpers";
${dispatcherImport}
const stack = ${entrypoint}();
const dispatcher = createDispatcher({});`;
      expect(scan(source)).toBeNull();
    },
  );

  test("blocks a .integration.test.ts that builds a parallel stack", () => {
    const violation = scan(`${dispatcherImport}
import { createOutboxPoller } from "@cosmicdrift/kumiko-framework";
import { createLifecycleHooks } from "@cosmicdrift/kumiko-framework";

const dispatcher = createDispatcher({});
const poller = createOutboxPoller({});
const hooks = createLifecycleHooks({});`);
    expect(violation).not.toBeNull();
    const names = violation?.forbiddenCalls.map((c) => c.name).sort();
    expect(names).toEqual(["createDispatcher", "createLifecycleHooks", "createOutboxPoller"]);
  });

  test("flags an aliased forbidden factory under its imported name", () => {
    const violation = scan(`import { createDispatcher as cd } from "@cosmicdrift/kumiko-framework";
const dispatcher = cd({});`);
    expect(violation?.forbiddenCalls.map((c) => c.name)).toEqual(["createDispatcher"]);
  });
});
