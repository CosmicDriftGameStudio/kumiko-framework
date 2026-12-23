import { afterAll, beforeAll, describe, expect, it, mock } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Bun.Glob is only used by scanForCandidates / runCodemod. Emulate
// **/*.write.ts via node:fs so scan/convert paths stay testable.
function collectWriteTsRelPaths(rootDir: string, dir = rootDir, prefix = ""): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const rel = prefix ? `${prefix}/${name}` : name;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      out.push(...collectWriteTsRelPaths(rootDir, full, rel));
    } else if (name.endsWith(".write.ts")) {
      out.push(rel);
    }
  }
  return out;
}

mock.module("bun", () => {
  class FsGlob {
    constructor(private readonly pattern: string) {}
    scanSync(rootDir: string): string[] {
      if (this.pattern !== "**/*.write.ts") return [];
      return collectWriteTsRelPaths(rootDir).sort();
    }
  }
  return { Glob: FsGlob };
});

import {
  analyzeFile,
  analyzeHandlerArrow,
  convertFile,
  generatePerformBlock,
  runCodemod,
  scanForCandidates,
} from "../codemod/index.ts";

// Outside the repo: the pre-push guards scan src/ in parallel with this test.
const tmpDir = mkdtempSync(join(tmpdir(), "kumiko-codemod-fixtures-"));

function writeFixture(name: string, content: string): string {
  const p = join(tmpDir, name);
  writeFileSync(p, content, "utf8");
  return p;
}

function writeFixtureIn(dir: string, name: string, content: string): string {
  const p = join(dir, name);
  mkdirSync(join(p, ".."), { recursive: true });
  writeFileSync(p, content, "utf8");
  return p;
}

