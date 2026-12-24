// `updatePattern`/`op: "update"` tests: a header-field-only edit must leave
// schemaSource/handlerBody/comments and every unnamed field byte-identical.

import { describe, expect, test } from "bun:test";
import type { SourceFile } from "ts-morph";
import { parseSourceFile } from "../parse.ts";
import { applyChanges, type HandlerHeaderUpdate } from "../patch.ts";
import { updatePattern } from "../patch-header-update.ts";
import {
  featureSource,
  findPattern,
  replaced,
  sourceFile,
  syntaxErrors,
} from "./source-fixtures.ts";

type WriteHandlerUpdate = Extract<HandlerHeaderUpdate, { id: { kind: "writeHandler" } }>;
type Change = Pick<WriteHandlerUpdate, "set" | "unset">;

const ACCESS = '    access: { openToAll: { reason: "test" } },';
const RATE_LIMIT = '    rateLimit: { per: "user", limit: 5, windowSeconds: 60 },';
const DESCRIPTION = '    description: "Creates an item",';

function handlerCall(fields: readonly string[], name = "item:create"): string {
  return [
    "  r.writeHandler({",
    `    name: "${name}",`,
    "    schema: z.object({}),",
    "    handler: async () => {},",
    ...fields,
    "  });",
  ].join("\n");
}

function inventory(body: string, preamble = ""): string {
  return featureSource(body, { name: "inventory", preamble });
}

const PLAIN = inventory(handlerCall([ACCESS]));
const LIMITED = inventory(handlerCall([ACCESS, RATE_LIMIT]));

function update(handlerName: string, change: Change): WriteHandlerUpdate {
  return { op: "update", id: { kind: "writeHandler", handlerName }, ...change };
}

function patched(source: string, change: Change, name = "item:create"): SourceFile {
  const sf = sourceFile(source);
  updatePattern(sf, update(name, change));
  return sf;
}

function reparsedPatterns(sf: SourceFile) {
  const reparsed = parseSourceFile(sf);
  expect(reparsed.errors).toEqual([]);
  return reparsed.patterns;
}

const reparsedHandler = (sf: SourceFile) => findPattern(reparsedPatterns(sf), "writeHandler");

const ADMIN_ROLE_SET = inventory(
  handlerCall(["    access: ADMIN, // legacy role set", RATE_LIMIT], "item:archive"),
  '\nconst ADMIN = { roles: ["Admin"] };\n',
);
const WIDE_ROLES = [
  "TenantAdmin",
  "TenantBillingManager",
  "TenantSupportAgent",
  "TenantComplianceReviewer",
];
const CREATES = { set: { description: "Creates an item" } };

// [name, source, change, handler name, whole expected file]
const WHOLE_FILE_CASES: ReadonlyArray<[string, string, Change, string, string]> = [
  [
    "rateLimit update leaves a non-literal `access: ADMIN` and its trailing comment untouched",
    ADMIN_ROLE_SET,
    { set: { rateLimit: { per: "user", limit: 10, windowSeconds: 120 } } },
    "item:archive",
    replaced(ADMIN_ROLE_SET, ["limit: 5, windowSeconds: 60", "limit: 10, windowSeconds: 120"]),
  ],
  [
    "appends a missing property (description) after the last existing property",
    PLAIN,
    CREATES,
    "item:create",
    replaced(PLAIN, [ACCESS, `${ACCESS}\n${DESCRIPTION}`]),
  ],
  [
    "a long value that wraps multi-line is indented at the property's own column",
    PLAIN,
    { set: { access: { roles: WIDE_ROLES } } },
    "item:create",
    replaced(PLAIN, [
      ACCESS,
      [
        "    access: {",
        "      roles: [",
        ...WIDE_ROLES.map((role) => `        "${role}",`),
        "      ],",
        "    },",
      ].join("\n"),
    ]),
  ],
  [
    "appending after a property with a trailing comment keeps the comment on its own line",
    inventory(handlerCall([`${ACCESS} // legacy access rule`])),
    CREATES,
    "item:create",
    inventory(handlerCall([`${ACCESS} // legacy access rule`, DESCRIPTION])),
  ],
  [
    "unset removes the property line and its comma; unsetting a missing key is a no-op",
    LIMITED,
    { set: {}, unset: ["rateLimit", "description"] },
    "item:create",
    PLAIN,
  ],
  [
    "a duplicate key in `unset` does not corrupt code after the handler call",
    inventory(
      `${handlerCall([ACCESS, RATE_LIMIT])}\n\n  r.metric({ name: "created", type: "counter" });`,
    ),
    { set: {}, unset: ["rateLimit", "rateLimit"] },
    "item:create",
    inventory(`${handlerCall([ACCESS])}\n\n  r.metric({ name: "created", type: "counter" });`),
  ],
  [
    "without a trailing comma the appended comma goes before the trailing comment",
    inventory(handlerCall([`${ACCESS.slice(0, -1)} // no trailing comma, trailing comment`])),
    CREATES,
    "item:create",
    inventory(handlerCall([`${ACCESS} // no trailing comma, trailing comment`, DESCRIPTION])),
  ],
];

