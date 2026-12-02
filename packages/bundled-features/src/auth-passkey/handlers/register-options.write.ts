import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { generateRegistrationOptions } from "@simplewebauthn/server";
import * as z from "zod";
import { UserQueries } from "../../user/index.ts";
import { storeRegistrationChallenge } from "../challenge-store.ts";
import type { AuthPasskeyFeatureOptions } from "../config.ts";
import { PASSKEY_GLOBAL_ROWS_REASON } from "../credential-revoke-reason.ts";
import { listOwnPasskeyRows } from "../db/queries.ts";
import { decodeTransports } from "../schema/user-passkey.ts";
import { passkeyRedisMissing } from "./redis-required.ts";

const FALLBACK_ACCOUNT_LABEL = "account";

// The passkey picker shows this label, so an internal user id must never leak into it.
function readableAccountLabel(me: unknown): string {
  if (typeof me !== "object" || me === null) return FALLBACK_ACCOUNT_LABEL;
  for (const field of ["email", "displayName"]) {
    const value: unknown = Reflect.get(me, field);
    if (typeof value === "string" && value.length > 0) return value;
  }
  return FALLBACK_ACCOUNT_LABEL;
}

export function createRegisterOptionsHandler(config: AuthPasskeyFeatureOptions) {
  return defineWriteHandler({
    name: "register-options",
    systemScope: true,
    schema: z.object({}),
    rateLimit: { per: "user+handler", limit: 20, windowSeconds: 300 },
    access: {
      openToAll: {
        reason:
          "each signed-in user starts registering a passkey for their own account only; " +
          "the challenge is bound to the caller's id",
      },
    },
    description:
      "Starts passkey registration for the signed-in user: returns WebAuthn creation options (discoverable credential, user verification required, existing passkeys excluded) and keeps the challenge for five minutes.",
    // The result feeds the browser's WebAuthn API, not an agent.
    agent: { expose: false },
    handler: async (event, ctx) => {
      if (!ctx.services.redis) return passkeyRedisMissing("register-options");

      const existing = await listOwnPasskeyRows(
        ctx.systemDb.acknowledgeCrossTenant(PASSKEY_GLOBAL_ROWS_REASON),
        event.user.id,
      );
      const accountLabel = readableAccountLabel(
        await ctx.dispatch.queryAs(event.user, UserQueries.me, {}),
      );
      const options = await generateRegistrationOptions({
        rpName: config.rpName,
        rpID: config.rpId,
        userName: accountLabel,
        userID: new TextEncoder().encode(event.user.id),
        attestationType: "none",
        authenticatorSelection: { residentKey: "required", userVerification: "required" },
        excludeCredentials: existing.map((row) => ({
          id: row.credentialId,
          transports: decodeTransports(row.transports),
        })),
      });
      await storeRegistrationChallenge(ctx.services.redis, event.user.id, options.challenge);
      return { isSuccess: true, data: { options } };
    },
  });
}
