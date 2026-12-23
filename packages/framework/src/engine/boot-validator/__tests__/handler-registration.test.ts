import { describe, expect, spyOn, test } from "bun:test";
import { withBootValidatorFixture } from "@cosmicdrift/kumiko-testing/helpers";
import type { AccessRule, PayloadRateLimitOption } from "@cosmicdrift/kumiko-types/handlers";
import * as z from "zod";
import { stubQuery, stubWrite, textEntity, validateBoot } from "../../__tests__/boot-fixtures.ts";
import { validateBoot as validateBootRaw } from "../../boot-validator.ts";
import { defineFeature } from "../../define-feature.ts";
import { createEntity, createTextField } from "../../factories.ts";

const succeed = async () => ({ isSuccess: true as const, data: {} });
type FeatureSetup = Parameters<typeof defineFeature>[1];
const featureA = (setup: FeatureSetup) => [defineFeature("a", setup)];

test("accepts bare CRUD write handler when feature name matches entity", () => {
  const features = [
    defineFeature("credit", (r) => {
      r.entity(textEntity("credit", ["name"], "Credits"));
      r.writeHandler(
        stubWrite("create", { schema: z.object({ name: z.string() }), data: { id: "1" } }),
      );
    }),
  ];
  expect(() => validateBoot(features)).not.toThrow();
  expect(features[0]?.handlerEntityMappings["create"]).toBe("credit");
});

// Access is a required option: the registrar itself throws before validateBoot ever runs.
test("throws when a write handler has no access rule", () => {
  expect(() =>
    featureA((r) => {
      // @ts-expect-error options.access is required.
      r.writeHandler({
        name: "createThing",
        schema: z.object({ name: z.string() }),
        handler: succeed,
      });
    }),
  ).toThrow(/r\.writeHandler\(\{ name: "createThing" \}\) requires an access rule/);
});

test("throws when a query handler has no access rule", () => {
  expect(() =>
    featureA((r) => {
      // @ts-expect-error options.access is required.
      r.queryHandler({ name: "list", schema: z.object({}), handler: async () => [] });
    }),
  ).toThrow(/r\.queryHandler\(\{ name: "list" \}\) requires an access rule/);
});

test("validateBoot rejects a hand-built feature whose handler has no access rule", () => {
  const base = defineFeature("a", () => {});
  const handBuilt = {
    ...base,
    writeHandlers: {
      createThing: {
        name: "createThing",
        schema: z.object({}),
        handler: succeed,
        access: undefined,
      },
    },
  };
  // @ts-expect-error access is required on a stored handler; this is the hand-built bypass
  expect(() => validateBoot([handBuilt])).toThrow(/is missing an access rule/);
});

test("r.crud without access options fails registration (no implicit openToAll)", () => {
  const widgetEntity = createEntity({
    name: "widget",
    table: "phase0_widgets",
    fields: {
      name: createTextField({ required: true, personal: false, reason: "test_fixture" }),
    },
  });
  expect(() =>
    defineFeature("phase0", (r) => {
      r.crud(widgetEntity);
    }),
  ).toThrow(/no access rule resolved/i);
});

test.each<[string, { access?: AccessRule }]>([
  ["role-based", { access: { roles: ["Admin"] } }],
  ["openToAll", {}],
])("accepts %s access rule", (_name, stub) => {
  const features = featureA((r) => {
    r.queryHandler(stubQuery("list", { ...stub, result: [] }));
  });
  expect(() => validateBoot(features)).not.toThrow();
});

// Not toHaveBeenCalledTimes(1): concurrently running tests share console.warn (bunfig.toml).
function warnedAbout(role: string, boot: (features: ReturnType<typeof featureA>) => void) {
  const warnSpy = spyOn(console, "warn").mockImplementation(() => {});
  try {
    boot(
      featureA((r) => {
        r.queryHandler(stubQuery("list", { access: { roles: [role] }, result: [] }));
      }),
    );
    return warnSpy.mock.calls.some((call) => (call[0] as string | undefined)?.includes(role));
  } finally {
    warnSpy.mockRestore();
  }
}

test("warns on a role used by exactly one handler through the real validateBoot wiring", () => {
  const warned = warnedAbout("OnlyHereRole", (features) =>
    validateBootRaw(withBootValidatorFixture(features), { warnOnUniqueAccessRoles: true }),
  );
  expect(warned).toBe(true);
});

test("does NOT warn on unique access roles by default — opt-in only", () => {
  expect(warnedAbout("OnlyThereRole", validateBoot)).toBe(false);
});

