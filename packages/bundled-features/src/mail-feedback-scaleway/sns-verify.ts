import { createVerify, X509Certificate } from "node:crypto";
import { ExtraRouteRejection } from "@cosmicdrift/kumiko-framework/api";
import { egress } from "@cosmicdrift/kumiko-framework/http";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import {
  SNS_CERTIFICATE_CACHE_SIZE,
  SNS_CERTIFICATE_HOST,
  SNS_CERTIFICATE_PATH_PATTERN,
  SNS_FETCH_TIMEOUT_MS,
  SNS_MAX_BODY_BYTES,
  SNS_MAX_CERTIFICATE_BYTES,
  SNS_MAX_FUTURE_SKEW_MS,
  SNS_MAX_MESSAGE_AGE_MS,
  SUBSCRIBE_URL_HOST_SUFFIXES,
} from "./constants.ts";
import { SCALEWAY_SNS_TRUST_CHAIN_PEM } from "./scaleway-trust-chain.ts";

const MAX_CHAIN_DEPTH = 4;
const PEM_BLOCK = /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g;

export const snsEnvelopeSchema = z.object({
  Type: z.enum(["Notification", "SubscriptionConfirmation", "UnsubscribeConfirmation"]),
  MessageId: z.string(),
  TopicArn: z.string(),
  Subject: z.string().optional(),
  Message: z.string(),
  Timestamp: z.string(),
  Signature: z.string(),
  SignatureVersion: z.enum(["1", "2"]),
  SigningCertURL: z.string(),
  SubscribeURL: z.string().optional(),
  Token: z.string().optional(),
});

export type SnsEnvelope = z.infer<typeof snsEnvelopeSchema>;

export type SnsVerifierOptions = {
  readonly topicArns: readonly string[];
  /** PEM text with the trusted chain; defaults to the provider's published chain. */
  readonly trustedCaPems?: string;
  readonly fetchCertificate?: (url: string) => Promise<string>;
  readonly now?: () => Temporal.Instant;
};

// Rejections carry a reason only for the server log: the framework answers every thrown error
// with the same 401, and no message field, address or token may end up in it.
class SnsRejection extends Error {}

function reject(reason: string): never {
  throw new SnsRejection(`sns rejected: ${reason}`);
}

export function canonicalString(envelope: SnsEnvelope): string {
  const fields: readonly (readonly [string, string | undefined])[] =
    envelope.Type === "Notification"
      ? [
          ["Message", envelope.Message],
          ["MessageId", envelope.MessageId],
          ["Subject", envelope.Subject],
          ["Timestamp", envelope.Timestamp],
          ["TopicArn", envelope.TopicArn],
          ["Type", envelope.Type],
        ]
      : [
          ["Message", envelope.Message],
          ["MessageId", envelope.MessageId],
          ["SubscribeURL", envelope.SubscribeURL],
          ["Timestamp", envelope.Timestamp],
          ["Token", envelope.Token],
          ["TopicArn", envelope.TopicArn],
          ["Type", envelope.Type],
        ];
  let out = "";
  for (const [name, value] of fields) {
    if (value === undefined) {
      if (name === "Subject") continue;
      reject("missing signed field");
    }
    out += `${name}\n${value}\n`;
  }
  return out;
}

export function assertCertificateUrl(raw: string): void {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    reject("certificate url unparsable");
  }
  // href equality also rules out forms the parser normalises away, such as an explicit default port.
  if (
    url.href !== raw ||
    url.protocol !== "https:" ||
    url.hostname !== SNS_CERTIFICATE_HOST ||
    url.port !== "" ||
    url.username !== "" ||
    url.password !== "" ||
    url.search !== "" ||
    url.hash !== "" ||
    !SNS_CERTIFICATE_PATH_PATTERN.test(url.pathname)
  ) {
    reject("certificate url not allowed");
  }
}

export function isAllowedSubscribeUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  return (
    url.protocol === "https:" &&
    url.username === "" &&
    url.password === "" &&
    SUBSCRIBE_URL_HOST_SUFFIXES.some((suffix) => url.hostname.endsWith(suffix))
  );
}

function assertFreshTimestamp(timestamp: string, nowMs: number): void {
  let sentMs: number;
  try {
    sentMs = Temporal.Instant.from(timestamp).epochMilliseconds;
  } catch {
    reject("timestamp unparsable");
  }
  if (nowMs - sentMs > SNS_MAX_MESSAGE_AGE_MS || sentMs - nowMs > SNS_MAX_FUTURE_SKEW_MS) {
    reject("timestamp outside window");
  }
}

function isValidAt(cert: X509Certificate, nowMs: number): boolean {
  return Date.parse(cert.validFrom) <= nowMs && nowMs <= Date.parse(cert.validTo);
}

