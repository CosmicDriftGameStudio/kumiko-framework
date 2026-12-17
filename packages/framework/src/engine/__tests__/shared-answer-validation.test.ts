import { describe, expect, test } from "bun:test";
import type {
  AccessRule,
  PayloadRateLimitOption,
  RateLimitOption,
} from "@cosmicdrift/kumiko-types/handlers";
import * as z from "zod";
import { defineFeature } from "../define-feature.ts";
import { createEntity, createTextField } from "../factories.ts";
import { createRegistry } from "../registry.ts";

type Overrides = {
  readonly access?: AccessRule;
  readonly schema?: z.ZodType;
  readonly live?: {
    readonly liveEntities?: readonly string[];
    readonly liveSources?: readonly string[];
  };
  readonly rateLimit?: RateLimitOption;
  readonly additionalRateLimits?: readonly PayloadRateLimitOption[];
  readonly dispatchOnly?: true;
};

const IP_LIMIT: RateLimitOption = { per: "ip", limit: 60, windowSeconds: 60 };

function boot(overrides: Overrides = {}) {
  return createRegistry([
    defineFeature("demo", (r) => {
      r.entity(
        createEntity({
          name: "notice",
          table: "demo_notices",
          fields: { title: createTextField({ personal: false, reason: "test_fixture" }) },
        }),
      );
      r.queryHandler({
        name: "page",
        schema: overrides.schema ?? z.object({}),
        access: overrides.access ?? { roles: ["anonymous"] },
        rateLimit: overrides.rateLimit ?? IP_LIMIT,
        ...(overrides.additionalRateLimits && {
          additionalRateLimits: overrides.additionalRateLimits,
        }),
        ...(overrides.live ?? { liveEntities: ["notice"] }),
        ...(overrides.dispatchOnly && { dispatchOnly: true }),
        sharedAnswer: true,
        handler: async () => ({}),
      });
    }),
  ]);
}

describe("sharedAnswer boot validation", () => {
  test("an anonymous query with live entities and a per-IP limit boots", () => {
    expect(boot().getQueryHandler("demo:query:page")?.sharedAnswer).toBe(true);
  });

  test("not anonymously callable is refused", () => {
    expect(() => boot({ access: { roles: ["Admin"] } })).toThrow(
      "sets sharedAnswer but is not callable anonymously",
    );
  });

  test("dispatchOnly is refused", () => {
    expect(() => boot({ dispatchOnly: true })).toThrow("is dispatchOnly");
  });

  test("a schema that rejects {} is refused", () => {
    expect(() => boot({ schema: z.object({ id: z.string() }) })).toThrow(
      "does not accept the empty payload",
    );
  });

  test("without liveEntities or liveSources is refused", () => {
    expect(() => boot({ live: {} })).toThrow("declares neither liveEntities nor liveSources");
  });

  test("a per-tenant rate limit is refused", () => {
    expect(() => boot({ rateLimit: { per: "tenant", limit: 60, windowSeconds: 60 } })).toThrow(
      'rateLimit that is not per "ip" or "ip+handler"',
    );
  });

  test("a limit per payload field is refused", () => {
    expect(() =>
      boot({
        additionalRateLimits: [{ per: { payloadField: "id" }, limit: 60, windowSeconds: 60 }],
      }),
    ).toThrow("has additionalRateLimits");
  });
});