describe("stream handlers", () => {
  const chat = { name: "chat:complete", schema: z.object({}), handler: async function* () {} };

  test("throws when a stream handler has no access rule", () => {
    expect(() =>
      featureA((r) => {
        // @ts-expect-error options.access is required.
        r.streamHandler(chat);
      }),
    ).toThrow(/r\.streamHandler\(\{ name: "chat:complete" \}\) requires an access rule/);
  });

  const perIp = { per: "ip", limit: 10, windowSeconds: 60 } as const;
  const streamFeatures = (access: AccessRule, rateLimit?: typeof perIp | { per: "user" }) =>
    featureA((r) => {
      r.streamHandler({
        ...chat,
        access,
        ...(rateLimit && { rateLimit: { ...perIp, ...rateLimit } }),
      });
    });
  const openToAll = { openToAll: { reason: "test handler callable by any signed-in test user" } };

  test.each<[string, ReturnType<typeof featureA>]>([
    ["object-form streamHandler with access rule", streamFeatures({ roles: ["User"] })],
    ["openToAll access rule on a stream handler", streamFeatures(openToAll)],
    ["anonymous with an ip-bucketed rate limit", streamFeatures({ roles: ["anonymous"] }, perIp)],
  ])("accepts %s", (_name, features) => {
    expect(() => validateBoot(features)).not.toThrow();
  });

  test("throws when an anonymous stream handler uses a user-bucketed rate limit", () => {
    const features = streamFeatures({ roles: ["anonymous"] }, { per: "user" });
    expect(() => validateBoot(features)).toThrow(
      /stream handler "a:stream:chat:complete" allows anonymous callers/i,
    );
  });
});

describe("additionalRateLimits", () => {
  const emailBucket = [{ per: { payloadField: "email" }, limit: 3, windowSeconds: 86400 }];
  const ipHandler = { per: "ip+handler", limit: 10, windowSeconds: 60 } as const;
  const perIp = { per: "ip", limit: 10, windowSeconds: 60 } as const;
  type WriteOptions = Parameters<Parameters<FeatureSetup>[0]["writeHandler"]>[0];
  const mailWrite = (rest: Partial<Pick<WriteOptions, "rateLimit" | "additionalRateLimits">>) =>
    featureA((r) => {
      r.writeHandler({
        name: "request",
        schema: z.object({ email: z.string() }),
        handler: succeed,
        access: { roles: ["anonymous"] },
        additionalRateLimits: emailBucket,
        ...rest,
      });
    });

  test.each<[string, ReturnType<typeof featureA>, RegExp]>([
    ["no rateLimit", mailWrite({}), /write handler "a:write:request"/],
    [
      "a disabled rateLimit",
      mailWrite({ rateLimit: { disabled: true, reason: "test" } }),
      /no ip-keyed rateLimit/,
    ],
    [
      "a user-bucketed rateLimit",
      mailWrite({ rateLimit: { per: "tenant", limit: 10, windowSeconds: 60 } }),
      /no ip-keyed rateLimit/,
    ],
    [
      "a payloadField not in the schema",
      mailWrite({
        rateLimit: ipHandler,
        additionalRateLimits: [{ per: { payloadField: "emial" }, limit: 3, windowSeconds: 60 }],
      }),
      /payloadField "emial"/,
    ],
    ["an empty array", mailWrite({ rateLimit: perIp, additionalRateLimits: [] }), /empty array/],
    [
      "a non-positive limit",
      mailWrite({
        rateLimit: perIp,
        additionalRateLimits: [{ per: { payloadField: "email" }, limit: 0, windowSeconds: 60 }],
      }),
      /positive integer/,
    ],
  ])("throws for an anonymous handler with %s", (_name, features, error) => {
    expect(() => validateBoot(features)).toThrow(error);
  });

  test("accepts an anonymous handler with an ip-keyed rateLimit and a schema field", () => {
    expect(() => validateBoot(mailWrite({ rateLimit: ipHandler }))).not.toThrow();
  });

  const lookup = {
    name: "lookup",
    schema: z.object({ caseId: z.string() }),
    handler: async () => ({}),
    access: { roles: ["anonymous"] },
  };
  const queryWith = (additionalRateLimits: readonly PayloadRateLimitOption[]) =>
    featureA((r) => {
      r.queryHandler({ ...lookup, rateLimit: perIp, additionalRateLimits });
    });
  const caseBucket = {
    per: { payloadField: "caseId" },
    scope: "ip",
    limit: 3,
    windowSeconds: 86400,
  } as const;
  const unscoped = { per: { payloadField: "caseId" }, limit: 30, windowSeconds: 86400 };

  test.each<[string, PayloadRateLimitOption[]]>([
    ["scope ip", [caseBucket]],
    ["the same field with and without scope", [caseBucket, unscoped]],
  ])("accepts %s on a query handler", (_name, limits) => {
    expect(() => validateBoot(queryWith(limits))).not.toThrow();
  });

  test("throws for an anonymous query handler without an ip-keyed rateLimit", () => {
    const features = featureA((r) => {
      r.queryHandler({ ...lookup, additionalRateLimits: [caseBucket] });
    });
    expect(() => validateBoot(features)).toThrow(/query handler "a:query:lookup"/);
  });

  test.each<[string, PayloadRateLimitOption[], RegExp]>([
    [
      "a query payloadField not in the schema",
      [{ ...caseBucket, per: { payloadField: "csaeId" } }],
      /payloadField "csaeId"/,
    ],
    ["a duplicate field and scope", [caseBucket, caseBucket], /scope "ip" more than once/],
  ])("throws for %s", (_name, limits, error) => {
    expect(() => validateBoot(queryWith(limits))).toThrow(error);
  });
});
