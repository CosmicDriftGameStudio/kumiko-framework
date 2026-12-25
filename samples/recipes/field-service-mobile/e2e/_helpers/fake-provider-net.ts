// Preloaded into the screenshot server (`bun --preload`): the model listing of the
// speech-to-text endpoint is answered from a fixture, every other outbound call is refused, so
// no screenshot run reaches a real provider.
import dns from "node:dns/promises";

const PUBLIC_PLACEHOLDER_ADDRESS = "93.184.216.34";
const STT_HOST = "stt.example.test";
export const TRANSCRIPTION_MODEL = "gpt-4o-mini-transcribe";

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function fixtureFor(host: string, url: URL): Response | undefined {
  if (host !== STT_HOST || url.pathname !== "/v1/models") return undefined;
  return json({ data: [{ id: TRANSCRIPTION_MODEL }] });
}

function isLoopback(hostname: string): boolean {
  return hostname === "localhost" || hostname === "[::1]" || hostname.startsWith("127.");
}

// Egress resolves the host first and then dials the resolved address with the original name in
// the Host header, so the fixture is keyed by that header.
function intendedHost(url: URL, init: RequestInit | undefined): string {
  return new Headers(init?.headers).get("host") ?? url.host;
}

dns.lookup = (async () => [
  { address: PUBLIC_PLACEHOLDER_ADDRESS, family: 4 },
]) as unknown as typeof dns.lookup;

const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(input instanceof Request ? input.url : input.toString());
  if (isLoopback(url.hostname)) return realFetch(input, init);
  const fixture = fixtureFor(intendedHost(url, init), url);
  if (fixture === undefined) {
    throw new Error(`fake provider network: refused ${intendedHost(url, init)}${url.pathname}`);
  }
  return fixture;
}) as typeof fetch;
