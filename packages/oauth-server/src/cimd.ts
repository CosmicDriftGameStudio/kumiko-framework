import { BlockedHostError, egress, readResponseCapped } from "@cosmicdrift/kumiko-framework/http";
import * as z from "zod";

export type ClientMetadata = {
  clientId: string;
  clientName: string;
  redirectUris: readonly string[];
};

export type ClientMetadataFailure = {
  ok: false;
  reason:
    | "not_https"
    | "private_address"
    | "fetch_failed"
    | "too_large"
    | "timeout"
    | "invalid_document"
    | "client_id_mismatch";
};

export type ClientMetadataResult = ({ ok: true } & ClientMetadata) | ClientMetadataFailure;

export type ClientMetadataDeps = {
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
  now?: () => number;
};

const FETCH_TIMEOUT_MS = 5_000;
const MAX_DOCUMENT_BYTES = 64 * 1024;
const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX_ENTRIES = 500;
const CLIENT_NAME_MAX_LENGTH = 100;

type CacheEntry = { expiresAt: number; value: { ok: true } & ClientMetadata };
const cache = new Map<string, CacheEntry>();

export function clearClientMetadataCache(): void {
  cache.clear();
}

function fail(reason: ClientMetadataFailure["reason"]): ClientMetadataFailure {
  return { ok: false, reason };
}

function isAbsoluteUrl(value: string): boolean {
  return URL.canParse(value);
}

// Hangul fillers are letters that render as nothing.
const INVISIBLE_LETTERS = /[\u115f\u1160\u3164\uffa0]/g;
// Devanagari needs up to three marks in a row (nukta, vowel sign, anusvara); longer stacks only
// grow over the neighbouring lines.
const STACKED_MARKS = /(\p{M}{3})\p{M}+/gu;
const VISIBLE_CHARACTER = /[\p{L}\p{N}\p{P}\p{S}]/u;

// The name ends up in a sentence on the consent page: line breaks and direction controls could
// rewrite what that sentence says.
function displayableName(name: string): string {
  const cleaned = name
    .normalize("NFC")
    .replace(/\s+/g, " ")
    .replace(/\p{C}/gu, "")
    .replace(INVISIBLE_LETTERS, "")
    .replace(STACKED_MARKS, "$1")
    .replace(/ {2,}/g, " ")
    .trim();
  if (!VISIBLE_CHARACTER.test(cleaned)) return "";
  return Array.from(cleaned).slice(0, CLIENT_NAME_MAX_LENGTH).join("");
}

const documentSchema = z.object({
  client_id: z.string(),
  client_name: z.string().transform(displayableName).pipe(z.string().min(1)),
  redirect_uris: z.array(z.string().refine(isAbsoluteUrl)).min(1),
});

function isLocalhostName(hostname: string): boolean {
  return hostname === "localhost" || hostname.endsWith(".localhost");
}

const tenantSuppliedFetch = egress({ kind: "tenant-supplied" });

function parseClientIdUrl(clientIdUrl: string): URL | undefined {
  if (!URL.canParse(clientIdUrl)) return undefined;
  return new URL(clientIdUrl);
}

function isAcceptableClientIdUrl(url: URL): boolean {
  return (
    url.protocol === "https:" &&
    (url.port === "" || url.port === "443") &&
    url.username === "" &&
    url.password === "" &&
    url.hash === "" &&
    url.pathname !== "" &&
    url.pathname !== "/"
  );
}

function isTimeoutError(error: unknown): boolean {
  return error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
}

function storeInCache(url: string, value: { ok: true } & ClientMetadata, now: number): void {
  cache.delete(url);
  cache.set(url, { expiresAt: now + CACHE_TTL_MS, value });
  while (cache.size > CACHE_MAX_ENTRIES) {
    const oldest = cache.keys().next();
    if (oldest.done) break;
    cache.delete(oldest.value);
  }
}

function readCachedMetadata(url: string, now: number): ({ ok: true } & ClientMetadata) | undefined {
  const cached = cache.get(url);
  if (!cached) return undefined;
  if (cached.expiresAt > now) return cached.value;
  cache.delete(url);
  return undefined;
}

function parseMetadataDocument(text: string, clientIdUrl: string): ClientMetadataResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return fail("invalid_document");
  }
  const parsed = documentSchema.safeParse(raw);
  if (!parsed.success) return fail("invalid_document");
  if (parsed.data.client_id !== clientIdUrl) return fail("client_id_mismatch");
  return {
    ok: true,
    clientId: parsed.data.client_id,
    clientName: parsed.data.client_name,
    redirectUris: parsed.data.redirect_uris,
  };
}

function failureOf(error: unknown): ClientMetadataFailure {
  if (isTimeoutError(error)) return fail("timeout");
  if (error instanceof BlockedHostError) return fail("private_address");
  return fail("fetch_failed");
}

// A compressed answer is refused outright: unpacked, it could be far larger than the size limit.
function isCompressed(response: Response): boolean {
  const encoding = response.headers.get("content-encoding");
  return encoding !== null && encoding.trim().toLowerCase() !== "identity";
}

export async function resolveClientMetadata(
  clientIdUrl: string,
  deps: ClientMetadataDeps = {},
): Promise<ClientMetadataResult> {
  const doFetch = deps.fetch ?? tenantSuppliedFetch;
  const now = deps.now ?? Date.now;

  const url = parseClientIdUrl(clientIdUrl);
  if (!url || !isAcceptableClientIdUrl(url)) return fail("not_https");

  const cached = readCachedMetadata(clientIdUrl, now());
  if (cached) return cached;

  if (isLocalhostName(url.hostname)) return fail("private_address");

  const signal = AbortSignal.timeout(FETCH_TIMEOUT_MS);
  try {
    // Without `decompress: false` Bun unpacks the body and drops content-encoding, so a compressed
    // answer could neither be seen nor held to the size limit.
    const request: RequestInit & { readonly decompress: false } = {
      redirect: "manual",
      signal,
      headers: { accept: "application/json", "accept-encoding": "identity" },
      decompress: false,
    };
    const response = await doFetch(clientIdUrl, request);
    if (response.status !== 200) return fail("fetch_failed");

    if (isCompressed(response)) {
      await response.body?.cancel().catch(() => undefined);
      return fail("invalid_document");
    }

    const body = await readResponseCapped(response, MAX_DOCUMENT_BYTES);
    if (body.kind === "too-large") return fail("too_large");
    const text = new TextDecoder().decode(body.bytes);
    const result = parseMetadataDocument(text, clientIdUrl);
    if (result.ok) storeInCache(clientIdUrl, result, now());
    return result;
  } catch (error) {
    return failureOf(error);
  }
}
