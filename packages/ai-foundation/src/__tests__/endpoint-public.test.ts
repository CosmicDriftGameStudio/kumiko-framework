import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { isPublicProviderEndpoint } from "../connections/endpoint.ts";
import { withAllowedPrivateEndpoints, withLoopbackOptIn } from "../testing.ts";

type LookupFn = NonNullable<Parameters<typeof isPublicProviderEndpoint>[1]>;

const resolvingTo = (address: string): LookupFn =>
  // @cast-boundary the guard reads the first address only; the full lookup overload set is not modelled
  (async () => [{ address, family: address.includes(":") ? 6 : 4 }]) as unknown as LookupFn;

const failingDns: LookupFn = (async () => {
  throw Object.assign(new Error("getaddrinfo ENOTFOUND"), { code: "ENOTFOUND" });
}) as unknown as LookupFn;

let restoreLoopbackOptIn: () => void;
let restoreAllowedPrivate: () => void;

beforeEach(() => {
  restoreLoopbackOptIn = withLoopbackOptIn(undefined);
  restoreAllowedPrivate = withAllowedPrivateEndpoints(undefined);
});

afterEach(() => {
  restoreAllowedPrivate();
  restoreLoopbackOptIn();
});

describe("isPublicProviderEndpoint", () => {
  test("allows a host that resolves to a public address", async () => {
    expect(
      await isPublicProviderEndpoint("https://llm.example.com/v1", resolvingTo("93.184.216.34")),
    ).toBe(true);
  });

  test("rejects a host that resolves to a private address", async () => {
    expect(
      await isPublicProviderEndpoint("https://llm.example.com/v1", resolvingTo("10.0.0.7")),
    ).toBe(false);
  });

  test.each([
    "http://127.0.0.1:11434/v1",
    "http://[::1]:11434/v1",
    "http://169.254.169.254/v1",
    "http://192.168.1.1/v1",
  ])("rejects the literal address %s", async (endpoint) => {
    expect(await isPublicProviderEndpoint(endpoint, resolvingTo("93.184.216.34"))).toBe(false);
  });

  test("allows a literal loopback only with the opt-in", async () => {
    withLoopbackOptIn("true");
    expect(await isPublicProviderEndpoint("http://127.0.0.1:11434/v1", failingDns)).toBe(true);
    expect(await isPublicProviderEndpoint("http://169.254.169.254/v1", failingDns)).toBe(false);
  });

  test("the opt-in does not cover a name that resolves to loopback", async () => {
    withLoopbackOptIn("true");
    expect(
      await isPublicProviderEndpoint("https://evil.example.com/v1", resolvingTo("127.0.0.1")),
    ).toBe(false);
  });

  test("allows a host that does not resolve", async () => {
    expect(await isPublicProviderEndpoint("https://llm.example.com/v1", failingDns)).toBe(true);
  });

  test("a private address is allowed only when the operator lists its exact origin", async () => {
    const endpoint = "http://10.0.0.5:11434/v1";
    expect(await isPublicProviderEndpoint(endpoint, failingDns)).toBe(false);
    withAllowedPrivateEndpoints("http://10.0.0.5:11434");
    expect(await isPublicProviderEndpoint(endpoint, failingDns)).toBe(true);
    expect(await isPublicProviderEndpoint("http://10.0.0.5:11435/v1", failingDns)).toBe(false);
  });
});