describe("updatePattern — writeHandler", () => {
  test("F11: set access, schema/handler body byte-identical, no diagnostics", () => {
    const access = { roles: ["TenantAdmin"] };
    const sf = patched(PLAIN, { set: { access } });
    expect(sf.getFullText()).toBe(
      replaced(PLAIN, [ACCESS, '    access: { roles: ["TenantAdmin"] },']),
    );
    expect(syntaxErrors(sf)).toStrictEqual([]);
    const pattern = reparsedHandler(sf);
    expect(pattern).toMatchObject({ access });
    expect(pattern.schemaSource?.raw).toBe("z.object({})");
    expect(pattern.handlerBody?.raw).toBe("async () => {}");
  });

  test.each(WHOLE_FILE_CASES)("%s", (_name, source, change, handlerName, expected) => {
    const sf = patched(source, change, handlerName);
    expect(sf.getFullText()).toBe(expected);
    expect(syntaxErrors(sf)).toStrictEqual([]);
  });

  test("shorthand `{ ..., rateLimit }` becomes `rateLimit: {...}`", () => {
    const source = inventory(
      handlerCall([ACCESS, "    rateLimit,"]),
      '\nconst rateLimit = { per: "user", limit: 5, windowSeconds: 60 };\n',
    );
    const sf = patched(source, {
      set: { rateLimit: { per: "tenant", limit: 20, windowSeconds: 300 } },
    });
    expect(sf.getFullText()).toContain(
      '    rateLimit: { per: "tenant", limit: 20, windowSeconds: 300 },',
    );
    expect(sf.getFullText()).not.toMatch(/\n\s*rateLimit,\n/);
    expect(syntaxErrors(sf)).toStrictEqual([]);
  });

  test("unset on a single-line literal removes only the target property, not the whole call", () => {
    const source = inventory(
      '  r.writeHandler({ name: "item:create", schema: z.object({}), handler: async () => {}, access: { openToAll: { reason: "test" } }, description: "old" });',
    );
    const sf = patched(source, { set: {}, unset: ["description"] });

    const pattern = reparsedHandler(sf);
    expect(pattern).toMatchObject({ handlerName: "item:create" });
    expect(pattern.description).toBeUndefined();
    expect(pattern.schemaSource?.raw).toBe("z.object({})");
    expect(pattern.handlerBody?.raw).toBe("async () => {}");
    expect(syntaxErrors(sf)).toStrictEqual([]);
  });

  test("two set keys + one unset key in a single change apply correctly (node invalidation)", () => {
    const set = { access: { roles: ["TenantAdmin"] }, description: "new description" };
    const sf = patched(
      inventory(handlerCall([ACCESS, '    description: "old description",', RATE_LIMIT])),
      { set, unset: ["rateLimit"] },
    );

    const pattern = reparsedHandler(sf);
    expect(pattern).toMatchObject(set);
    expect(pattern.rateLimit).toBeUndefined();
    expect(pattern.schemaSource?.raw).toBe("z.object({})");
    expect(pattern.handlerBody?.raw).toBe("async () => {}");
    expect(syntaxErrors(sf)).toStrictEqual([]);
  });
});

