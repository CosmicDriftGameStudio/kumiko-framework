// Preloaded into the screenshot server (`bun --preload`): the model listings of the three provider
// addresses are answered from fixtures, every other outbound call is refused, so no screenshot run
// reaches a real provider and no key leaves the machine.
import dns from "node:dns/promises";
import { RATE_LIMITED_BRIEFLY_HOST, RATE_LIMITED_HOST } from "./rate-limited-hosts.ts";

const PUBLIC_PLACEHOLDER_ADDRESS = "93.184.216.34";
const ANTHROPIC_HOST = "api.anthropic.com";
const OPENAI_HOST = "api.openai.com";
const OPENROUTER_HOST = "openrouter.ai";
// Chat answers 429 with a Retry-After, so the agent panel shows its provider-error notice.
const RETRY_AFTER_SECONDS_BY_HOST = new Map([
  [RATE_LIMITED_HOST, "20"],
  [RATE_LIMITED_BRIEFLY_HOST, "2"],
]);
const OPENROUTER_MODEL_COUNT = 312;
const TRANSCRIPTION_MODEL = "qwen/qwen3-asr-flash-2026-02-10";

const ANTHROPIC_MODELS = [
  "claude-opus-5",
  "claude-sonnet-5-5",
  "claude-haiku-5",
  "claude-opus-4-7",
  "claude-sonnet-4-6",
  "claude-haiku-4-5",
  "claude-opus-4-1",
  "claude-sonnet-4-5",
  "claude-3-7-sonnet",
];

const TEXT_MODEL_PARAMETERS = ["tools", "tool_choice", "structured_outputs"];

function openRouterTextModel(id: string, inputModalities: string[] = ["text"]) {
  return {
    id,
    architecture: { input_modalities: inputModalities, output_modalities: ["text"] },
    supported_parameters: TEXT_MODEL_PARAMETERS,
  };
}

function openRouterBaseListing() {
  const named = [
    openRouterTextModel("anthropic/claude-sonnet-5-5", ["text", "image"]),
    openRouterTextModel("openai/gpt-4o", ["text", "image"]),
    openRouterTextModel("google/gemini-3-flash", ["text", "image"]),
  ];
  const fillerCount = OPENROUTER_MODEL_COUNT - named.length - 1;
  const filler = Array.from({ length: fillerCount }, (_, index) =>
    openRouterTextModel(`vendor-${Math.floor(index / 20)}/model-${index}`),
  );
  return [...named, ...filler];
}

function transcriptionListing() {
  return [
    {
      id: TRANSCRIPTION_MODEL,
      architecture: { input_modalities: ["audio"], output_modalities: ["transcription"] },
    },
  ];
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function fixtureFor(host: string, url: URL): Response | undefined {
  if (host === ANTHROPIC_HOST && url.pathname === "/v1/models") {
    return json({ data: ANTHROPIC_MODELS.map((id) => ({ id })) });
  }
  if (host === OPENAI_HOST && url.pathname === "/v1/models") {
    return json({ error: { message: "Incorrect API key provided" } }, 401);
  }
  if (host === OPENROUTER_HOST && url.pathname === "/api/v1/models") {
    const output = url.searchParams.get("output_modalities");
    if (output === "transcription") return json({ data: transcriptionListing() });
    if (output === "speech") return json({ data: [] });
    return json({ data: openRouterBaseListing() });
  }
  const retryAfter = RETRY_AFTER_SECONDS_BY_HOST.get(host);
  if (retryAfter !== undefined && url.pathname === "/v1/models") {
    return json({ data: [{ id: "fake-model" }] });
  }
  if (retryAfter !== undefined && url.pathname === "/v1/chat/completions") {
    return new Response(JSON.stringify({ error: { message: "Rate limit reached" } }), {
      status: 429,
      headers: { "content-type": "application/json", "retry-after": retryAfter },
    });
  }
  return undefined;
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
