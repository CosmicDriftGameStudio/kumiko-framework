// Attack on the provider egress guard: internal targets spelled in forms a naive host check misses,
// both at save time and at the fetch the provider SDKs run through. A real loopback server counts
// every request that gets through.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { isPublicProviderEndpoint, isValidProviderEndpoint } from "../connections/endpoint.ts";
import { egressFetchFor } from "../providers/provider-credentials.ts";
import { withLoopbackOptIn } from "../testing.ts";

type LookupFn = NonNullable<Parameters<typeof isPublicProviderEndpoint>[1]>;

const resolvingTo = (address: string): LookupFn =>
  // @cast-boundary the guard reads the first address only; the full lookup overload set is not modelled
  (async () => [{ address, family: address.includes(":") ? 6 : 4 }]) as unknown as LookupFn;

const ENCODED_INTERNAL_TARGETS = [
  "http://2130706433/v1",
  "http://0x7f000001/v1",
  "http://0x7f.0x0.0x0.0x1/v1",
  "http://0177.0.0.1/v1",
  "http://127.1/v1",
  "http://0.0.0.0/v1",
  "http://[::ffff:127.0.0.1]/v1",
  "http://[::ffff:7f00:1]/v1",
  "http://[::ffff:a9fe:a9fe]/v1",
  "http://[fd00::1]/v1",
  "http://[fe80::1]/v1",
  "http://100.64.0.1/v1",
  "http://169.254.169.254./v1",
] as const;

let hits = 0;
let server: ReturnType<typeof Bun.serve>;
let restoreLoopbackOptIn: () => void;

beforeAll(() => {
  server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      hits += 1;
      if (new URL(request.url).pathname === "/redirect") {
        return new Response(null, {
          status: 302,
          headers: { location: "http://169.254.169.254/latest/meta-data/" },
        });
      }
      return new Response("reached");
    },
  });
});

afterAll(() => server.stop(true));

beforeEach(() => {
  hits = 0;
  restoreLoopbackOptIn = withLoopbackOptIn(undefined);
});

afterEach(() => restoreLoopbackOptIn());

describe("egress guard against encoded internal addresses", () => {
  test.each([...ENCODED_INTERNAL_TARGETS])("save time refuses %s", async (endpoint) => {
    const accepted =
      isValidProviderEndpoint(endpoint) &&
      (await isPublicProviderEndpoint(endpoint, resolvingTo("93.184.216.34")));
    expect(accepted).toBe(false);
  });

  test("a public name that resolves to the metadata address is refused at save time", async () => {
    expect(
      await isPublicProviderEndpoint(
        "https://metadata.example.com/v1",
        resolvingTo("169.254.169.254"),
      ),
    ).toBe(false);
  });

  test("without the opt-in the fetch never reaches a loopback provider, in any spelling", async () => {
    const port = server.port;
    const spellings = [
      `http://127.0.0.1:${port}/v1/models`,
      `http://localhost:${port}/v1/models`,
      `http://2130706433:${port}/v1/models`,
      `http://127.1:${port}/v1/models`,
      `http://[::ffff:127.0.0.1]:${port}/v1/models`,
    ];
    const outcomes: string[] = [];
    for (const target of spellings) {
      try {
        const response = await egressFetchFor(target)(target);
        outcomes.push(`${target} -> ${response.status}`);
      } catch {
        outcomes.push(`${target} -> refused`);
      }
    }
    expect(hits).toBe(0);
    expect(outcomes.every((outcome) => outcome.endsWith("refused"))).toBe(true);
  });

  test("with the opt-in a loopback provider cannot bounce the call to the metadata address", async () => {
    restoreLoopbackOptIn();
    restoreLoopbackOptIn = withLoopbackOptIn("true");
    const endpoint = `http://127.0.0.1:${server.port}/v1`;
    const guarded = egressFetchFor(endpoint);
    await expect(guarded(`http://127.0.0.1:${server.port}/redirect`)).rejects.toThrow(
      "redirect crosses host",
    );
    await expect(guarded("http://169.254.169.254/latest/meta-data/")).rejects.toThrow(
      "target not in allowlist",
    );
    expect(hits).toBe(1);
  });
});