function freshScanRoot(name: string): string {
  const dir = join(tmpDir, name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  return dir;
}

beforeAll(() => {
  rmSync(tmpDir, { recursive: true, force: true });
  mkdirSync(tmpDir, { recursive: true });
});

afterAll(() => {
  rmSync(tmpDir, { recursive: true, force: true });
});

// ── Fixtures ────────────────────────────────────────────────────

const ENGINE_IMPORT = `from "@cosmicdrift/kumiko-framework/engine";
import { z } from "zod";
`;
const ACCESS = "\n  access: { roles: access.builtinUserRoles },";
const PIPELINE_IMPORT = "import { access, defineWriteHandler, stepsPipeline }";

function handlerCall(exportName: string, members: string): string {
  return `export const ${exportName} = defineWriteHandler({
  name: "test:${exportName}",
  ${members}
});
`;
}

function handlerFile(
  handler: string,
  { names = "access, defineWriteHandler", schema = "z.object({})", access = ACCESS } = {},
): string {
  const call = handlerCall("h", `schema: ${schema},${access}\n  ${handler},`);
  return `import { ${names} } ${ENGINE_IMPORT}\n${call}`;
}

const bare = { names: "defineWriteHandler", access: "" };

const STATIC_ARROW = "async () => ({ isSuccess: true, data: { ok: true } })";
const STATIC_HANDLER = `handler: ${STATIC_ARROW}`;
const CREATE_ARROW = `async (event, ctx) => {
    const result = await invoiceExecutor.create({ label: event.payload.label });
    return { isSuccess: true, data: result };
  }`;
const multiLineReturn = (label: string) => `async (event, ctx) => {
    const result = await invoiceExecutor.create({ label: ${label} });
    return {
      isSuccess: true,
      data: result,
    };
  }`;
const UPDATE_CALL =
  "invoiceExecutor.update({ id: event.payload.id, changes: event.payload.changes })";
const UPDATE_ARROW = `async (event, ctx) => {
    const result = await ${UPDATE_CALL};
    return { isSuccess: true, data: result };
  }`;
const GUARDED_ARROW = `async (event, ctx) => {
    const result = await invoiceExecutor.create({ label: event.payload.label });
    if (!result.isSuccess) {
      return { isSuccess: false, error: result.error };
    }
    return { isSuccess: true, data: result.data };
  }`;
const CONDITIONAL_ARROW = `async (event, ctx) => {
    if (event.payload.value < 0) {
      return { isSuccess: false, error: "negative" };
    }
    const result = await someExecutor.create({ value: event.payload.value });
    return { isSuccess: true, data: result };
  }`;

const LABEL_SCHEMA = "z.object({ label: z.string() })";
const CHANGES_SCHEMA = "z.object({ id: z.string(), changes: z.record(z.unknown()) })";

const staticReturnContent = handlerFile(STATIC_HANDLER);
const complexContent = handlerFile(`handler: ${CONDITIONAL_ARROW}`);
const alreadyPipelineContent = handlerFile(
  `perform: stepsPipeline(({ event, r }) => [
    r.step.return((ctx) => ({ isSuccess: true, data: { ok: true } })),
  ])`,
  { names: "access, defineWriteHandler, stepsPipeline" },
);
const queryHandlerContent = `import { defineQueryHandler } ${ENGINE_IMPORT}
export const myQuery = defineQueryHandler({
  name: "test:query",
  schema: z.object({}),
  handler: async (query, ctx) => ({ items: [] }),
});
`;

async function captureLogs<T>(run: () => Promise<T>): Promise<{ value: T; logs: string[] }> {
  const logs: string[] = [];
  const origLog = console.log;
  console.log = (...args: unknown[]) => {
    logs.push(args.map(String).join(" "));
  };
  try {
    return { value: await run(), logs };
  } finally {
    console.log = origLog;
  }
}

// ── Tests ───────────────────────────────────────────────────────

describe("analyzeFile", () => {
  it("returns null for non-existent file", () => {
    expect(analyzeFile("/nonexistent/file.ts")).toBeNull();
  });

  it("returns null for file without defineWriteHandler/defineQueryHandler", () => {
    const p = writeFixture("no-handler.ts", "export const irrelevant = 42;\n");
    expect(analyzeFile(p)).toBeNull();
  });

  it.each<[string, string, string, boolean, string]>([
    [
      "free-form write handler",
      staticReturnContent,
      "free-form-write",
      true,
      "free_form_write_handler",
    ],
    [
      "already-converted pipeline write handler",
      alreadyPipelineContent,
      "pipeline-write",
      false,
      "already_uses_pipeline_form",
    ],
    [
      "query handler as non-convertible",
      queryHandlerContent,
      "query-handler",
      false,
      "query_handlers_not_convertible",
    ],
  ])("detects %s", (_title, content, pattern, convertible, reason) => {
    const p = writeFixture(`${pattern}.write.ts`, content);
    expect(analyzeFile(p)).toMatchObject({ pattern, convertible, reason });
  });
});

describe("convertFile", () => {
  // [title, content, substrings in the result, substrings gone from the result]
  it.each<[string, string, string[], string[]]>([
    [
      "converts a static return handler to perform: stepsPipeline(...) and adds the import",
      staticReturnContent,
      ["perform: stepsPipeline", "r.step.return", PIPELINE_IMPORT],
      ["handler:"],
    ],
    [
      "preserves schema reference in type parameter",
      `import { defineWriteHandler } ${ENGINE_IMPORT}const MySchema = z.object({ x: z.number() });
${handlerCall("h", "schema: MySchema,\n  handler: async () => ({ isSuccess: true, data: { x: 1 } }),")}`,
      ["stepsPipeline<typeof MySchema, unknown>"],
      [],
    ],
    [
      "converts executor.create + return to pipeline",
      handlerFile(`handler: ${CREATE_ARROW}`, { schema: LABEL_SCHEMA }),
      ["r.step.aggregate.create", "r.step.return"],
      ["handler:"],
    ],
    [
      "converts executor.create with a multi-line return",
      handlerFile(`handler: ${multiLineReturn('"x"')}`),
      ["r.step.aggregate.create", "r.step.return"],
      [],
    ],
    [
      "converts executor.update + return to pipeline",
      handlerFile(`handler: ${UPDATE_ARROW}`, { schema: CHANGES_SCHEMA }),
      ["r.step.aggregate.update", "r.step.return"],
      [],
    ],
    [
      "converts expression-body executor.create handler",
      handlerFile("handler: async (event, ctx) => invoiceExecutor.create(event.payload)", {
        ...bare,
        schema: LABEL_SCHEMA,
      }),
      ["r.step.aggregate.create", "ctx.event.payload", "r.step.return"],
      [],
    ],
    [
      "converts guarded executor.create handler with if-guard",
      handlerFile(`handler: ${GUARDED_ARROW}`, { ...bare, schema: LABEL_SCHEMA }),
      [
        "r.step.aggregate.create",
        "r.step.compute",
        "ctx.steps.result",
        "r.step.return((ctx) => ctx.steps.outcome)",
      ],
      [],
    ],
    [
      "converts expression-body executor.update handler",
      handlerFile(`handler: async (event, ctx) => ${UPDATE_CALL}`, {
        ...bare,
        schema: CHANGES_SCHEMA,
      }),
      ["r.step.compute", "ctx.event.payload", "r.step.return"],
      [],
    ],
  ])("%s", async (_title, content, present, gone) => {
    const p = writeFixture("convert.write.ts", content);
    const result = await convertFile(p);
    expect(result.status).toBe("converted");
    const converted = readFileSync(p, "utf8");
    expect(present.filter((text) => !converted.includes(text))).toEqual([]);
    expect(gone.filter((text) => converted.includes(text))).toEqual([]);
  });

  it.each<[string, string, object]>([
    ["handlers with conditional logic", complexContent, { status: "skipped" }],
    [
      "already-converted pipeline handlers",
      alreadyPipelineContent,
      { status: "skipped", reason: expect.stringContaining("no convertible handler") },
    ],
    // ts-morph handles this gracefully: parse error, so no call is found.
    ["a malformed file", "this is not valid ts @@@@", { status: "skipped" }],
  ])("skips %s", async (_title, content, expected) => {
    const p = writeFixture("skip.write.ts", content);
    expect(await convertFile(p)).toMatchObject(expected);
  });

  it("does not duplicate pipeline import when already present", async () => {
    const content = handlerFile(STATIC_HANDLER, {
      names: "access, defineWriteHandler, stepsPipeline",
      access: "",
    });
    const p = writeFixture("import-already.write.ts", content);
    const result = await convertFile(p);
    expect(result.status).toBe("converted");
    const importLines = readFileSync(p, "utf8")
      .split("\n")
      .filter((l) => l.includes("import") && l.includes("stepsPipeline"));
    expect(importLines.length).toBe(1);
  });

  it("handles multiple defineWriteHandler calls in one file", async () => {
    const calls = ["a", "b"].map((id) =>
      handlerCall(
        id,
        `schema: z.object({}),\n  handler: async () => ({ isSuccess: true, data: { ${id}: 1 } }),`,
      ),
    );
    const content = `import { defineWriteHandler } ${ENGINE_IMPORT}${calls.join("")}`;
    const p = writeFixture("multi-handler.write.ts", content);
    const result = await convertFile(p);
    expect(result.status).toBe("converted");
    const final = readFileSync(p, "utf8");
    expect(final.match(/perform:/g)?.length).toBe(2);
    expect(final.match(/r\.step\.return/g)?.length).toBe(2);
  });

  it("dry-run does not modify the file", async () => {
    const p = writeFixture("dryrun.write.ts", staticReturnContent);
    const result = await convertFile(p, undefined, { dryRun: true });
    expect(result.status).toBe("converted");
    expect(readFileSync(p, "utf8")).toBe(staticReturnContent);
  });

  it("returns error when the path is not a readable file", async () => {
    const dirPath = join(tmpDir, "dir-not-file.write.ts");
    rmSync(dirPath, { recursive: true, force: true });
    mkdirSync(dirPath, { recursive: true });
    const result = await convertFile(dirPath);
    expect(result.status).toBe("error");
    expect(result.reason).toBeDefined();
  });

  it("verbose logs when skipping a non-trivial handler", async () => {
    const p = writeFixture("verbose-skip-file.write.ts", complexContent);
    const { value, logs } = await captureLogs(() => convertFile(p, undefined, { verbose: true }));
    expect(value.status).toBe("skipped");
    expect(logs.some((l) => l.includes("non-trivial handler"))).toBe(true);
  });
});

const NOTHING_SIMPLE = {
  isStaticReturn: false,
  isSimpleExecutorCreate: false,
  isSimpleExecutorUpdate: false,
  hasConditionalLogic: false,
};

describe("analyzeHandlerArrow", () => {
  it.each<[string, string, object]>([
    ["detects static return handler", STATIC_ARROW, { ...NOTHING_SIMPLE, isStaticReturn: true }],
    [
      "detects executor.create + return handler",
      CREATE_ARROW,
      {
        isStaticReturn: false,
        isSimpleExecutorCreate: true,
        executorName: "invoiceExecutor",
        executorCreateVar: "result",
        hasConditionalLogic: false,
      },
    ],
    [
      "detects executor.create with multi-line return",
      multiLineReturn("event.payload.label"),
      { isSimpleExecutorCreate: true },
    ],
    [
      "detects executor.update + return handler",
      UPDATE_ARROW,
      {
        isSimpleExecutorUpdate: true,
        executorName: "invoiceExecutor",
        hasConditionalLogic: false,
      },
    ],
    [
      "flags handlers with conditional logic",
      CONDITIONAL_ARROW,
      { hasConditionalLogic: true, isSimpleExecutorCreate: false },
    ],
    [
      "ignores expression-body handlers (non-object)",
      "async (event, ctx) => crud.create(event.payload)",
      { isStaticReturn: false, isSimpleExecutorCreate: false },
    ],
    [
      "detects expression-body executor.create",
      "async (event, ctx) => invoiceExecutor.create(event.payload)",
      {
        isExpressionBodyCreate: true,
        executorName: "invoiceExecutor",
        expressionBodyArgs: ["event.payload"],
      },
    ],
    [
      "detects expression-body executor.update",
      `async (event, ctx) => ${UPDATE_CALL}`,
      {
        isExpressionBodyUpdate: true,
        executorName: "invoiceExecutor",
        expressionBodyArgs: [expect.any(String)],
      },
    ],
    [
      "detects guarded executor.create with if-guard, not as simple create",
      GUARDED_ARROW,
      {
        isGuardedCreate: true,
        isSimpleExecutorCreate: false,
        executorName: "invoiceExecutor",
        guardConfig: {
          condition: "!result.isSuccess",
          failureReturn: expect.stringContaining("isSuccess: false"),
          successReturn: expect.stringContaining("isSuccess: true"),
        },
        hasConditionalLogic: true,
      },
    ],
    [
      "returns non-convertible defaults for async ( without =>",
      "async (event, ctx) { return { isSuccess: true } }",
      { ...NOTHING_SIMPLE, isExpressionBodyCreate: false, isGuardedCreate: false },
    ],
  ])("%s", (_title, source, expected) => {
    expect(analyzeHandlerArrow(source)).toMatchObject(expected);
  });
});

describe("scanForCandidates", () => {
  it("returns empty list when no *.write.ts files exist", () => {
    expect(scanForCandidates(freshScanRoot("scan-empty"))).toEqual([]);
  });

  it("finds and classifies *.write.ts fixtures under rootDir", () => {
    const root = freshScanRoot("scan-mixed");
    const written = [
      writeFixtureIn(root, "freeform.write.ts", staticReturnContent),
      writeFixtureIn(root, "already-pipeline.write.ts", alreadyPipelineContent),
      writeFixtureIn(root, "nested/deep.write.ts", queryHandlerContent),
    ];

    const results = scanForCandidates(root);
    expect(results.map((r) => r.filePath).sort()).toEqual(written.sort());
    expect(results.find((r) => r.pattern === "free-form-write")?.convertible).toBe(true);
    expect(results.find((r) => r.pattern === "pipeline-write")?.convertible).toBe(false);
    expect(results.find((r) => r.pattern === "query-handler")?.convertible).toBe(false);
  });
});

describe("runCodemod", () => {
  it("returns empty report when scan finds no convertible handlers", async () => {
    const report = await runCodemod(freshScanRoot("run-empty"));
    expect(report).toEqual({ results: [], converted: 0, skipped: 0, errors: 0 });
  });

  it("converts free-form write handlers discovered by scan", async () => {
    const root = freshScanRoot("run-convert");
    const p = writeFixtureIn(root, "to-convert.write.ts", staticReturnContent);
    const report = await runCodemod(root);
    expect(report).toMatchObject({ converted: 1, skipped: 0, errors: 0 });
    expect(readFileSync(p, "utf8")).toContain("perform: stepsPipeline");
  });

  it("verbose logs per-file outcomes", async () => {
    const root = freshScanRoot("run-verbose");
    writeFixtureIn(root, "verbose-convert.write.ts", staticReturnContent);
    writeFixtureIn(root, "verbose-skip.write.ts", complexContent);

    const { value, logs } = await captureLogs(() => runCodemod(root, { verbose: true }));
    expect(value).toMatchObject({ converted: 1, skipped: 1 });
    expect(logs.some((l) => l.includes("verbose-convert.write.ts"))).toBe(true);
    expect(logs.some((l) => l.includes("verbose-skip.write.ts"))).toBe(true);
  });
});

describe("generatePerformBlock", () => {
  it.each<[string, string, string, string[]]>([
    [
      "static return",
      STATIC_ARROW,
      "",
      [
        "perform: stepsPipeline(",
        "r.step.return((ctx) => ({ isSuccess: true, data: { ok: true } })",
      ],
    ],
    [
      "a schema type parameter",
      STATIC_ARROW,
      "typeof InvoiceSchema",
      ["stepsPipeline<typeof InvoiceSchema, unknown>"],
    ],
    [
      "guarded executor.create",
      GUARDED_ARROW,
      "",
      [
        "r.step.aggregate.create",
        'r.step.compute("outcome"',
        "ctx.steps.result.isSuccess",
        "return { isSuccess: false, error: ctx.steps.result.error }",
        "return { isSuccess: true, data: ctx.steps.result.data }",
        "r.step.return((ctx) => ctx.steps.outcome)",
      ],
    ],
  ])("generates pipeline block for %s", (_title, source, schema, present) => {
    const block = generatePerformBlock(analyzeHandlerArrow(source), schema, "  ");
    expect(present.filter((text) => !block?.includes(text))).toEqual([]);
  });

  it("returns null for non-convertible analysis", () => {
    const analysis = analyzeHandlerArrow(`async (event, ctx) => {
      if (event.payload.x) { return { isSuccess: true, data: null }; }
      return { isSuccess: false, error: "no" };
    }`);
    expect(generatePerformBlock(analysis, "", "  ")).toBeNull();
  });
});
