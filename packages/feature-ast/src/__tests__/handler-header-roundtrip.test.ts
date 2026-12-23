// Handler-header fields (access/rateLimit/escapeHatch/agent) authored as a
// non-literal reference must round-trip verbatim as a RawRefSentinel, or,
// for a fully literal but unrecognized value, report a ParseError.

import { describe, expect, test } from "bun:test";
import type { FeaturePattern } from "../patterns.ts";
import { renderFeatureFile } from "../render.ts";
import { featureSource, findPattern, parseSource } from "./source-fixtures.ts";

type Kind = "writeHandler" | "queryHandler" | "streamHandler" | "hook";

const DEFAULT_IMPORTS = [
  'import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";',
  'import * as z from "zod";',
] as const;

function source(body: string, ...preamble: string[]): string {
  return featureSource(body, {
    preamble: `${['import { z } from "zod";', ...preamble].join("\n")}\n`,
  });
}

function handlerCall(kind: Kind, fields: string, handler = "async () => {}"): string {
  return `  r.${kind}({
    name: "x",
    schema: z.object({}),
    handler: ${handler},
    ${fields}
  });`;
}

const ADMINS = 'access: { roles: ["Admin"] },';
const STREAM = 'async function* () { yield "token"; }';

function hookCall(escapeHatch: string): string {
  return `  r.hook({ type: "postSave", target: "task", handler: async (event, ctx) => {}, ${escapeHatch} });`;
}

// Without `imports` the renderer's default imports apply.
function roundtrip(input: string, imports?: readonly string[]) {
  const result = parseSource(input);
  const rendered = renderFeatureFile({
    featureName: result.featureName ?? "",
    patterns: result.patterns,
    ...(imports && { imports: [...DEFAULT_IMPORTS, ...imports] }),
  });
  const reparsed = parseSource(rendered);
  expect(reparsed.errors).toEqual([]);
  return { rendered, patterns: reparsed.patterns };
}

function parsedPattern<K extends FeaturePattern["kind"]>(input: string, kind: K) {
  const result = parseSource(input);
  expect(result.errors).toEqual([]);
  return findPattern(result.patterns, kind);
}

type HeaderCase = {
  readonly kind: Kind;
  readonly source: string;
  readonly expected: object;
  readonly imports?: readonly string[];
  readonly rendered?: string;
};

function accessReference(access: string, preamble: string): HeaderCase {
  return {
    kind: "writeHandler",
    source: source(handlerCall("writeHandler", `access: ${access},`), preamble),
    expected: { access: { __raw: access } },
    imports: [preamble],
    rendered: `access: ${access},`,
  };
}

const BOTH_LIMITS = {
  rateLimit: { per: "ip+handler", limit: 5, windowSeconds: 600 },
  additionalRateLimits: [
    { per: { payloadField: "email" }, scope: "ip", limit: 3, windowSeconds: 86400 },
  ],
};
const QUERY_BUCKET = {
  additionalRateLimits: [
    { per: { payloadField: "caseId" }, scope: "ip", limit: 3, windowSeconds: 86400 },
  ],
};
const BUCKET_LIST = `[{ per: "user", limit: 2, windowSeconds: 3600 }, { per: "tenant+handler", limit: 3, windowSeconds: 3600, cost: 2 }]`;
const MIXED_LIST = `[{ per: "user+handler", limit: 10, windowSeconds: 60 }, APPROVAL_RATE_LIMIT]`;

function withRateLimit(rateLimit: string): string {
  return source(handlerCall("writeHandler", `${ADMINS}\n    rateLimit: ${rateLimit},`));
}

function rawList(list: string): HeaderCase {
  return {
    kind: "writeHandler",
    source: withRateLimit(list),
    expected: { rateLimit: { __raw: list } },
    rendered: `rateLimit: ${list},`,
  };
}

