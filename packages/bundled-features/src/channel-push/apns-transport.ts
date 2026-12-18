import { type ClientHttp2Session, connect } from "node:http2";
import { createFallbackLogger, errorKindOf } from "@cosmicdrift/kumiko-framework/logging";
import { type CryptoKey, importPKCS8, SignJWT } from "jose";
import * as z from "zod";
import { presentationOf } from "./push-presentation.ts";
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

const APNS_BAD_DEVICE_TOKEN_CODE = "BadDeviceToken";
const APNS_TOPIC_MISMATCH_CODE = "DeviceTokenNotForTopic";
const APNS_INVALID_TOKEN_CODE = "InvalidDeviceToken";
const APNS_REJECTED_CODE = "ApnsRejected";
const APNS_KEY_INVALID_CODE = "ApnsPrivateKeyInvalid";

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

type ProviderToken = { readonly value: string; readonly issuedAtMs: number };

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
  let providerToken: ProviderToken | undefined;
  let pendingToken: Promise<ProviderToken> | undefined;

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

  async function signProviderToken(issuedAtMs: number): Promise<ProviderToken> {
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
      .setIssuedAt(Math.floor(issuedAtMs / 1000))
      .sign(key);
    return { value, issuedAtMs };
  }

  // Parallel sends share one signature: Apple refuses a burst of fresh provider tokens.
  async function currentProviderToken(): Promise<ProviderToken> {
    const now = Date.now();
    if (providerToken !== undefined && now - providerToken.issuedAtMs < PROVIDER_TOKEN_TTL_MS) {
      return providerToken;
    }
    pendingToken ??= signProviderToken(now)
      .then((fresh) => {
        providerToken = fresh;
        return fresh;
      })
      .finally(() => {
        pendingToken = undefined;
      });
    return pendingToken;
  }

  function post(
    path: string,
    payload: string,
    jwt: string,
    priority: string,
    timeToLiveSeconds: number,
    collapseKey: string | undefined,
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
        "apns-expiration": String(Math.floor(Date.now() / 1000) + timeToLiveSeconds),
        ...(collapseKey !== undefined && { "apns-collapse-id": collapseKey }),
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

  async function attempt(
    path: string,
    payload: string,
    priority: string,
    timeToLiveSeconds: number,
    collapseKey: string | undefined,
  ): Promise<{ readonly response: ApnsResponse; readonly used: ProviderToken }> {
    try {
      const used = await currentProviderToken();
      return {
        response: await post(path, payload, used.value, priority, timeToLiveSeconds, collapseKey),
        used,
      };
    } catch (err) {
      if (err instanceof PushPermanentError) throw err;
      log.warn(`push.apns request_failed ${errorKindOf(err)}`);
      throw new Error("ApnsNetworkError");
    }
  }

  function rejectionOf({ status, reason }: ApnsResponse): Error {
    if (status === 410 && (reason === "Unregistered" || reason === "ExpiredToken")) {
      return new PushPermanentError(DEVICE_NOT_REGISTERED_CODE);
    }
    if (reason === APNS_BAD_DEVICE_TOKEN_CODE || reason === APNS_TOPIC_MISMATCH_CODE) {
      return new PushPermanentError(reason);
    }
    if (status === 400 || status === 403 || status === 410 || status === 413) {
      return new PushPermanentError(APNS_REJECTED_CODE);
    }
    return new Error("ApnsUnavailable");
  }

  return {
    async send(message) {
      if (!DEVICE_TOKEN_PATTERN.test(message.token)) {
        throw new PushPermanentError(APNS_INVALID_TOKEN_CODE);
      }
      const shown = presentationOf(message, presentation);
      const payload = apnsBodyOf(message, shown);
      const priority = shown.priority === "normal" ? "5" : "10";
      const timeToLiveSeconds = message.timeToLiveSeconds ?? NOTIFICATION_TTL_SECONDS;
      const path = `/3/device/${message.token}`;
      const { collapseKey } = message;
      let { response, used } = await attempt(
        path,
        payload,
        priority,
        timeToLiveSeconds,
        collapseKey,
      );
      if (response.reason === "ExpiredProviderToken") {
        // Sends rejected together renew once: only the token still stored is dropped.
        if (providerToken === used) providerToken = undefined;
        ({ response, used } = await attempt(
          path,
          payload,
          priority,
          timeToLiveSeconds,
          collapseKey,
        ));
      }
      if (response.status === 200) return;
      const rejection = rejectionOf(response);
      log.warn(`push.apns ${rejection.message} ${response.status}`);
      throw rejection;
    },
  };
}
