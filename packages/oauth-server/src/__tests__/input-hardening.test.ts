import { beforeEach, describe, expect, test } from "bun:test";
import { clearClientMetadataCache, resolveClientMetadata } from "../cimd.ts";
import { createConsentGrantHandler } from "../handlers/consent.write.ts";
import { resolveOauthOptions } from "../options.ts";
import { createInMemoryMcpTokenPort } from "../testing.ts";

const CLIENT_URL = "https://app.example.com/client.json";

const base = {
  issuer: "https://app.example.test",
  scopes: ["tokens:read"],
  mcpTokens: createInMemoryMcpTokenPort().port,
};

const document = (clientName: string) =>
  JSON.stringify({
    client_id: CLIENT_URL,
    client_name: clientName,
    redirect_uris: ["https://app.example.com/callback"],
  });

beforeEach(() => clearClientMetadataCache());

describe("client name", () => {
  test("loses direction controls and line separators", async () => {
    const result = await resolveClientMetadata(CLIENT_URL, {
      fetch: async () =>
        new Response(document("Claude\u202e\u0007\u200b App\u2028\n\t von\u2066 Acme Desk")),
    });
    expect(result).toMatchObject({ ok: true, clientName: "Claude App von Acme Desk" });
  });

  async function shownName(clientName: string) {
    clearClientMetadataCache();
    return resolveClientMetadata(CLIENT_URL, {
      fetch: async () => new Response(document(clientName)),
    });
  }

  test("loses stacked combining marks beyond three", async () => {
    const stacked = `App${"\u0336".repeat(40)}`;
    expect(await shownName(stacked)).toMatchObject({
      ok: true,
      clientName: `App${"\u0336".repeat(3)}`,
    });
  });

  test.each(["\u3164\u115f\u1160\uffa0", "\u3164 \u3164", "\u0301\u0301"])(
    "showing nothing (%j) makes the document invalid",
    async (name) => {
      expect(await shownName(name)).toEqual({ ok: false, reason: "invalid_document" });
    },
  );

  test.each([
    "Andr\u00e9s Caf\u00e9",
    "\u092b\u093c\u0940\u0902 \u0939\u093f\u0928\u094d\u0926\u0940",
  ])("%s stays unchanged", async (name) => {
    expect(await shownName(name)).toMatchObject({ ok: true, clientName: name });
  });

  test("made of control characters only makes the document invalid", async () => {
    const result = await resolveClientMetadata(CLIENT_URL, {
      fetch: async () => new Response(document("\u202e\u200b")),
    });
    expect(result).toEqual({ ok: false, reason: "invalid_document" });
  });
});

describe("metadata encoding", () => {
  test("asks for an uncompressed answer", async () => {
    let asked: string | null = null;
    await resolveClientMetadata(CLIENT_URL, {
      fetch: async (_url, init) => {
        asked = new Headers(init.headers).get("accept-encoding");
        return new Response(document("App"));
      },
    });
    expect<string | null>(asked).toBe("identity");
  });

  test("refuses a server that compresses anyway", async () => {
    const server = Bun.serve({
      port: 0,
      fetch: () =>
        new Response(Bun.gzipSync(new TextEncoder().encode(document("App"))), {
          headers: { "content-encoding": "gzip" },
        }),
    });
    try {
      // Real fetch with the resolver's own init: only the address is swapped for the local server.
      const result = await resolveClientMetadata(CLIENT_URL, {
        fetch: (_url, init) => fetch(server.url, init),
      });
      expect(result).toEqual({ ok: false, reason: "invalid_document" });
    } finally {
      await server.stop(true);
    }
  });
});

describe("issuer and resource", () => {
  test.each([
    "https://app.example.com/pfad",
    "https://app.example.com?x=1",
    "https://app.example.com#f",
    "http://localhost.example.com",
    "http://app.example.com",
  ])("issuer %s is refused at boot", (issuer) => {
    expect(() => resolveOauthOptions({ ...base, issuer })).toThrow(/issuer/);
  });

  test.each(["https://app.example.com", "http://localhost:4175", "http://127.0.0.1:3000"])(
    "issuer %s is accepted",
    (issuer) => {
      expect(resolveOauthOptions({ ...base, issuer }).resource).toBe(`${issuer}/api/mcp`);
    },
  );
});

test("the grant description names the configured code lifetime", () => {
  const handler = createConsentGrantHandler(resolveOauthOptions({ ...base, codeTtlSeconds: 300 }));
  expect(handler.description).toContain("valid 300 seconds");
});