const ROUNDTRIP_CASES: ReadonlyArray<[string, HeaderCase]> = [
  [
    "access: ADMIN, imported const (object form)",
    accessReference("ADMIN", 'import { ADMIN } from "./access-consts";'),
  ],
  [
    'access: LOCAL, same-file const { roles: ["Admin"] }',
    accessReference("LOCAL", 'const LOCAL = { roles: ["Admin"] };'),
  ],
  [
    "access: { roles: [ROLE_X] }, partially-literal object",
    accessReference("{ roles: [ROLE_X] }", 'import { ROLE_X } from "./roles";'),
  ],
  [
    "a fully literal RateLimitDisabled stays structured",
    {
      kind: "writeHandler",
      source: withRateLimit('{ disabled: true, reason: "x" }'),
      expected: { rateLimit: { disabled: true, reason: "x" } },
    },
  ],
  [
    "additionalRateLimits on a write handler",
    {
      kind: "writeHandler",
      source: source(`  r.writeHandler({
    name: "x",
    schema: z.object({ email: z.string() }),
    handler: async () => {},
    access: { roles: ["anonymous"] },
    rateLimit: { per: "ip+handler", limit: 5, windowSeconds: 600 },
    additionalRateLimits: [{ per: { payloadField: "email" }, scope: "ip", limit: 3, windowSeconds: 86400 }],
  });`),
      expected: BOTH_LIMITS,
      rendered: "additionalRateLimits:",
    },
  ],
  [
    "additionalRateLimits with its scope on a query handler",
    {
      kind: "queryHandler",
      source: source(`  r.queryHandler({
    name: "lookup",
    schema: z.object({ caseId: z.string() }),
    handler: async () => ({}),
    access: { roles: ["anonymous"] },
    rateLimit: { per: "ip", limit: 30, windowSeconds: 60 },
    additionalRateLimits: [{ per: { payloadField: "caseId" }, scope: "ip", limit: 3, windowSeconds: 86400 }],
  });`),
      expected: QUERY_BUCKET,
      rendered: "additionalRateLimits:",
    },
  ],
  [
    "rateLimit as a literal list of buckets stays a structured list",
    {
      kind: "writeHandler",
      source: withRateLimit(BUCKET_LIST),
      expected: {
        rateLimit: [
          { per: "user", limit: 2, windowSeconds: 3600 },
          { per: "tenant+handler", limit: 3, windowSeconds: 3600, cost: 2 },
        ],
      },
    },
  ],
  ["a list with a literal bucket next to a constant stays one raw reference", rawList(MIXED_LIST)],
  [
    "a list with only constants stays one raw reference",
    rawList("[USER_LIMIT, APPROVAL_RATE_LIMIT]"),
  ],
  [
    "positional form with access and rateLimit authored as references",
    {
      kind: "writeHandler",
      source: source(
        '  r.writeHandler({ name: "x", schema: z.object({}), handler: async () => {}, access: ADMIN, rateLimit: LIMIT });',
        'import { ADMIN } from "./access-consts";',
        'import { LIMIT } from "./rate-limits";',
      ),
      expected: { access: { __raw: "ADMIN" }, rateLimit: { __raw: "LIMIT" } },
      imports: [
        'import { ADMIN } from "./access-consts";',
        'import { LIMIT } from "./rate-limits";',
      ],
      rendered: "access: ADMIN,\n    rateLimit: LIMIT,",
    },
  ],
  [
    "streamHandler with a literal escapeHatch",
    {
      kind: "streamHandler",
      source: source(
        handlerCall(
          "streamHandler",
          `${ADMINS}\n    escapeHatch: { reason: "r", grants: ["systemIdentity"] },`,
          STREAM,
        ),
      ),
      expected: { escapeHatch: { reason: "r", grants: ["systemIdentity"] } },
      rendered: 'escapeHatch: { reason: "r", grants: ["systemIdentity"] },',
    },
  ],
  [
    "streamHandler with escapeHatch.grants",
    {
      kind: "streamHandler",
      source: source(
        handlerCall(
          "streamHandler",
          `${ADMINS}\n    escapeHatch: { reason: "r", grants: ["unsafeRaw"] },`,
          STREAM,
        ),
      ),
      expected: { escapeHatch: { reason: "r", grants: ["unsafeRaw"] } },
      rendered: 'grants: ["unsafeRaw"]',
    },
  ],
  [
    "queryHandler with raw access",
    {
      kind: "queryHandler",
      source: source(
        handlerCall("queryHandler", "access: ADMIN,", "async () => ({})"),
        'import { ADMIN } from "./access-consts";',
      ),
      expected: { access: { __raw: "ADMIN" } },
      imports: ['import { ADMIN } from "./access-consts";'],
      rendered: "access: ADMIN,",
    },
  ],
  [
    "hook escapeHatch with a non-literal reason",
    {
      kind: "hook",
      source: source(
        hookCall("escapeHatch: { reason: REASON }"),
        'import { REASON } from "./reasons";',
      ),
      expected: { escapeHatch: { __raw: "{ reason: REASON }" } },
      imports: ['import { REASON } from "./reasons";'],
      rendered: "escapeHatch: { reason: REASON },",
    },
  ],
  [
    "agent authored as a reference",
    {
      kind: "queryHandler",
      source: source(
        handlerCall("queryHandler", `${ADMINS}\n    agent: AGENT_HINTS,`, "async () => ({})"),
        'import { AGENT_HINTS } from "./agent-hints";',
      ),
      expected: { agent: { __raw: "AGENT_HINTS" } },
      imports: ['import { AGENT_HINTS } from "./agent-hints";'],
      rendered: "agent: AGENT_HINTS,",
    },
  ],
];