describe("updatePattern — queryHandler / streamHandler", () => {
  const CASES: ReadonlyArray<[string, HandlerHeaderUpdate]> = [
    [
      "async () => {}",
      {
        op: "update",
        id: { kind: "queryHandler", handlerName: "item:get" },
        set: { description: "Fetches an item" },
      },
    ],
    [
      "async function* () {}",
      {
        op: "update",
        id: { kind: "streamHandler", handlerName: "item:watch" },
        set: { rateLimit: { per: "ip", limit: 3, windowSeconds: 10 } },
      },
    ],
  ];

  test.each(CASES)("%s: sets a new header field", (handler, change) => {
    const { kind, handlerName } = change.id;
    const sf = sourceFile(
      inventory(
        replaced(
          handlerCall([ACCESS], handlerName),
          ["writeHandler", kind],
          ["async () => {}", handler],
        ),
      ),
    );
    updatePattern(sf, change);
    expect(findPattern(reparsedPatterns(sf), kind)).toMatchObject(change.set);
    expect(syntaxErrors(sf)).toStrictEqual([]);
  });
});

// [name, source, targeted handler name, change, error]
const REJECTED: ReadonlyArray<[string, string, string, Change, RegExp]> = [
  ["id not found", PLAIN, "ghost", { set: { description: "x" } }, /no call found/],
  [
    "a call with extra arguments beyond the options object is rejected",
    inventory(
      '  r.writeHandler({ name: "item:create", schema: z.object({}), handler: async () => {}, access: { openToAll: { reason: "test" } } }, "extra");',
    ),
    "item:create",
    { set: { description: "x" } },
    /positional call form.*use replace/,
  ],
  // An id can never be derived from an unresolved identifier, so an opaque reference
  // reports "no call found" too.
  [
    "opaque handler reference (imported binding) is rejected",
    inventory(
      "  r.writeHandler(importedHandler);",
      'import { importedHandler } from "./handlers";\n',
    ),
    "item:create",
    { set: { description: "x" } },
    /no call found/,
  ],
  [
    "a single non-literal argument is not matched by handler name",
    inventory(
      '  r.writeHandler(item);\n  r.writeHandler({ name: "other", handler: async () => {} });',
    ),
    "item:create",
    { set: { description: "x" } },
    /no call found/,
  ],
  [
    "spread in the handler literal is rejected",
    inventory(
      handlerCall(["    ...shared,"]),
      '\nconst shared = { access: { openToAll: { reason: "test" } } };\n',
    ),
    "item:create",
    { set: { description: "x" } },
    /spread/,
  ],
  // The cast bypasses the static `set` type to reach the runtime `Object.hasOwn` check.
  [
    "a `constructor` key in set is rejected, not treated as an inherited header field",
    PLAIN,
    "item:create",
    { set: { constructor: "x" } as unknown as Change["set"] },
    /"constructor" is not a header field/,
  ],
  [
    "a key present in both set and unset throws",
    LIMITED,
    "item:create",
    { set: { rateLimit: { per: "tenant", limit: 1, windowSeconds: 1 } }, unset: ["rateLimit"] },
    /is in both set and unset/,
  ],
  [
    "appending after a last property sharing its line with the closing `});` throws",
    inventory(replaced(handlerCall([ACCESS]), [",\n  });", " });"])),
    "item:create",
    CREATES,
    /shares a line with other code/,
  ],
];

describe("updatePattern — runtime throws", () => {
  test.each(REJECTED)("%s", (_name, source, handlerName, change, error) => {
    expect(() => patched(source, change, handlerName)).toThrow(error);
  });
});

describe('applyChanges — routes op: "update" to updatePattern', () => {
  test("update participates in a bulk apply", () => {
    const sf = sourceFile(PLAIN);
    applyChanges(sf, [update("item:create", CREATES)]);
    expect(reparsedHandler(sf)).toMatchObject(CREATES.set);
  });
});

