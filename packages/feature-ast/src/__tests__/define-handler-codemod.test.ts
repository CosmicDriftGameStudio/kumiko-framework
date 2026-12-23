import { describe, expect, it } from "bun:test";
import { Project } from "ts-morph";
import { transformDefineHandlers } from "../scripts/codemod/define-handler.ts";
import { ENGINE, replaced } from "./source-fixtures.ts";

const FILE = "/repo/src/billing/handlers/sample.write.ts";
const WRITE_TYPE_IMPORT = `import type { WriteHandlerDef } from "${ENGINE}";`;
const QUERY_TYPE_IMPORT = `import type { QueryHandlerDef } from "${ENGINE}";`;
const WRITE_VALUE_IMPORT = `import { defineWriteHandler } from "${ENGINE}";`;
const QUERY_VALUE_IMPORT = `import { defineQueryHandler } from "${ENGINE}";`;
const ZOD_IMPORT = `import { z } from "zod";`;
const ADMIN = `  access: { roles: ["Admin"] },`;
const NOOP = `  handler: async () => ({ isSuccess: true as const, data: {} }),`;
const EMPTY_SCHEMA = `const schema = z.object({});`;
const ID_SCHEMA = `const schema = z.object({ id: z.string() });`;

const lines = (...rows: readonly string[]): string => `${rows.join("\n")}\n`;

function constHandler(name: string, ...fields: readonly string[]): string[] {
  return [`export const ${name}: WriteHandlerDef = {`, `  name: "${name}",`, ...fields, `};`];
}

// The three edits every annotated handler const goes through.
function converted(input: string): string {
  return replaced(
    input,
    [WRITE_TYPE_IMPORT, WRITE_VALUE_IMPORT],
    [": WriteHandlerDef = {", " = defineWriteHandler({"],
    ["\n};\n", "\n});\n"],
  );
}

function transformFiles(sources: Readonly<Record<string, string>>) {
  const project = new Project({ useInMemoryFileSystem: true });
  for (const [path, source] of Object.entries(sources)) project.createSourceFile(path, source);
  return transformDefineHandlers(project, Object.keys(sources));
}

function transformOne(source: string) {
  return (
    transformFiles({ [FILE]: source }).get(FILE) ?? { output: source, rewrites: [], manual: [] }
  );
}

const CAST_MARKER =
  "    // @cast-boundary engine-payload: the dispatcher parsed it against schema\n";

function archiveHandler(...beforePayload: readonly string[]): string {
  return lines(
    WRITE_TYPE_IMPORT,
    ZOD_IMPORT,
    ``,
    ID_SCHEMA,
    `type Payload = z.infer<typeof schema>;`,
    ``,
    `export const archiveHandler: WriteHandlerDef = {`,
    `  name: "archive",`,
    `  schema,`,
    ADMIN,
    `  handler: async (event) => {`,
    ...beforePayload,
    `    const payload = event.payload as Payload;`,
    `    return { isSuccess: true as const, data: { id: payload.id } };`,
    `  },`,
    `};`,
  );
}

function convertedArchive(input: string): string {
  return replaced(
    converted(input),
    ["type Payload = z.infer<typeof schema>;\n", ""],
    [CAST_MARKER, ""],
    ["event.payload as Payload;", "event.payload;"],
  );
}

const ARCHIVE = archiveHandler(CAST_MARKER.trimEnd());
const COMMENTED_ARCHIVE = archiveHandler(
  "    // Archived rows stay readable for the audit trail.",
  CAST_MARKER.trimEnd(),
  "    // The id is never reused after archiving.",
);

const REPARSING_FACTORY = lines(
  QUERY_TYPE_IMPORT,
  `import { MAX_LIST_LIMIT } from "./limits";`,
  ZOD_IMPORT,
  ``,
  `const schema = z.object({ limit: z.number().max(MAX_LIST_LIMIT) });`,
  ``,
  `export function createListQuery(): QueryHandlerDef {`,
  `  return {`,
  `    name: "list",`,
  `    schema,`,
  `  ${ADMIN}`,
  `    handler: async (query) => {`,
  `      const { limit } = schema.parse(query.payload);`,
  `      return { isSuccess: true as const, data: { limit } };`,
  `    },`,
  `  };`,
  `}`,
);