describe.each(ROUNDTRIP_CASES)("%s", (_title, header) => {
  test("parses the header field", () => {
    expect(parsedPattern(header.source, header.kind)).toMatchObject(header.expected);
  });

  test("render → parse roundtrip keeps it", () => {
    const { rendered, patterns } = roundtrip(header.source, header.imports);
    expect(rendered).toContain(header.rendered ?? "");
    expect(findPattern(patterns, header.kind)).toMatchObject(header.expected);
  });
});

const PARSE_ONLY_CASES: ReadonlyArray<[string, Kind, string, object]> = [
  [
    "a non-literal access sub-value keeps the whole initializer instead of narrowing to { roles }",
    "writeHandler",
    source(
      handlerCall("writeHandler", 'access: { roles: ["anonymous"], personalData: PD },'),
      'import { PD } from "./pd";',
    ),
    { access: { __raw: '{ roles: ["anonymous"], personalData: PD }' } },
  ],
  [
    "shorthand access is kept as a raw sentinel referencing the binding",
    "writeHandler",
    source(handlerCall("writeHandler", "access,"), 'const access = { roles: ["Admin"] };'),
    { access: { __raw: "access" } },
  ],
  [
    "escapeHatch with a non-literal reason keeps the whole initializer",
    "writeHandler",
    source(
      handlerCall("writeHandler", `${ADMINS}\n    escapeHatch: { reason: REASON },`),
      'import { REASON } from "./reasons";',
    ),
    { escapeHatch: { __raw: "{ reason: REASON }" } },
  ],
  [
    "hook shorthand escapeHatch is kept as a raw sentinel",
    "hook",
    source(hookCall("escapeHatch"), 'const escapeHatch = { reason: "bulk reindex" };'),
    { escapeHatch: { __raw: "escapeHatch" } },
  ],
  [
    "literal access/rateLimit/agent stay plain structured values, no sentinel",
    "writeHandler",
    source(
      handlerCall(
        "writeHandler",
        `${ADMINS}
    rateLimit: { per: "user", limit: 5, windowSeconds: 60 },
    agent: { expose: true, risk: "high" },`,
      ),
    ),
    {
      access: { roles: ["Admin"] },
      rateLimit: { per: "user", limit: 5, windowSeconds: 60 },
      agent: { expose: true, risk: "high" },
    },
  ],
];

test.each(PARSE_ONLY_CASES)("%s", (_title, kind, input, expected) => {
  expect(parsedPattern(input, kind)).toMatchObject(expected);
});

test("an empty list or a list with an unknown per is not recognised", () => {
  expect(parseSource(withRateLimit("[]")).errors).not.toEqual([]);
  expect(
    parseSource(withRateLimit(`[{ per: "planet", limit: 2, windowSeconds: 60 }]`)).errors,
  ).not.toEqual([]);
});

type OpaqueCase = {
  readonly kind: Kind;
  readonly source: string;
  readonly verbatim: string;
  readonly imports: readonly string[];
};

function opaqueWrite(extra: string, verbatim: string, ...imports: string[]): OpaqueCase {
  return {
    kind: "writeHandler",
    source: source(handlerCall("writeHandler", `${ADMINS}\n    ${extra}`), ...imports),
    verbatim,
    imports,
  };
}

const OPTS = 'const OPTS = { access: { roles: ["Admin"] } };';
const BASE_OPTS = 'const BASE_OPTS = { description: "shared" };';
const ADMIN_CONST = 'const ADMIN = { roles: ["Admin"] };';
const PIPELINE_IMPORT = 'import { stepsPipeline } from "@cosmicdrift/kumiko-framework/engine";';

