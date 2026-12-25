import { describe, expect, test } from "bun:test";
import {
  classifyProviderFailure,
  isCallAbortError,
  ProviderCallNotSentError,
} from "../providers/provider-failure.ts";

describe("classifyProviderFailure status handling", () => {
  test("HTTP 408 reads as timeout", () => {
    expect(classifyProviderFailure({ httpStatus: 408 }).failureClass).toBe("timeout");
    expect(classifyProviderFailure({ status: 408 }).failureClass).toBe("timeout");
  });

  test.each([
    [429, "rate_limited"],
    [408, "timeout"],
    [503, "unavailable"],
    [400, "failed"],
  ] as const)("numeric providerErrorCode %p without status classifies as %p", (code, expected) => {
    expect(classifyProviderFailure({ providerErrorCode: code }).failureClass).toBe(expected);
  });

  test("numeric string providerErrorCode is treated as a status", () => {
    expect(classifyProviderFailure({ providerErrorCode: "429" }).failureClass).toBe("rate_limited");
    expect(classifyProviderFailure({ providerErrorCode: "502" }).failureClass).toBe("unavailable");
  });

  test("non-numeric providerErrorCode stays failed", () => {
    expect(classifyProviderFailure({ providerErrorCode: "rate_limit_exceeded" }).failureClass).toBe(
      "failed",
    );
  });

  test("an explicit status wins over providerErrorCode", () => {
    expect(classifyProviderFailure({ httpStatus: 400, providerErrorCode: 429 }).failureClass).toBe(
      "failed",
    );
  });

  test("rate_limited keeps retryAfterSeconds", () => {
    expect(classifyProviderFailure({ providerErrorCode: 429, retryAfterSeconds: 12 })).toEqual({
      failureClass: "rate_limited",
      retryAfterSeconds: 12,
    });
  });
});

describe("isCallAbortError", () => {
  test("an abort or deadline that cut a sent call counts", () => {
    expect(isCallAbortError(Object.assign(new Error("gone"), { name: "AbortError" }))).toBe(true);
    expect(isCallAbortError(new DOMException("deadline", "TimeoutError"))).toBe(true);
  });

  test("an abort before anything was sent does not count, but still classifies as its reason", () => {
    const notSent = new ProviderCallNotSentError(new DOMException("deadline", "TimeoutError"));
    expect(isCallAbortError(notSent)).toBe(false);
    expect(isCallAbortError(new Error("wrapped", { cause: notSent }))).toBe(false);
    expect(classifyProviderFailure(notSent).failureClass).toBe("timeout");
  });
});