const ARROW_FACTORY = lines(
  QUERY_TYPE_IMPORT,
  ZOD_IMPORT,
  ``,
  EMPTY_SCHEMA,
  ``,
  `export const createPing = (): QueryHandlerDef => ({`,
  `  name: "ping",`,
  `  schema,`,
  ADMIN,
  NOOP,
  `});`,
);

const WRAPPED_FACTORY = lines(
  WRITE_TYPE_IMPORT,
  ZOD_IMPORT,
  ``,
  EMPTY_SCHEMA,
  ``,
  `function createBase(): WriteHandlerDef {`,
  `  return {`,
  `    name: "base",`,
  `    schema,`,
  `  ${ADMIN}`,
  `  ${NOOP}`,
  `  };`,
  `}`,
  ``,
  `export function createWrapped(): WriteHandlerDef {`,
  `  return createBase();`,
  `}`,
);

const SPREAD_AND_LINT_COMMENT = lines(
  WRITE_TYPE_IMPORT,
  ZOD_IMPORT,
  ``,
  EMPTY_SCHEMA,
  `const isPublic = true;`,
  ``,
  ...constHandler(
    "submit",
    `  schema,`,
    ADMIN,
    `  ...(isPublic && { tenantlessAnonymous: true }),`,
    `  // kumiko-lint-ignore complexity-budget: sequential steps`,
    NOOP,
  ),
);

const CAP_WRAPPED = lines(
  WRITE_TYPE_IMPORT,
  ZOD_IMPORT,
  `import { withCapEnforcement } from "./cap";`,
  ``,
  EMPTY_SCHEMA,
  ``,
  `const inner: WriteHandlerDef = {`,
  `  name: "inner",`,
  `  schema,`,
  ADMIN,
  NOOP,
  `};`,
  ``,
  `export const capped = withCapEnforcement(inner, registrar);`,
);

const TYPE_ONLY_NEIGHBOUR = lines(
  `import type { HandlerContext, WriteHandlerDef } from "${ENGINE}";`,
  ZOD_IMPORT,
  ``,
  ...constHandler(
    "touch",
    `  schema: z.object({}),`,
    ADMIN,
    `  handler: async (_event, ctx: HandlerContext) => ({ isSuccess: true as const, data: {} }),`,
  ),
);

const REWRITE_FIXTURES: ReadonlyArray<[string, string, string, number]> = [
  [
    "a const with a cast, its marker comment and the payload alias",
    ARCHIVE,
    convertedArchive(ARCHIVE),
    1,
  ],
  [
    "a marker line inside a comment block that also explains something else",
    COMMENTED_ARCHIVE,
    convertedArchive(COMMENTED_ARCHIVE),
    1,
  ],
  [
    "a factory whose handler re-parses the payload with its own schema",
    REPARSING_FACTORY,
    replaced(
      REPARSING_FACTORY,
      [QUERY_TYPE_IMPORT, QUERY_VALUE_IMPORT],
      ["(): QueryHandlerDef {", "() {"],
      ["return {\n    name", "return defineQueryHandler({\n    name"],
      ["\n  };\n}", "\n  });\n}"],
      ["schema.parse(query.payload)", "query.payload"],
    ),
    1,
  ],
  [
    "an arrow factory with an expression body",
    ARROW_FACTORY,
    replaced(
      ARROW_FACTORY,
      [QUERY_TYPE_IMPORT, QUERY_VALUE_IMPORT],
      ["(): QueryHandlerDef => ({", "() => defineQueryHandler({"],
    ),
    1,
  ],
  [
    "a wrapper that returns a converted factory (only the annotation goes)",
    WRAPPED_FACTORY,
    replaced(
      WRAPPED_FACTORY,
      [WRITE_TYPE_IMPORT, WRITE_VALUE_IMPORT],
      ["createBase(): WriteHandlerDef {", "createBase() {"],
      ["createWrapped(): WriteHandlerDef {", "createWrapped() {"],
      ["return {", "return defineWriteHandler({"],
      ["\n  };\n}", "\n  });\n}"],
    ),
    2,
  ],
  [
    "a conditional spread and a lint-ignore comment inside the handler",
    SPREAD_AND_LINT_COMMENT,
    converted(SPREAD_AND_LINT_COMMENT),
    1,
  ],
  ["a handler passed first to withCapEnforcement", CAP_WRAPPED, converted(CAP_WRAPPED), 1],
  [
    "a type-only import next to other specifiers",
    TYPE_ONLY_NEIGHBOUR,
    replaced(
      TYPE_ONLY_NEIGHBOUR,
      [
        "import type { HandlerContext, WriteHandlerDef }",
        "import { type HandlerContext, defineWriteHandler }",
      ],
      [": WriteHandlerDef = {", " = defineWriteHandler({"],
      ["\n};\n", "\n});\n"],
    ),
    1,
  ],
];

