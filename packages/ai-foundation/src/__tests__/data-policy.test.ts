import { describe, expect, test } from "bun:test";
import { UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import * as z from "zod";
import {
  assertEuZdrConnection,
  DEFAULT_EU_ZDR_ENDPOINTS,
  effectiveProviderRouting,
  isEuZdrEndpoint,
  parseProviderRouting,
  refuseUnroutableEuZdrRequest,
} from "../connections/data-policy.ts";
import { AiFoundationReasons } from "../reasons.ts";

function reasonOfThrown(run: () => unknown): string | undefined {
  try {
    run();
  } catch (error) {
    if (error instanceof UnprocessableError) {
      return z.looseObject({ reason: z.string() }).parse(error.details).reason;
    }
    throw error;
  }
  return undefined;
}

describe("parseProviderRouting", () => {
  test("accepts the OpenRouter fields a connection may pin", () => {
    const routing = {
      zdr: true,
      data_collection: "deny",
      allow_fallbacks: false,
      order: ["mistral", "nebius"],
      only: ["mistral"],
    };
    expect(parseProviderRouting(routing)).toEqual({ ...routing, data_collection: "deny" });
  });

  test("null and undefined mean no routing", () => {
    expect(parseProviderRouting(null)).toBeUndefined();
    expect(parseProviderRouting(undefined)).toBeUndefined();
  });

  test.each([
    ["an unknown field", { zdr: true, sort: "price" }],
    ["a data_collection value outside allow|deny", { data_collection: "maybe" }],
    ["an empty provider list", { order: [] }],
    ["a provider slug with spaces", { only: ["mistral ai"] }],
    ["a non-object", "zdr"],
  ])("refuses %s", (_label, value) => {
    expect(reasonOfThrown(() => parseProviderRouting(value))).toBe(
      AiFoundationReasons.providerRoutingInvalid,
    );
  });
});

describe("isEuZdrEndpoint", () => {
  test("matches by origin, so the API path is free", () => {
    expect(isEuZdrEndpoint("https://eu.openrouter.ai/api/v1", DEFAULT_EU_ZDR_ENDPOINTS)).toBe(true);
  });

  test.each([
    "https://openrouter.ai/api/v1",
    "https://eu.openrouter.ai.attacker.example/api/v1",
    "https://eu.openrouter.ai:8443/api/v1",
    "http://eu.openrouter.ai/api/v1",
    "not a url",
  ])("refuses %s", (endpoint) => {
    expect(isEuZdrEndpoint(endpoint, DEFAULT_EU_ZDR_ENDPOINTS)).toBe(false);
  });

  test("an http entry only counts when it is a literal loopback address", () => {
    expect(isEuZdrEndpoint("http://localhost:1/v1", ["http://localhost:1"])).toBe(true);
    expect(isEuZdrEndpoint("http://eu.example.com/v1", ["http://eu.example.com"])).toBe(false);
  });
});

describe("effectiveProviderRouting", () => {
  test("leaves the routing alone without the EU/ZDR mark", () => {
    expect(effectiveProviderRouting({ data_collection: "allow" }, false)).toEqual({
      data_collection: "allow",
    });
    expect(effectiveProviderRouting(undefined, false)).toBeUndefined();
  });

  test("forces zdr and data_collection deny over what the connection says", () => {
    expect(
      effectiveProviderRouting({ zdr: false, data_collection: "allow", order: ["mistral"] }, true),
    ).toEqual({ zdr: true, data_collection: "deny", order: ["mistral"] });
    expect(effectiveProviderRouting(undefined, true)).toEqual({
      zdr: true,
      data_collection: "deny",
    });
  });
});

describe("assertEuZdrConnection", () => {
  test("passes an openai-compatible connection on an allow-listed endpoint", () => {
    expect(() =>
      assertEuZdrConnection(
        "openai-compatible",
        "https://eu.openrouter.ai/api/v1",
        DEFAULT_EU_ZDR_ENDPOINTS,
      ),
    ).not.toThrow();
  });

  test.each([
    ["openai-compatible", "https://openrouter.ai/api/v1", DEFAULT_EU_ZDR_ENDPOINTS],
    ["openai-compatible", undefined, DEFAULT_EU_ZDR_ENDPOINTS],
    ["anthropic", "https://eu.openrouter.ai/api/v1", DEFAULT_EU_ZDR_ENDPOINTS],
    ["openai-compatible", "https://eu.openrouter.ai/api/v1", []],
  ])("refuses kind %s at %s", (kind, endpoint, allowed) => {
    expect(reasonOfThrown(() => assertEuZdrConnection(kind, endpoint, allowed))).toBe(
      AiFoundationReasons.euZdrEndpointNotAllowed,
    );
  });
});

describe("refuseUnroutableEuZdrRequest", () => {
  test("throws only for a route under the EU/ZDR policy", () => {
    expect(() => refuseUnroutableEuZdrRequest({}, "speech")).not.toThrow();
    expect(
      reasonOfThrown(() => refuseUnroutableEuZdrRequest({ euZdrRequired: true }, "speech")),
    ).toBe(AiFoundationReasons.euZdrRequestNotRoutable);
  });
});
