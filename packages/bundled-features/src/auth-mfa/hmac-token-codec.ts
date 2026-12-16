import type { TenantId } from "@cosmicdrift/kumiko-framework/engine";
import type { SignInMethod } from "@cosmicdrift/kumiko-types/handlers";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import { hmacSignatureMatches, signHmacSha256Base64Url } from "../shared/index.ts";

export type HmacTokenVerifyResult<TPayload> =
  | {
      readonly ok: true;
      readonly payload: TPayload;
      readonly expiresAtMs: number;
      // 0 for a token minted before issuedAtMs existed, so any credentials change refuses it.
      readonly issuedAtMs: number;
    }
  | { readonly ok: false; readonly reason: "malformed" | "bad_signature" | "expired" };

// claimId: set on the tokens the request of an account claim issues, see shared/credentials-epoch.ts.
export type UserTenantPayload = {
  readonly userId: string;
  readonly tenantId: TenantId;
  readonly claimId?: string;
  // How the person signed in right before this step. Absent when no sign-in came before it, as for
  // a tenant switch: finishing the second factor then does not count as a fresh sign-in.
  readonly signInMethod?: SignInMethod;
};

export function isUserTenantPayload(value: unknown): value is UserTenantPayload {
  if (!isPlainObject(value)) return false;
  return typeof value["userId"] === "string" && typeof value["tenantId"] === "string";
}

// `domain` is part of the signed input: it is the only thing that stops a token
// minted for one MFA step from verifying as another (e.g. a preauth-setup token
// replayed as a challenge token), since both share the same secret and payload shape.
export function createHmacTokenCodec<TPayload extends { readonly userId: string }>(
  domain: string,
  isPayload: (value: unknown) => value is TPayload,
) {
  type EncodedBody = TPayload & { readonly expiresAtMs: number; readonly issuedAtMs: number };

  function splitEncodedBody(value: unknown): {
    readonly payload: TPayload;
    readonly expiresAtMs: number;
    readonly issuedAtMs: number;
  } | null {
    if (!isPlainObject(value)) return null;
    const expiresAtMs = value["expiresAtMs"];
    if (typeof expiresAtMs !== "number") return null;
    const rawIssuedAtMs = value["issuedAtMs"];
    if (rawIssuedAtMs !== undefined && typeof rawIssuedAtMs !== "number") return null;
    const { expiresAtMs: _dropExpires, issuedAtMs: _dropIssued, ...rest } = value;
    return isPayload(rest) ? { payload: rest, expiresAtMs, issuedAtMs: rawIssuedAtMs ?? 0 } : null;
  }

  return {
    sign(
      payload: TPayload,
      ttlMinutes: number,
      secret: string,
      now: Temporal.Instant = Temporal.Now.instant(),
    ): { token: string; expiresAt: Temporal.Instant } {
      const expiresAt = now.add({ minutes: ttlMinutes });
      const body: EncodedBody = {
        ...payload,
        expiresAtMs: expiresAt.epochMilliseconds,
        issuedAtMs: now.epochMilliseconds,
      };
      const bodyB64 = Buffer.from(JSON.stringify(body)).toString("base64url");
      const signature = signHmacSha256Base64Url(`${domain}:${bodyB64}`, secret);
      return { token: `${bodyB64}.${signature}`, expiresAt };
    },

    verify(
      token: string,
      secret: string,
      now: Temporal.Instant = Temporal.Now.instant(),
    ): HmacTokenVerifyResult<TPayload> {
      const parts = token.split(".");
      if (parts.length !== 2) return { ok: false, reason: "malformed" };
      const [bodyB64, providedSig] = parts;
      if (!bodyB64 || !providedSig) return { ok: false, reason: "malformed" };

      const expected = signHmacSha256Base64Url(`${domain}:${bodyB64}`, secret);
      if (!hmacSignatureMatches(expected, providedSig))
        return { ok: false, reason: "bad_signature" };

      let parsed: unknown;
      try {
        parsed = JSON.parse(Buffer.from(bodyB64, "base64url").toString("utf8"));
      } catch {
        return { ok: false, reason: "malformed" };
      }
      const body = splitEncodedBody(parsed);
      if (!body) return { ok: false, reason: "malformed" };

      if (
        Temporal.Instant.compare(now, Temporal.Instant.fromEpochMilliseconds(body.expiresAtMs)) > 0
      ) {
        return { ok: false, reason: "expired" };
      }

      return {
        ok: true,
        payload: body.payload,
        expiresAtMs: body.expiresAtMs,
        issuedAtMs: body.issuedAtMs,
      };
    },
  };
}