function isSignedBy(cert: X509Certificate, issuer: X509Certificate): boolean {
  return issuer.ca && cert.checkIssued(issuer) && cert.verify(issuer.publicKey);
}

function isSelfSigned(cert: X509Certificate): boolean {
  return cert.checkIssued(cert) && cert.verify(cert.publicKey);
}

// Every link up to a self-signed root of the trusted pool must be signed by its parent and valid now.
function isTrustedLeaf(leaf: X509Certificate, pool: readonly X509Certificate[], nowMs: number) {
  let current = leaf;
  for (let depth = 0; depth < MAX_CHAIN_DEPTH; depth++) {
    if (!isValidAt(current, nowMs)) return false;
    const issuer = pool.find((candidate) => isSignedBy(current, candidate));
    if (issuer === undefined) return false;
    if (isSelfSigned(issuer)) return isValidAt(issuer, nowMs);
    current = issuer;
  }
  return false;
}

async function readCapped(response: Response, maxBytes: number): Promise<string> {
  const declared = Number(response.headers.get("content-length") ?? 0);
  if (declared > maxBytes || response.body === null) reject("certificate too large");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      reject("certificate too large");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

const sendExternal = egress({ kind: "external" });

async function downloadCertificatePem(url: string): Promise<string> {
  const response = await sendExternal(url, { signal: AbortSignal.timeout(SNS_FETCH_TIMEOUT_MS) });
  if (response.status !== 200) reject("certificate download failed");
  return readCapped(response, SNS_MAX_CERTIFICATE_BYTES);
}

function parsePemChain(pem: string): X509Certificate[] {
  return (pem.match(PEM_BLOCK) ?? []).map((block) => new X509Certificate(block));
}

// A 401 ends the provider's retries, so an unreachable certificate host must answer 503 or the
// feedback is lost.
async function fetchOrRetryLater(
  fetchCertificate: (url: string) => Promise<string>,
  url: string,
): Promise<string> {
  try {
    return await fetchCertificate(url);
  } catch {
    throw new ExtraRouteRejection(503, {
      error: { code: "mail_feedback_certificate_unavailable", message: "temporarily unavailable" },
    });
  }
}

export type SnsVerifier = (rawBody: string) => Promise<SnsEnvelope>;

export function createSnsVerifier(options: SnsVerifierOptions): SnsVerifier {
  const topicArns = new Set(options.topicArns);
  const pool = parsePemChain(options.trustedCaPems ?? SCALEWAY_SNS_TRUST_CHAIN_PEM);
  if (pool.length === 0) throw new Error("mail-feedback-scaleway: no trusted certificate given");
  const fetchCertificate = options.fetchCertificate ?? downloadCertificatePem;
  const now = options.now ?? (() => Temporal.Now.instant());
  const cache = new Map<string, X509Certificate>();

  async function trustedCertificate(url: string, nowMs: number): Promise<X509Certificate> {
    const cached = cache.get(url);
    if (cached !== undefined && isTrustedLeaf(cached, pool, nowMs)) return cached;
    const leaf = parsePemChain(await fetchOrRetryLater(fetchCertificate, url))[0];
    if (leaf === undefined || !isTrustedLeaf(leaf, pool, nowMs)) reject("certificate not trusted");
    cache.delete(url);
    cache.set(url, leaf);
    if (cache.size > SNS_CERTIFICATE_CACHE_SIZE) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    return leaf;
  }

  return async (rawBody) => {
    if (Buffer.byteLength(rawBody, "utf8") > SNS_MAX_BODY_BYTES) reject("body too large");
    let json: unknown;
    try {
      json = JSON.parse(rawBody);
    } catch {
      return reject("body is not json");
    }
    const parsed = snsEnvelopeSchema.safeParse(json);
    if (!parsed.success) return reject("envelope shape");
    const envelope = parsed.data;
    // Any Scaleway customer can publish validly signed messages to a topic of their own, so the
    // signature alone proves nothing: only topics this app registered may reach a handler.
    if (!topicArns.has(envelope.TopicArn)) return reject("topic not registered");
    const nowMs = now().epochMilliseconds;
    assertFreshTimestamp(envelope.Timestamp, nowMs);
    assertCertificateUrl(envelope.SigningCertURL);
    const certificate = await trustedCertificate(envelope.SigningCertURL, nowMs);
    const verifier = createVerify(envelope.SignatureVersion === "1" ? "RSA-SHA1" : "RSA-SHA256");
    verifier.update(canonicalString(envelope), "utf8");
    if (!verifier.verify(certificate.publicKey, envelope.Signature, "base64")) {
      reject("bad signature");
    }
    return envelope;
  };
}
