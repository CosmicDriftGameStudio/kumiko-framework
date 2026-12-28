import { describe, expect, spyOn, test } from "bun:test";
import { withBootValidatorFixture } from "@cosmicdrift/kumiko-testing/helpers";
import type { AccessRule, PayloadRateLimitOption } from "@cosmicdrift/kumiko-types/handlers";
import * as z from "zod";
import {
  booting,
  stubQuery,
  stubWrite,
  textEntity,
  validateBoot,
} from "../../__tests__/boot-fixtures.ts";
import { plaintextText } from "../../__tests__/plaintext-fields.ts";
import { validateBoot as validateBootRaw } from "../../boot-validator.ts";
import { defineFeature } from "../../define-feature.ts";
import { createEntity } from "../../factories.ts";
import type { FeatureDefinition } from "../../types/index.ts";

type Registrar = Parameters<Parameters<typeof defineFeature>[1]>[0];

const schema = z.object({});
const succeed = async () => ({ isSuccess: true as const, data: {} });
const chat = { name: "chat:complete", schema, handler: async function* () {} };
const perIp = { per: "ip", limit: 10, windowSeconds: 60 } as const;
const perUser = { per: "user", limit: 10, windowSeconds: 60 } as const;
const anonymous = { roles: ["anonymous"] };

test("maps a bare CRUD write handler to the entity named like its feature", () => {
  const credit = defineFeature("credit", (r) => {
    r.entity(textEntity("credit", ["name"], "Credits"));
    const createSchema = z.object({ name: z.string() });
    r.writeHandler(stubWrite("create", { schema: createSchema, data: { id: "1" } }));
  });
  expect(() => validateBoot([credit])).not.toThrow();
  expect(credit.handlerEntityMappings["create"]).toBe("credit");
});

// Access is a required option: the registrar itself throws before validateBoot ever runs.
test.each<[string, (r: Registrar) => void, RegExp]>([
  [
    "a write handler",
    // @ts-expect-error options.access is required.
    (r) => r.writeHandler({ name: "createThing", schema, handler: succeed }),
    /r\.writeHandler\(\{ name: "createThing" \}\) requires an access rule/,
  ],
  [
    "a query handler",
    // @ts-expect-error options.access is required.
    (r) => r.queryHandler({ name: "list", schema, handler: async () => [] }),
    /r\.queryHandler\(\{ name: "list" \}\) requires an access rule/,
  ],
  [
    "a stream handler",
    // @ts-expect-error options.access is required.
    (r) => r.streamHandler(chat),
    /r\.streamHandler\(\{ name: "chat:complete" \}\) requires an access rule/,
  ],
  [
    "r.crud (no implicit openToAll)",
    (r) => r.crud(createEntity({ name: "widget", fields: { name: plaintextText } })),
    /no access rule resolved/i,
  ],
])("registration fails for %s without an access rule", (_name, setup, message) => {
  expect(() => defineFeature("a", (r) => void setup(r))).toThrow(message);
});

test("validateBoot rejects a hand-built feature whose handler has no access rule", () => {
  const base = defineFeature("a", () => {});
  const createThing = { name: "createThing", schema, handler: succeed, access: undefined };
  const handBuilt = { ...base, writeHandlers: { createThing } };
  // @ts-expect-error access is required on a stored handler; this is the hand-built bypass
  expect(() => validateBoot([handBuilt])).toThrow(/is missing an access rule/);
});

const openToAll = { openToAll: { reason: "test handler callable by any signed-in test user" } };
const queryWith = (access: AccessRule) =>
  booting("a", (r) => {
    r.queryHandler(stubQuery("list", { access, result: [] }));
  });
const streamWith = (access: AccessRule, rateLimit?: typeof perIp | typeof perUser) =>
  booting("a", (r) => {
    r.streamHandler({ ...chat, access, ...(rateLimit && { rateLimit }) });
  });

test.each<[string, () => void]>([
  ["a role-based query", queryWith({ roles: ["Admin"] })],
  ["an openToAll query", queryWith(openToAll)],
  ["a role-based stream", streamWith({ roles: ["User"] })],
  ["an openToAll stream", streamWith(openToAll)],
  ["an anonymous stream with an ip-bucketed rate limit", streamWith(anonymous, perIp)],
])("accepts %s", (_name, boot) => {
  expect(boot).not.toThrow();
});

test("throws when an anonymous stream handler uses a user-bucketed rate limit", () => {
  expect(streamWith(anonymous, perUser)).toThrow(
    /stream handler "a:stream:chat:complete" allows anonymous callers/i,
  );
});

