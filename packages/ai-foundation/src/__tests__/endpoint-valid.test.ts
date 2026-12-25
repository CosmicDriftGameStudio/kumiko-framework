import { describe, expect, test } from "bun:test";
import { endpointWithoutCredentials, isValidProviderEndpoint } from "../connections/endpoint.ts";

describe("isValidProviderEndpoint", () => {
  test("accepts a plain https address", () => {
    expect(isValidProviderEndpoint("https://api.example.com/v1")).toBe(true);
  });

  test.each([
    ["query string", "https://api.example.com/v1?x=1"],
    ["fragment", "https://api.example.com/v1#x"],
    ["username", "https://user@api.example.com/v1"],
    ["username and password", "https://user:secret@api.example.com/v1"],
    ["empty username with password", "https://:secret@api.example.com/v1"],
    ["non-http scheme", "ftp://api.example.com/v1"],
  ])("rejects %s", (_label, endpoint) => {
    expect(isValidProviderEndpoint(endpoint)).toBe(false);
  });
});

describe("endpointWithoutCredentials", () => {
  test("keeps a clean address unchanged", () => {
    expect(endpointWithoutCredentials("https://api.example.com/v1")).toBe(
      "https://api.example.com/v1",
    );
  });

  test("strips userinfo, query and fragment from an older row", () => {
    expect(endpointWithoutCredentials("https://user:pass@api.example.com/v1?key=abc#x")).toBe(
      "https://api.example.com/v1",
    );
  });

  test("hides an address it cannot parse", () => {
    expect(endpointWithoutCredentials("not a url")).toBeNull();
    expect(endpointWithoutCredentials(null)).toBeNull();
  });
});
