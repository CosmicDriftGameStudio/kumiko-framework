import { describe, expect, test } from "bun:test";
import type {
  QueryHandlerDefinition,
  WriteHandlerDefinition,
} from "@cosmicdrift/kumiko-types/define-handler";
import type { KumikoEventTypeMap } from "@cosmicdrift/kumiko-types/event-type-map";
import type { RateLimitDeclaration } from "@cosmicdrift/kumiko-types/handlers";
import * as z from "zod";
import { defineFeature } from "../../define-feature.ts";
import { validateHandlerAccess } from "../entity-handler.ts";

const ADMIN = { roles: ["Admin"] };
const ANONYMOUS = { roles: ["anonymous"] };
const ANONYMOUS_OR_ADMIN = { roles: ["anonymous", "Admin"] };
const succeed = async () => ({ isSuccess: true as const, data: {} });

const schema = z.object({ topic: z.string(), other: z.string() });
type AnyWriteHandler = WriteHandlerDefinition<
  string,
  typeof schema,
  unknown,
  KumikoEventTypeMap,
  undefined,
  "skip"
>;
type WriteOptions = Partial<Omit<AnyWriteHandler, "name" | "schema" | "handler">>;
type QueryOptions = Partial<Omit<QueryHandlerDefinition, "name" | "schema" | "handler">>;

const writing = (options: WriteOptions) => () =>
  validateHandlerAccess(
    defineFeature("demo", (r) => {
      r.writeHandler({ name: "act", schema, access: ADMIN, handler: succeed, ...options });
    }),
  );

const querying = (options: QueryOptions) => () =>
  validateHandlerAccess(
    defineFeature("demo", (r) => {
      r.queryHandler({
        name: "find",
        schema,
        access: ADMIN,
        handler: async () => ({}),
        ...options,
      });
    }),
  );

type Case = readonly [name: string, check: () => void];
type RejectedCase = readonly [name: string, check: () => void, message: RegExp];

function itAccepts(cases: readonly Case[]) {
  test.each(cases)("accepts %s", (_name, check) => {
    expect(check).not.toThrow();
  });
}

function itRejects(cases: readonly RejectedCase[]) {
  test.each(cases)("rejects %s", (_name, check, message) => {
    expect(check).toThrow(message);
  });
}

describe("agent effect", () => {
  itAccepts([
    ["a low-risk proposal write", writing({ agent: { risk: "low", effect: "proposal" } })],
    ["an outbound write with risk mid", writing({ agent: { risk: "mid", effect: "outbound" } })],
  ]);

  itRejects([
    [
      "a proposal write with risk mid",
      writing({ agent: { risk: "mid", effect: "proposal" } }),
      /demo:write:act.*risk: "low"/s,
    ],
    [
      "a proposal write with risk high",
      writing({ agent: { risk: "high", effect: "proposal" } }),
      /agent\.risk "high"/,
    ],
    [
      "a proposal write without a risk, the write default is mid",
      writing({ agent: { effect: "proposal" } }),
      /mid \(default\)/,
    ],
    [
      "a proposal query",
      querying({ agent: { risk: "low", effect: "proposal" } }),
      /only write handlers have an effect/,
    ],
    [
      "an outbound query",
      querying({ agent: { effect: "outbound" } }),
      /only write handlers have an effect/,
    ],
  ]);
});

