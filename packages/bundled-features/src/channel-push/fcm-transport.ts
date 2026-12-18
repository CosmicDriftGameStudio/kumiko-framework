import { egress } from "@cosmicdrift/kumiko-framework/http";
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

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const FCM_SCOPE = "https://www.googleapis.com/auth/firebase.messaging";
const FETCH_TIMEOUT_MS = 10_000;
const ASSERTION_TTL_SECONDS = 3600;
const TOKEN_REUSE_MARGIN_MS = 60_000;
const NOTIFICATION_TTL = "3600s";
const externalFetch = egress({ kind: "external" });

const FCM_INVALID_ARGUMENT_CODE = "FcmInvalidArgument";
const FCM_SENDER_MISMATCH_CODE = "FcmSenderIdMismatch";
const FCM_CREDENTIALS_REJECTED_CODE = "FcmCredentialsRejected";
const FCM_KEY_INVALID_CODE = "FcmPrivateKeyInvalid";
const FCM_REJECTED_CODE = "FcmRejected";

const credentialsSchema = z.object({
  projectId: z.string().min(1),
  clientEmail: z.string().min(1),
  privateKey: z.string().min(1),
});

const accessTokenSchema = z.object({ access_token: z.string().min(1), expires_in: z.number() });

const errorBodySchema = z.object({
  error: z
    .object({
      status: z.string().optional(),
      details: z.array(z.object({ errorCode: z.string().optional() }).loose()).optional(),
    })
    .optional(),
});

export interface FcmPushTransportOptions {
  readonly projectId: string;
  readonly clientEmail: string;
  readonly privateKey: string;
  readonly presentation?: (message: PushMessage) => PushPresentation;
  readonly log?: { warn(message: string): void };
  readonly fetch?: (url: string, init: RequestInit) => Promise<Response>;
  readonly now?: () => number;
}

type AccessToken = { readonly value: string; readonly expiresAtMs: number };

// FCM answers INVALID_ARGUMENT for these data keys, which would fail the push on every Android device.
const RESERVED_DATA_KEYS: ReadonlySet<string> = new Set(["from", "notification", "message_type"]);
const RESERVED_DATA_KEY_PREFIXES = ["google.", "gcm."];

function isReservedDataKey(key: string): boolean {
  return RESERVED_DATA_KEYS.has(key) || RESERVED_DATA_KEY_PREFIXES.some((p) => key.startsWith(p));
}

function stringifiedData(data: PushMessage["data"]): Record<string, string> | undefined {
  if (data === undefined) return undefined;
  return Object.fromEntries(
    Object.entries(data)
      .filter(([key]) => !isReservedDataKey(key))
      .map(([key, value]) => [key, typeof value === "string" ? value : JSON.stringify(value)]),
  );
}

function fcmMessageOf(message: PushMessage, presentation: PushPresentation): string {
  const notification = {
    ...(presentation.channelId !== undefined && { channel_id: presentation.channelId }),
    ...(presentation.sound !== undefined && { sound: presentation.sound }),
    ...(message.collapseKey !== undefined && { tag: message.collapseKey }),
  };
  const data = stringifiedData(message.data);
  return JSON.stringify({
    message: {
      token: message.token,
      notification: {
        title: message.title,
        ...(message.body !== undefined && { body: message.body }),
      },
      ...(data !== undefined && { data }),
      android: {
        priority: presentation.priority === "normal" ? "NORMAL" : "HIGH",
        ttl:
          message.timeToLiveSeconds === undefined
            ? NOTIFICATION_TTL
            : `${message.timeToLiveSeconds}s`,
        ...(Object.keys(notification).length > 0 && { notification }),
      },
    },
  });
}

function errorCodeOf(raw: unknown): string {
  const parsed = errorBodySchema.safeParse(raw);
  if (!parsed.success) return "";
  const detailCode = parsed.data.error?.details?.find((d) => d.errorCode !== undefined)?.errorCode;
  return detailCode ?? parsed.data.error?.status ?? "";
}

async function jsonOf(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}