const OPAQUE_CASES: ReadonlyArray<[string, OpaqueCase]> = [
  [
    "positional form whose options argument is a bare identifier",
    {
      kind: "writeHandler",
      source: source('  r.writeHandler("x", z.object({}), async () => {}, OPTS);', OPTS),
      verbatim: 'r.writeHandler("x", z.object({}), async () => {}, OPTS)',
      imports: [OPTS],
    },
  ],
  [
    "object form with a top-level spread",
    {
      kind: "writeHandler",
      source: source(
        `  r.writeHandler({
    ...BASE,
    name: "x",
    schema: z.object({}),
    handler: async () => {},
    ${ADMINS}
  });`,
        'const BASE = { description: "shared" };',
      ),
      verbatim: "...BASE,",
      imports: ['const BASE = { description: "shared" };'],
    },
  ],
  [
    "positional options with a top-level spread",
    {
      kind: "writeHandler",
      source: source(
        '  r.writeHandler({ name: "x", schema: z.object({}), handler: async () => {}, ...BASE_OPTS, access: ADMIN });',
        BASE_OPTS,
        ADMIN_CONST,
      ),
      verbatim: "...BASE_OPTS, access: ADMIN",
      imports: [BASE_OPTS, ADMIN_CONST],
    },
  ],
  [
    "inline queryHandler with outputSchema",
    {
      kind: "queryHandler",
      source: source(
        handlerCall(
          "queryHandler",
          `${ADMINS}\n    outputSchema: z.object({ id: z.string() }),`,
          "async () => ({})",
        ),
      ),
      verbatim: "outputSchema: z.object({ id: z.string() }),",
      imports: [],
    },
  ],
  [
    "inline writeHandler with a perform pipeline",
    opaqueWrite("perform: stepsPipeline([]),", "perform: stepsPipeline([]),", PIPELINE_IMPORT),
  ],
];

describe.each(OPAQUE_CASES)("%s", (_title, opaque) => {
  test("is kept as an opaque pattern instead of dropping part of the header", () => {
    const pattern = parsedPattern(opaque.source, opaque.kind);
    expect((pattern as { handlerName?: string }).handlerName).toBeUndefined();
    expect((pattern as { source: { raw: string } }).source.raw).toContain(opaque.verbatim);
  });

  test("render → parse roundtrip keeps the call verbatim", () => {
    const { rendered, patterns } = roundtrip(opaque.source, opaque.imports);
    expect(rendered).toContain(opaque.verbatim);
    const pattern = findPattern(patterns, opaque.kind);
    expect((pattern as { handlerName?: string }).handlerName).toBeUndefined();
  });
});

describe("description / unsafeSkipTransitionGuard authored non-literally", () => {
  const CONSTS = 'import { DESC, SKIP } from "./consts";';
  const objectForm = (extra: string) => source(handlerCall("writeHandler", extra), CONSTS);
  const positionalForm = (extra: string) =>
    source(`  r.writeHandler("x", z.object({}), async () => {}, { ${extra} });`, CONSTS);

  const EXTRAS: ReadonlyArray<[string, string]> = [
    ["description: DESC (identifier)", "description: DESC,"],
    ["shorthand description", "description,"],
    ["description with template substitution", `description: \`a \${DESC}\`,`],
    ["unsafeSkipTransitionGuard: SKIP (identifier)", "unsafeSkipTransitionGuard: SKIP,"],
    ["shorthand unsafeSkipTransitionGuard", "unsafeSkipTransitionGuard,"],
  ];
  const BOTH_FORMS = EXTRAS.flatMap(([label, extra]): [string, string, string][] => [
    [`${label} (object form)`, extra, objectForm(extra)],
    [`${label} (positional form)`, extra, positionalForm(extra)],
  ]);

  test.each(BOTH_FORMS)(
    "%s falls back to the opaque pattern and survives a roundtrip",
    (_label, extra, input) => {
      expect(parsedPattern(input, "writeHandler").handlerName).toBeUndefined();
      const { rendered } = roundtrip(input, [CONSTS]);
      expect(rendered).toContain(extra.replace(/,$/, ""));
    },
  );

  test("backtick description without substitution is read as a string", () => {
    const objectInput = objectForm("description: `Creates a task.`,");
    expect(findPattern(parseSource(objectInput).patterns, "writeHandler")).toMatchObject({
      handlerName: "x",
      description: "Creates a task.",
    });
    const positionalInput = positionalForm("description: `Creates a task.`");
    expect(findPattern(parseSource(positionalInput).patterns, "writeHandler")).toMatchObject({
      description: "Creates a task.",
    });
  });

  test("literal unsafeSkipTransitionGuard is read in the positional form", () => {
    const input = positionalForm("unsafeSkipTransitionGuard: true");
    expect(findPattern(parseSource(input).patterns, "writeHandler")).toMatchObject({
      handlerName: "x",
      unsafeSkipTransitionGuard: true,
    });
  });
});