const CAST_MISMATCH_INPUT = lines(
  WRITE_TYPE_IMPORT,
  ZOD_IMPORT,
  ``,
  ID_SCHEMA,
  `const other = z.object({ count: z.number() });`,
  ``,
  ...constHandler(
    "mismatch",
    `  schema,`,
    ADMIN,
    `  handler: async (event) => {`,
    `    const payload = event.payload as z.infer<typeof other>;`,
    `    return { isSuccess: true as const, data: { count: payload.count } };`,
    `  },`,
  ),
);

const WRAPPED_STAYS = "not a registrar call, re-export or cap wrapper at";

// [name, input, reported line, reported description]
const UNCHANGED_FIXTURES: ReadonlyArray<[string, string, number, string]> = [
  [
    "a handler that spreads another handler",
    lines(
      WRITE_TYPE_IMPORT,
      `import { baseHandler } from "./base";`,
      ``,
      `export const wrapped: WriteHandlerDef = { ...baseHandler, name: "wrapped" };`,
    ),
    4,
    "WriteHandlerDef wrapped stays: the literal spreads another value into the handler",
  ],
  [
    "a dynamic schema",
    lines(
      WRITE_TYPE_IMPORT,
      `import { entity } from "./entity";`,
      `import { buildInsertSchema } from "./schema";`,
      ``,
      ...constHandler("insert", `  schema: buildInsertSchema(entity),`, ADMIN, NOOP),
    ),
    5,
    "WriteHandlerDef insert stays: the schema is built dynamically",
  ],
  [
    "a schema that is a local of the factory",
    lines(
      WRITE_TYPE_IMPORT,
      ZOD_IMPORT,
      ``,
      `export function createLocal(): WriteHandlerDef {`,
      `  ${EMPTY_SCHEMA}`,
      `  return {`,
      `    name: "local",`,
      `    schema,`,
      `  ${ADMIN}`,
      `  ${NOOP}`,
      `  };`,
      `}`,
    ),
    4,
    "WriteHandlerDef createLocal stays: the schema is built dynamically",
  ],
  [
    "a satisfies form",
    lines(
      WRITE_TYPE_IMPORT,
      ``,
      `export const checked = { name: "checked" } satisfies WriteHandlerDef;`,
    ),
    3,
    "WriteHandlerDef: satisfies/as form, type the handler by hand",
  ],
  [
    "an as form",
    lines(QUERY_TYPE_IMPORT, ``, `export const forced = { name: "forced" } as QueryHandlerDef;`),
    3,
    "QueryHandlerDef: satisfies/as form, type the handler by hand",
  ],
  [
    "a handler that is not an object literal",
    lines(
      WRITE_TYPE_IMPORT,
      `import { make } from "./make";`,
      ``,
      `export const made: WriteHandlerDef = make();`,
    ),
    4,
    "WriteHandlerDef: the initializer is not an object literal",
  ],
  [
    "a handler with excludedFields",
    lines(
      WRITE_TYPE_IMPORT,
      ZOD_IMPORT,
      ``,
      ...constHandler(
        "excluding",
        `  schema: z.object({}),`,
        `  excludedFields: ["secret"],`,
        ADMIN,
        NOOP,
      ),
    ),
    4,
    "WriteHandlerDef excluding stays: the literal carries excludedFields",
  ],
];