describe("phases before the transaction", () => {
  const perCommand = { transaction: "perCommand" } as const;
  const skipNested = { beforeTransactionWhenNested: "skip" } as const;
  const beforeTransaction = async () => ({ isSuccess: true as const, data: undefined });
  const reserveBeforeTransaction = async () => undefined;

  itAccepts([
    ["perCommand without a phase", writing(perCommand)],
    ["skip together with beforeTransaction", writing({ ...skipNested, beforeTransaction })],
  ]);

  itRejects([
    [
      "perCommand with beforeTransaction",
      writing({ ...perCommand, beforeTransaction }),
      /demo:write:act.*beforeTransaction/s,
    ],
    [
      "perCommand with reserveBeforeTransaction",
      writing({ ...perCommand, reserveBeforeTransaction }),
      /reserveBeforeTransaction/,
    ],
    [
      "skip without beforeTransaction",
      writing(skipNested),
      /demo:write:act.*without beforeTransaction/,
    ],
    [
      "skip with reserveBeforeTransaction",
      writing({ ...skipNested, beforeTransaction, reserveBeforeTransaction }),
      /reserveBeforeTransaction/,
    ],
    [
      "skip with perCommand",
      writing({ ...skipNested, ...perCommand, beforeTransaction }),
      /perCommand/,
    ],
  ]);
});

const per = <const TPer>(scope: TPer) => ({ per: scope, limit: 5, windowSeconds: 60 });
const DISABLED = { disabled: true, reason: "internal replay path" } as const;
const byTopic = per({ payloadField: "topic" });

describe("rateLimit", () => {
  const rateLimitCost = () => 3;

  itAccepts([
    ["a list of distinct buckets", writing({ rateLimit: [per("user"), per("tenant+handler")] })],
    ["a disabled rateLimit with a reason", writing({ rateLimit: DISABLED })],
    ["rateLimitCost on a tenant bucket", writing({ rateLimit: per("tenant"), rateLimitCost })],
    [
      "distinct payload fields",
      writing({ additionalRateLimits: [byTopic, per({ payloadField: "other" })] }),
    ],
  ]);

  itRejects([
    [
      "an empty list",
      // @cast-boundary test-fixture — the type forbids an empty list, boot validation must too
      writing({ rateLimit: [] as unknown as RateLimitDeclaration }),
      /write handler "demo:write:act" declares rateLimit as an empty array/,
    ],
    [
      "the same per twice",
      writing({ rateLimit: [per("user"), { ...per("user"), limit: 10 }] }),
      /"demo:write:act" declares rateLimit with per "user" more than once/,
    ],
    [
      "the same payloadField twice",
      writing({ additionalRateLimits: [byTopic, { ...byTopic, limit: 50 }] }),
      /"demo:write:act" declares additionalRateLimits with payloadField "topic" more than once/,
    ],
    [
      "a disabled rateLimit with an empty reason",
      writing({ rateLimit: { disabled: true, reason: "" } }),
      /demo:write:act.*rateLimit: \{ disabled: true \}/s,
    ],
    [
      "rateLimitCost without a rateLimit",
      writing({ rateLimitCost }),
      /demo:write:act.*rateLimitCost/,
    ],
    [
      "rateLimitCost on a disabled rateLimit",
      writing({ rateLimit: DISABLED, rateLimitCost }),
      /rateLimitCost/,
    ],
    [
      "rateLimitCost on an ip bucket",
      writing({ rateLimit: per("ip"), rateLimitCost }),
      /rateLimitCost.*anonymous or ip-limited/,
    ],
    [
      "rateLimitCost on an anonymous handler",
      writing({ access: ANONYMOUS, rateLimit: per("tenant"), rateLimitCost }),
      /rateLimitCost.*anonymous or ip-limited/,
    ],
  ]);
});