function headerInput(field: string, literal: string): string {
  return source(handlerCall("writeHandler", `${ADMINS}\n    ${field}: ${literal},`));
}

// [title, kind, field named in the error, source]
const UNRECOGNIZED: ReadonlyArray<[string, Kind, string, string]> = [
  [
    'access: { roles: "Admin" }',
    "writeHandler",
    "access",
    source(handlerCall("writeHandler", 'access: { roles: "Admin" },')),
  ],
  ["agent", "writeHandler", "agent", headerInput("agent", '{ risk: "extreme" }')],
  [
    "rateLimit with an extra key",
    "writeHandler",
    "rateLimit",
    headerInput("rateLimit", "{ disabled: true, reason: 'x', extra: 1 }"),
  ],
  [
    "rateLimit: { disabled: false }",
    "writeHandler",
    "rateLimit",
    headerInput("rateLimit", "{ disabled: false }"),
  ],
  ["escapeHatch", "writeHandler", "escapeHatch", headerInput("escapeHatch", "{ reason: 1 }")],
  [
    "hook escapeHatch: { reason: 1 }",
    "hook",
    "escapeHatch",
    source(hookCall("escapeHatch: { reason: 1 }")),
  ],
];

describe("fully literal but unrecognized header values report a ParseError naming the field", () => {
  test.each(UNRECOGNIZED)("%s", (_title, kind, field, input) => {
    const result = parseSource(input);
    expect(result.patterns.some((p) => p.kind === kind)).toBe(false);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]?.methodName).toBe(kind);
    expect(result.errors[0]?.reason).toContain(field);
  });
});

describe("quoted property keys", () => {
  test("a quoted `access` key keeps its rule through parse and render", () => {
    const input = source(handlerCall("writeHandler", '"access": { roles: ["Admin"] },'));
    const { rendered } = roundtrip(input);
    expect(rendered).toContain('access: { roles: ["Admin"] }');
  });

  test("quoted `name`, `entity` and option keys of applyExtension are read without quotes", () => {
    const input = source(
      '  r.applyExtension({ "name": "audit", "entity": "task", "mode": "verbose" });',
    );
    const expected = { extensionName: "audit", entityName: "task", options: { mode: "verbose" } };

    expect(parsedPattern(input, "useExtension")).toMatchObject(expected);
    expect(findPattern(roundtrip(input).patterns, "useExtension")).toMatchObject(expected);
  });

  test("the object-form hook keeps its phase next to an inline handler", () => {
    const input = source(
      '  r.hook({ type: "postSave", target: "task", handler: () => {}, phase: "afterCommit" });',
    );

    expect(parsedPattern(input, "hook")).toMatchObject({ phase: "afterCommit" });
    expect(findPattern(roundtrip(input).patterns, "hook")).toMatchObject({ phase: "afterCommit" });
  });

  test("a quoted `backingTable` key next to an entity spread keeps the table wiring", () => {
    const input = source(
      '  r.entity({ ...taskEntity, "backingTable": tasksTable });',
      'const taskEntity = createEntity({ name: "task", fields: {} });',
    );

    expect(parsedPattern(input, "entity")).toMatchObject({
      entityName: "task",
      definition: { __raw: "taskEntity" },
      backingTable: { __raw: "tasksTable" },
    });
  });

  test("a quoted `name` key next to a spread keeps the options reference", () => {
    const input = source('  r.secretNamespace({ "name": "x", ...REF });');

    expect(parsedPattern(input, "secretNamespace")).toMatchObject({
      shortName: "x",
      options: { __raw: "REF" },
    });
  });
});