describe("define-handler codemod", () => {
  it.each(REWRITE_FIXTURES)("rewrites %s", (_name, input, expected, rewrites) => {
    const result = transformOne(input);
    expect(result.output).toBe(expected);
    expect(result.rewrites).toHaveLength(rewrites);
    expect(result.manual).toEqual([]);
  });

  it.each(REWRITE_FIXTURES)("%s: a second run changes nothing", (_name, _input, expected) => {
    const second = transformOne(expected);
    expect(second.output).toBe(expected);
    expect(second.rewrites).toEqual([]);
    expect(second.manual).toEqual([]);
  });

  it("converts the definition and keeps a cast on a foreign schema, reporting it", () => {
    const expected = converted(CAST_MISMATCH_INPUT);
    const result = transformOne(CAST_MISMATCH_INPUT);
    const castLine =
      CAST_MISMATCH_INPUT.split("\n").findIndex((row) => row.includes("event.payload as")) + 1;
    expect(result.output).toBe(expected);
    expect(result.rewrites).toHaveLength(1);
    expect(result.manual).toEqual([
      {
        file: FILE,
        line: castLine,
        description: "payload cast does not match the schema, the definition is converted",
      },
    ]);
    expect(transformOne(expected).output).toBe(expected);
  });

  it.each(UNCHANGED_FIXTURES)(
    "leaves %s unchanged and reports it",
    (_name, input, line, description) => {
      const result = transformOne(input);
      expect(result.output).toBe(input);
      expect(result.rewrites).toEqual([]);
      expect(result.manual).toEqual([{ file: FILE, line, description }]);
    },
  );

  it("skips test paths", () => {
    const file = "/repo/src/billing/__tests__/sample.write.ts";
    expect(transformFiles({ [file]: ARCHIVE }).size).toBe(0);
    expect(transformFiles({ "/repo/src/billing/sample.test.ts": ARCHIVE }).size).toBe(0);
  });

  it("converts a handler used by r.writeHandler and keeps the ones used elsewhere", () => {
    const handler = (name: string): string =>
      lines(
        WRITE_TYPE_IMPORT,
        ZOD_IMPORT,
        ``,
        ...constHandler(name, `  schema: z.object({}),`, ADMIN, NOOP),
      );
    const path = (name: string): string => `/repo/src/handlers/${name}`;

    const results = transformFiles({
      [path("a.write.ts")]: handler("a"),
      [path("b.write.ts")]: handler("b"),
      [path("c.write.ts")]: handler("c"),
      [path("c.test.ts")]: lines(
        WRITE_TYPE_IMPORT,
        `import { c } from "./c.write";`,
        ``,
        `export const annotated: WriteHandlerDef = c;`,
      ),
      "/repo/src/feature.ts": lines(
        `import { a } from "./handlers/a.write";`,
        ``,
        `export function register(registrar: { writeHandler(handler: unknown): void }): void {`,
        `  registrar.writeHandler(a);`,
        `}`,
      ),
      "/repo/src/wrap.ts": lines(
        `import { b } from "./handlers/b.write";`,
        ``,
        `function withAudit(handler: unknown): unknown {`,
        `  return handler;`,
        `}`,
        ``,
        `export const audited = withAudit(b);`,
      ),
    });

    const a = results.get(path("a.write.ts"));
    expect(a?.output).toBe(converted(handler("a")));
    expect(a?.manual).toEqual([]);
    expect(results.get(path("b.write.ts"))).toMatchObject({ output: handler("b"), rewrites: [] });
    expect(results.get(path("b.write.ts"))?.manual).toEqual([
      {
        file: path("b.write.ts"),
        line: 4,
        description: `WriteHandlerDef b stays: used as CallExpression, ${WRAPPED_STAYS} /repo/src/wrap.ts:7`,
      },
    ]);
    expect(results.get(path("c.write.ts"))?.output).toBe(handler("c"));
    expect(results.get(path("c.write.ts"))?.manual).toEqual([
      {
        file: path("c.write.ts"),
        line: 4,
        description: `WriteHandlerDef c stays: used as VariableDeclaration, ${WRAPPED_STAYS} /repo/src/handlers/c.test.ts:4`,
      },
    ]);
    expect(results.has(path("c.test.ts"))).toBe(false);
  });
});