describe("anonymous access", () => {
  const ipBuckets = [per("ip"), per("ip+handler")] as const;

  itAccepts([
    ["a disabled rateLimit", writing({ access: ANONYMOUS_OR_ADMIN, rateLimit: DISABLED })],
    ["an ip rateLimit", writing({ access: ANONYMOUS_OR_ADMIN, rateLimit: per("ip") })],
    ["only the anonymous role", writing({ access: ANONYMOUS, rateLimit: per("ip") })],
    ["only ip-keyed buckets", writing({ access: ANONYMOUS, rateLimit: ipBuckets })],
    [
      "openToAll, unlike the role all",
      writing({ access: { openToAll: { reason: "any signed-in test user" } } }),
    ],
  ]);

  itRejects([
    [
      "no rateLimit",
      writing({ access: ANONYMOUS_OR_ADMIN }),
      /demo:write:act.*declares no rateLimit/s,
    ],
    [
      "[ip, user]: the user bucket is one global tap",
      writing({ access: ANONYMOUS, rateLimit: [per("ip"), per("user")] }),
      /rateLimit\.per="user"/,
    ],
    [
      'a write handler with the role "all"',
      writing({ access: { roles: ["all"] } }),
      /demo:write:act.*no session ever carries the role "all"/s,
    ],
    [
      'a query handler with the role "all"',
      querying({ access: { roles: ["all"] } }),
      /demo:query:find/,
    ],
  ]);
});

describe("tenantlessAnonymous", () => {
  const tenantless = (options: WriteOptions) =>
    writing({ access: ANONYMOUS, tenantlessAnonymous: true, ...options });
  const tenantlessQuery = (options: QueryOptions) =>
    querying({ access: ANONYMOUS, tenantlessAnonymous: true, ...options });

  itAccepts([
    ["an ip rateLimit", tenantless({ rateLimit: per("ip") })],
    ["an ip+handler rateLimit", tenantless({ rateLimit: per("ip+handler") })],
    ["a list of ip-scoped buckets", tenantless({ rateLimit: [per("ip"), per("ip+handler")] })],
    [
      "a query for anonymous and any signed-in caller",
      tenantlessQuery({
        access: { roles: ["anonymous"], anySignedIn: true },
        rateLimit: per("ip+handler"),
      }),
    ],
  ]);

  itRejects([
    [
      "a second role",
      tenantless({ access: ANONYMOUS_OR_ADMIN, rateLimit: per("ip") }),
      /demo:write:act.*not exactly/s,
    ],
    ["another role", tenantless({ access: ADMIN, rateLimit: per("ip") }), /not exactly/],
    ["a missing rateLimit", tenantless({}), /demo:write:act/],
    ["a disabled rateLimit", tenantless({ rateLimit: DISABLED }), /without a rateLimit/],
    [
      "[ip, tenant]",
      tenantless({ rateLimit: [per("ip"), per("tenant")] }),
      /rateLimit\.per "tenant"/,
    ],
    ["a query without a rateLimit", tenantlessQuery({}), /demo:query:find/],
    [
      "a query with a second role",
      tenantlessQuery({ access: ANONYMOUS_OR_ADMIN, rateLimit: per("ip+handler") }),
      /not exactly/,
    ],
  ]);

  test.each(["tenant", "user", "tenant+handler", "user+handler"] as const)(
    "rejects a rateLimit per %s",
    (scope) => {
      expect(tenantless({ rateLimit: per(scope) })).toThrow(/"ip" or "ip\+handler"/);
    },
  );
});

describe("dispatchOnly", () => {
  itAccepts([
    ["a write with role access", writing({ dispatchOnly: true })],
    ["runsWhenFeatureOff", writing({ dispatchOnly: true, runsWhenFeatureOff: true })],
  ]);

  itRejects([
    [
      "an exposed write",
      writing({ dispatchOnly: true, agent: { expose: true } }),
      /demo:write:act/,
    ],
    [
      "an exposed query",
      querying({ dispatchOnly: true, agent: { expose: true } }),
      /demo:query:find/,
    ],
    [
      "a tenantless anonymous write",
      writing({
        dispatchOnly: true,
        access: ANONYMOUS,
        rateLimit: per("ip"),
        tenantlessAnonymous: true,
      }),
      /demo:write:act/,
    ],
    [
      "runsWhenFeatureOff without dispatchOnly",
      writing({ dispatchOnly: false, runsWhenFeatureOff: true }),
      /runsWhenFeatureOff without dispatchOnly/,
    ],
  ]);
});
