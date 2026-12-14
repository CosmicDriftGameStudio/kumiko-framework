import { type ClientHttp2Session, connect } from "node:http2";
import { createFallbackLogger, errorKindOf } from "@cosmicdrift/kumiko-framework/logging";
import { type CryptoKey, importPKCS8, SignJWT } from "jose";
import * as z from "zod";
import {
  DEVICE_NOT_REGISTERED_CODE,
  type PushMessage,
  PushPermanentError,
  type PushPresentation,
  type PushTransport,
} from "./types.ts";

const APNS_HOSTS = {
  production: "https://api.push.apple.com",
  sandbox: "https://api.sandbox.push.apple.com",
} as const;
const PROVIDER_TOKEN_TTL_MS = 50 * 60_000;
const REQUEST_TIMEOUT_MS = 10_000;
const NOTIFICATION_TTL_SECONDS = 3600;
const MAX_RESPONSE_CHARS = 16_384;
// Tokens come from the client and land in the request path, so only hex of a plausible length passes.
const DEVICE_TOKEN_PATTERN = /^[0-9a-fA-F]{32,200}$/;

export const APNS_BAD_DEVICE_TOKEN_CODE = "BadDeviceToken";
export const APNS_TOPIC_MISMATCH_CODE = "DeviceTokenNotForTopic";
export const APNS_INVALID_TOKEN_CODE = "InvalidDeviceToken";
export const APNS_REJECTED_CODE = "ApnsRejected";
export const APNS_KEY_INVALID_CODE = "ApnsPrivateKeyInvalid";

const credentialsSchema = z.object({
  teamId: z.string().min(1),
  keyId: z.string().min(1),
  privateKey: z.string().min(1),
  topic: z.string().min(1),
});

const reasonSchema = z.object({ reason: z.string().optional() });

export interface ApnsPushTransportOptions {
  readonly teamId: string;
  readonly keyId: string;
  readonly privateKey: string;
  readonly topic: string;
  readonly environment?: "production" | "sandbox";
  readonly presentation?: (message: PushMessage) => PushPresentation;
  readonly log?: { warn(message: string): void };
  // Replaces the Apple host; for tests against a local server.
  readonly authority?: string;
  readonly requestTimeoutMs?: number;
}

type ApnsResponse = { readonly status: number; readonly reason: string };

function apnsBodyOf(message: PushMessage, presentation: PushPresentation): string {
  return JSON.stringify({
    aps: {
      alert: {
        title: message.title,
        ...(message.body !== undefined && { body: message.body }),
      },
      ...(presentation.sound !== undefined && { sound: presentation.sound }),
      ...(presentation.interruptionLevel !== undefined && {
        "interruption-level": presentation.interruptionLevel,
      }),
    },
    // expo-notifications reads the top-level `body` key as content.data
    ...(message.data !== undefined && { body: message.data }),
  });
}

function reasonOf(raw: string): string {
  try {
    return reasonSchema.parse(JSON.parse(raw)).reason ?? "";
  } catch {
    return "";
  }
}

