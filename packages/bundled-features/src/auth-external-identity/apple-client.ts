import { egress } from "@cosmicdrift/kumiko-framework/http";
import { createFallbackLogger } from "@cosmicdrift/kumiko-framework/logging";
import { decodeJwt, importPKCS8, SignJWT } from "jose";
import * as z from "zod";
import { AUTH_EXTERNAL_IDENTITY_FEATURE } from "./constants.ts";

const APPLE_ORIGIN = "https://appleid.apple.com";
const TIMEOUT_MS = 10_000;

/** The "Sign in with Apple" key (.p8) of the developer account, not the App Store key. */
export type AppleSigningKey = {
  readonly teamId: string;
  readonly keyId: string;
  readonly privateKey: string;
};

export type AppleSend = (url: string, init: RequestInit) => Promise<Response>;

/** What revokes a sign-in later; Apple only accepts it with the client id that obtained it. */
export type AppleGrant = { readonly refreshToken: string; readonly clientId: string };

export type AppleClient = {
  /**
   * Undefined when Apple gave no token (for `subject`, if given); the reason goes to the log only.
   * Without `subject` the caller must check the returned one against its own records.
   */
  exchange(
    code: string,
    clientId: string,
    subject?: string,
  ): Promise<(AppleGrant & { readonly subject: string }) | undefined>;
  revoke(grant: AppleGrant): Promise<boolean>;
};

const tokenAnswerSchema = z.object({
  refresh_token: z.string().min(1),
  id_token: z.string().min(1),
});

function subjectOf(idToken: string): string | undefined {
  try {
    return decodeJwt(idToken).sub;
  } catch {
    return undefined;
  }
}

/** For the caller of `exchange` once it has no more client ids to try. */
export function logAppleSignInIrrevocable(): void {
  createFallbackLogger(AUTH_EXTERNAL_IDENTITY_FEATURE).error?.(
    "Sign in with Apple cannot be revoked for a sign-in: no token from Apple",
  );
}

export function createAppleClient(
  key: AppleSigningKey,
  send: AppleSend = egress({ kind: "external" }),
): AppleClient {
  const log = createFallbackLogger(AUTH_EXTERNAL_IDENTITY_FEATURE);

  // Neither codes, tokens, the client secret nor Apple's answer may reach a log line.
  async function post(
    path: string,
    clientId: string,
    fields: Readonly<Record<string, string>>,
  ): Promise<Response | undefined> {
    try {
      const clientSecret = await new SignJWT()
        .setProtectedHeader({ alg: "ES256", kid: key.keyId })
        .setIssuer(key.teamId)
        .setSubject(clientId)
        .setAudience(APPLE_ORIGIN)
        .setIssuedAt()
        .setExpirationTime("5m")
        .sign(await importPKCS8(key.privateKey, "ES256"));
      const response = await send(`${APPLE_ORIGIN}${path}`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: clientId,
          client_secret: clientSecret,
          ...fields,
        }).toString(),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (response.ok) return response;
      log.warn?.("Apple refused the request", { path, status: response.status });
    } catch (error) {
      log.warn?.("Apple request failed", {
        path,
        failure: error instanceof Error ? error.name : "unknown",
      });
    }
    return undefined;
  }

  return {
    async exchange(code, clientId, subject) {
      const response = await post("/auth/token", clientId, {
        code,
        grant_type: "authorization_code",
      });
      const answer = tokenAnswerSchema.safeParse(await response?.json().catch(() => undefined));
      // The id token comes straight from Apple over TLS, so its signature adds nothing.
      const granted = answer.success ? subjectOf(answer.data.id_token) : undefined;
      if (
        answer.success &&
        granted !== undefined &&
        (subject === undefined || granted === subject)
      ) {
        return { refreshToken: answer.data.refresh_token, clientId, subject: granted };
      }
      return undefined;
    },
    async revoke({ refreshToken, clientId }) {
      const response = await post("/auth/revoke", clientId, {
        token: refreshToken,
        token_type_hint: "refresh_token",
      });
      return response !== undefined;
    },
  };
}