describe("updatePattern — combined set/unset and multiple appended keys", () => {
  const REQUIRED =
    'name: "x", schema: z.object({}), handler: async () => {}, access: { openToAll: { reason: "test" } }';
  const DISABLED = { disabled: true, reason: "r" } as const;
  const bothMissing = { description: "d", rateLimit: DISABLED };

  function wrapHandler(literalBody: string): string {
    return featureSource(`  r.writeHandler(${literalBody});`);
  }

  function multiLine(lastProperty: string): string {
    return wrapHandler(`{
    name: "x",
    schema: z.object({}),
    handler: async () => {},
    access: { openToAll: { reason: "test" } }${lastProperty}
  }`);
  }

  function patchAndReparse(source: string, change: Change) {
    const sf = patched(source, change, "x");
    expect(syntaxErrors(sf)).toStrictEqual([]);
    return { text: sf.getFullText(), pattern: reparsedHandler(sf) };
  }

  test("single-line: set a new key while unsetting the last property", () => {
    const { text, pattern } = patchAndReparse(wrapHandler(`{ ${REQUIRED}, description: "old" }`), {
      set: { rateLimit: DISABLED },
      unset: ["description"],
    });
    expect(text).not.toContain("old");
    expect(pattern).toMatchObject({ rateLimit: DISABLED });
    expect(pattern).not.toHaveProperty("description");
  });

  test("single-line: two missing keys land in one comma-separated append", () => {
    const { pattern } = patchAndReparse(wrapHandler(`{ ${REQUIRED}, }`), { set: bothMissing });
    expect(pattern).toMatchObject({ description: "d", rateLimit: DISABLED });
  });

  test("single-line: two missing keys without a trailing comma", () => {
    const { pattern } = patchAndReparse(wrapHandler(`{ ${REQUIRED} }`), { set: bothMissing });
    expect(pattern).toMatchObject({ description: "d" });
  });

  test.each<[string, string, string]>([
    ["with trailing comma", ",", ""],
    ["without trailing comma", "", ""],
    ["with trailing comma and a line comment", ", // note", "// note"],
    ["without trailing comma but a line comment", " // note", "// note"],
  ])("multi-line %s: two missing keys parse cleanly", (_name, lastProperty, keptComment) => {
    const { text, pattern } = patchAndReparse(multiLine(lastProperty), { set: bothMissing });
    expect(text).not.toContain(",,");
    expect(text).toContain(keptComment);
    expect(pattern).toMatchObject({ description: "d", rateLimit: DISABLED });
  });

  test("multi-line: set a new key and unset an existing one in the same change", () => {
    const { pattern } = patchAndReparse(multiLine(',\n    description: "old",'), {
      set: { rateLimit: DISABLED },
      unset: ["description"],
    });
    expect(pattern).toMatchObject({ rateLimit: DISABLED });
    expect(pattern).not.toHaveProperty("description");
  });

  test("an append that cannot be placed leaves the file untouched, even with unsets", () => {
    const source = wrapHandler(
      '{\n    name: "x",\n    schema: z.object({}),\n    handler: async () => {},\n    description: "old",\n    access: { openToAll: { reason: "test" } } }',
    );
    const sf = sourceFile(source);
    expect(syntaxErrors(sf)).toStrictEqual([]);
    const change: Change = {
      set: { agent: { enabled: true } as never },
      unset: ["description"],
    };
    expect(() => updatePattern(sf, update("x", change))).toThrow(/shares a line/);
    expect(sf.getFullText()).toBe(source);
  });
});

describe("updatePattern — quoted keys", () => {
  const QUOTED = inventory(handlerCall([ACCESS, '    "description": "old",']));

  test("set replaces a string-literal key instead of appending a duplicate", () => {
    const sf = patched(QUOTED, { set: { description: "new" } });
    const text = sf.getFullText();
    expect(text.match(/description/g)).toHaveLength(1);
    expect(text).toContain('"new"');
    expect(syntaxErrors(sf)).toStrictEqual([]);
  });

  test("unset removes a string-literal key", () => {
    const sf = patched(QUOTED, { set: {}, unset: ["description"] });
    expect(sf.getFullText()).not.toContain("description");
    expect(syntaxErrors(sf)).toStrictEqual([]);
  });
});