// Not toHaveBeenCalledTimes(1): concurrently running tests share console.warn (bunfig.toml).
test.each([
  ["warns on a role used by one handler when asked to", "OnlyHereRole", true],
  ["is silent about it by default", "OnlyThereRole", undefined],
])("validateBoot %s", (_name, role, warnOnUniqueAccessRoles) => {
  const features: FeatureDefinition[] = [
    defineFeature("a", (r) => {
      r.queryHandler(stubQuery("list", { access: { roles: [role] }, result: [] }));
    }),
  ];
  const warnSpy = spyOn(console, "warn").mockImplementation(() => {});
  try {
    validateBootRaw(withBootValidatorFixture(features), { warnOnUniqueAccessRoles });
    const warned = warnSpy.mock.calls.some(([line]) => String(line).includes(role));
    expect(warned).toBe(warnOnUniqueAccessRoles === true);
  } finally {
    warnSpy.mockRestore();
  }
});

describe("additionalRateLimits of an anonymous handler", () => {
  type WriteOptions = Parameters<Registrar["writeHandler"]>[0];
  type Limits = Partial<Pick<WriteOptions, "rateLimit" | "additionalRateLimits">>;
  const emailBucket = { per: { payloadField: "email" }, limit: 3, windowSeconds: 86400 };
  const caseBucket = {
    per: { payloadField: "caseId" },
    scope: "ip",
    limit: 3,
    windowSeconds: 86400,
  } as const;
  const { scope: _scope, ...unscopedCaseBucket } = caseBucket;

  const write = (limits: Limits) =>
    booting("a", (r) => {
      const requestSchema = z.object({ email: z.string() });
      const request = stubWrite("request", { schema: requestSchema, access: anonymous });
      r.writeHandler({ ...request, additionalRateLimits: [emailBucket], ...limits });
    });
  const query = (additionalRateLimits: PayloadRateLimitOption[], rateLimit?: typeof perIp) =>
    booting("a", (r) => {
      const lookupSchema = z.object({ caseId: z.string() });
      const lookup = stubQuery("lookup", { schema: lookupSchema, access: anonymous });
      r.queryHandler({ ...lookup, additionalRateLimits, ...(rateLimit && { rateLimit }) });
    });

  test.each<[string, () => void]>([
    [
      "a schema field beside an ip-keyed rateLimit",
      write({ rateLimit: { ...perIp, per: "ip+handler" } }),
    ],
    ["scope ip on a query", query([caseBucket], perIp)],
    ["the same field with and without scope", query([caseBucket, unscopedCaseBucket], perIp)],
  ])("accept %s", (_name, boot) => {
    expect(boot).not.toThrow();
  });

  test.each<[string, () => void, RegExp]>([
    ["no rateLimit", write({}), /write handler "a:write:request"/],
    ["no rateLimit on a query", query([caseBucket]), /query handler "a:query:lookup"/],
    [
      "a disabled rateLimit",
      write({ rateLimit: { disabled: true, reason: "test" } }),
      /no ip-keyed rateLimit/,
    ],
    [
      "a tenant-bucketed rateLimit",
      write({ rateLimit: { ...perIp, per: "tenant" } }),
      /no ip-keyed rateLimit/,
    ],
    [
      "a payloadField not in the schema",
      write({
        rateLimit: perIp,
        additionalRateLimits: [{ ...emailBucket, per: { payloadField: "emial" } }],
      }),
      /payloadField "emial"/,
    ],
    [
      "a query payloadField not in the schema",
      query([{ ...caseBucket, per: { payloadField: "csaeId" } }], perIp),
      /payloadField "csaeId"/,
    ],
    ["an empty array", write({ rateLimit: perIp, additionalRateLimits: [] }), /empty array/],
    [
      "a non-positive limit",
      write({ rateLimit: perIp, additionalRateLimits: [{ ...emailBucket, limit: 0 }] }),
      /positive integer/,
    ],
    [
      "a non-positive window",
      write({ rateLimit: perIp, additionalRateLimits: [{ ...emailBucket, windowSeconds: 0 }] }),
      /windowSeconds 0 — must be a positive integer/,
    ],
    [
      "a duplicate field and scope",
      query([caseBucket, caseBucket], perIp),
      /scope "ip" more than once/,
    ],
  ])("reject %s", (_name, boot, message) => {
    expect(boot).toThrow(message);
  });
});