export function createApnsPushTransport(options: ApnsPushTransportOptions): PushTransport {
  const credentials = credentialsSchema.safeParse(options);
  if (!credentials.success) throw new Error("apns_credentials_invalid");
  const { teamId, keyId, privateKey, topic } = credentials.data;
  const authority = options.authority ?? APNS_HOSTS[options.environment ?? "production"];
  const requestTimeoutMs = options.requestTimeoutMs ?? REQUEST_TIMEOUT_MS;
  const presentation = options.presentation;
  const log = options.log ?? createFallbackLogger("push");

  let session: ClientHttp2Session | undefined;
  let signingKey: Promise<CryptoKey> | undefined;
  let providerToken: { readonly value: string; readonly issuedAtMs: number } | undefined;

  function openSession(): ClientHttp2Session {
    if (session !== undefined && !session.closed && !session.destroyed) return session;
    const fresh = connect(authority);
    const forget = () => {
      if (session === fresh) session = undefined;
    };
    fresh.unref();
    fresh.on("error", forget);
    fresh.on("close", forget);
    fresh.on("goaway", () => {
      forget();
      fresh.close();
    });
    session = fresh;
    return fresh;
  }

  async function currentProviderToken(): Promise<string> {
    const now = Date.now();
    if (providerToken !== undefined && now - providerToken.issuedAtMs < PROVIDER_TOKEN_TTL_MS) {
      return providerToken.value;
    }
    signingKey ??= importPKCS8(privateKey, "ES256");
    let key: CryptoKey;
    try {
      key = await signingKey;
    } catch {
      signingKey = undefined;
      throw new PushPermanentError(APNS_KEY_INVALID_CODE);
    }
    const value = await new SignJWT({})
      .setProtectedHeader({ alg: "ES256", kid: keyId })
      .setIssuer(teamId)
      .setIssuedAt(Math.floor(now / 1000))
      .sign(key);
    providerToken = { value, issuedAtMs: now };
    return value;
  }

  function post(
    path: string,
    payload: string,
    jwt: string,
    priority: string,
  ): Promise<ApnsResponse> {
    return new Promise((resolve, reject) => {
      const usedSession = openSession();
      const request = usedSession.request({
        ":method": "POST",
        ":path": path,
        authorization: `bearer ${jwt}`,
        "apns-topic": topic,
        "apns-push-type": "alert",
        "apns-priority": priority,
        "apns-expiration": String(Math.floor(Date.now() / 1000) + NOTIFICATION_TTL_SECONDS),
        "content-type": "application/json",
      });
      let status = 0;
      let raw = "";
      const timer = setTimeout(() => {
        reject(new Error("ApnsTimeout"));
        // A silent connection is usually dead: keeping it would send every retry into the same hole.
        if (session === usedSession) session = undefined;
        usedSession.destroy();
      }, requestTimeoutMs);
      timer.unref();
      request.setEncoding("utf8");
      request.on("response", (headers) => {
        status = Number(headers[":status"]);
      });
      request.on("data", (chunk: string) => {
        if (raw.length < MAX_RESPONSE_CHARS) raw += chunk;
      });
      request.on("end", () => {
        clearTimeout(timer);
        resolve({ status, reason: reasonOf(raw) });
      });
      request.on("error", () => {
        clearTimeout(timer);
        reject(new Error("ApnsNetworkError"));
      });
      request.on("close", () => {
        clearTimeout(timer);
        reject(new Error("ApnsNetworkError"));
      });
      request.end(payload);
    });
  }

  async function attempt(path: string, payload: string, priority: string): Promise<ApnsResponse> {
    try {
      return await post(path, payload, await currentProviderToken(), priority);
    } catch (err) {
      if (err instanceof PushPermanentError) throw err;
      log.warn(`push.apns request_failed ${errorKindOf(err)}`);
      throw new Error("ApnsNetworkError");
    }
  }

  return {
    async send(message) {
      if (!DEVICE_TOKEN_PATTERN.test(message.token)) {
        throw new PushPermanentError(APNS_INVALID_TOKEN_CODE);
      }
      const shown = presentation?.(message) ?? {};
      const payload = apnsBodyOf(message, shown);
      const priority = shown.priority === "normal" ? "5" : "10";
      const path = `/3/device/${message.token}`;
      let response = await attempt(path, payload, priority);
      if (response.reason === "ExpiredProviderToken") {
        providerToken = undefined;
        response = await attempt(path, payload, priority);
      }
      if (response.status === 200) return;
      const { status, reason } = response;
      log.warn(`push.apns rejected ${status}`);
      if (status === 410 && (reason === "Unregistered" || reason === "ExpiredToken")) {
        throw new PushPermanentError(DEVICE_NOT_REGISTERED_CODE);
      }
      if (reason === APNS_BAD_DEVICE_TOKEN_CODE) {
        throw new PushPermanentError(APNS_BAD_DEVICE_TOKEN_CODE);
      }
      if (reason === APNS_TOPIC_MISMATCH_CODE)
        throw new PushPermanentError(APNS_TOPIC_MISMATCH_CODE);
      if (status === 400 || status === 403 || status === 410 || status === 413) {
        throw new PushPermanentError(APNS_REJECTED_CODE);
      }
      throw new Error("ApnsUnavailable");
    },
  };
}