export function createFcmPushTransport(options: FcmPushTransportOptions): PushTransport {
  const credentials = credentialsSchema.safeParse(options);
  if (!credentials.success) throw new Error("fcm_credentials_invalid");
  const { projectId, clientEmail, privateKey } = credentials.data;
  const doFetch = options.fetch ?? externalFetch;
  const now = options.now ?? Date.now;
  const presentation = options.presentation;
  const log = options.log ?? createFallbackLogger("push");
  const sendUrl = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/messages:send`;

  let signingKey: Promise<CryptoKey> | undefined;
  let accessToken: AccessToken | undefined;
  let pendingToken: Promise<AccessToken> | undefined;

  async function requestAccessToken(): Promise<AccessToken> {
    signingKey ??= importPKCS8(privateKey, "RS256");
    let key: CryptoKey;
    try {
      key = await signingKey;
    } catch {
      signingKey = undefined;
      throw new PushPermanentError(FCM_KEY_INVALID_CODE);
    }
    const issuedAt = Math.floor(now() / 1000);
    const assertion = await new SignJWT({ scope: FCM_SCOPE })
      .setProtectedHeader({ alg: "RS256", typ: "JWT" })
      .setIssuer(clientEmail)
      .setAudience(TOKEN_URL)
      .setIssuedAt(issuedAt)
      .setExpirationTime(issuedAt + ASSERTION_TTL_SECONDS)
      .sign(key);
    const response = await doFetch(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion,
      }).toString(),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!response.ok) {
      log.warn(`push.fcm token_failed ${response.status}`);
      if (response.status === 400 || response.status === 401 || response.status === 403) {
        throw new PushPermanentError(FCM_CREDENTIALS_REJECTED_CODE);
      }
      throw new Error("FcmUnavailable");
    }
    const parsed = accessTokenSchema.safeParse(await jsonOf(response));
    if (!parsed.success) throw new Error("FcmUnavailable");
    return {
      value: parsed.data.access_token,
      expiresAtMs: now() + parsed.data.expires_in * 1000 - TOKEN_REUSE_MARGIN_MS,
    };
  }

  async function currentAccessToken(): Promise<AccessToken> {
    if (accessToken !== undefined && now() < accessToken.expiresAtMs) return accessToken;
    pendingToken ??= requestAccessToken()
      .then((fresh) => {
        accessToken = fresh;
        return fresh;
      })
      .finally(() => {
        pendingToken = undefined;
      });
    return pendingToken;
  }

  async function post(
    payload: string,
  ): Promise<{ readonly response: Response; readonly used: AccessToken }> {
    try {
      const used = await currentAccessToken();
      const response = await doFetch(sendUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${used.value}`,
        },
        body: payload,
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      return { response, used };
    } catch (err) {
      if (err instanceof PushPermanentError) throw err;
      log.warn(`push.fcm request_failed ${errorKindOf(err)}`);
      throw new Error("FcmUnavailable");
    }
  }

  function rejectionOf(response: Response, code: string): Error {
    if (code === "UNREGISTERED") return new PushPermanentError(DEVICE_NOT_REGISTERED_CODE);
    if (code === "SENDER_ID_MISMATCH") return new PushPermanentError(FCM_SENDER_MISMATCH_CODE);
    if (code === "INVALID_ARGUMENT") return new PushPermanentError(FCM_INVALID_ARGUMENT_CODE);
    if (response.status === 429 || response.status >= 500) return new Error("FcmUnavailable");
    return new PushPermanentError(FCM_REJECTED_CODE);
  }

  return {
    async send(message) {
      if (message.data !== undefined && Object.keys(message.data).some(isReservedDataKey)) {
        log.warn("push.fcm data_key_reserved");
      }
      const payload = fcmMessageOf(message, presentationOf(message, presentation));
      let { response, used } = await post(payload);
      if (response.status === 401) {
        // Sends rejected together renew once: only the token still stored is dropped.
        if (accessToken === used) accessToken = undefined;
        await response.body?.cancel();
        ({ response, used } = await post(payload));
      }
      if (response.ok) return;
      const rejection = rejectionOf(response, errorCodeOf(await jsonOf(response)));
      log.warn(`push.fcm ${rejection.message} ${response.status}`);
      throw rejection;
    },
  };
}
