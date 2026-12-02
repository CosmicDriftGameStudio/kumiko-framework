import { createEventStoreExecutor } from "@cosmicdrift/kumiko-framework/db";
import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { type RegistrationResponseJSON, verifyRegistrationResponse } from "@simplewebauthn/server";
import * as z from "zod";
import { credentialsChangedSince } from "../../shared/index.ts";
import { consumeRegistrationChallenge } from "../challenge-store.ts";
import type { AuthPasskeyFeatureOptions } from "../config.ts";
import { PASSKEY_GLOBAL_ROWS_REASON } from "../credential-revoke-reason.ts";
import {
  invalidPasskeyChallenge,
  passkeyAlreadyRegistered,
  passkeyReauthRequired,
  passkeyRegistrationFailed,
} from "../errors.ts";
import { checkReauth, loadReauthRow, notifyPasskeyAdded } from "../reauth.ts";
import { encodeTransports, userPasskeyEntity, userPasskeyTable } from "../schema/user-passkey.ts";
import { passkeyRedisMissing } from "./redis-required.ts";

const executor = createEventStoreExecutor(userPasskeyTable, userPasskeyEntity, {
  entityName: "user-passkey",
});

const registrationResponseSchema = z.object({
  id: z.string().min(1),
  rawId: z.string().min(1),
  type: z.literal("public-key"),
  response: z.object({
    clientDataJSON: z.string().min(1),
    attestationObject: z.string().min(1),
    transports: z.array(z.string()).optional(),
  }),
});

type ParsedRegistrationResponse = z.infer<typeof registrationResponseSchema>;

// Rebuilt field by field so the library never sees client-supplied extras.
function toRegistrationResponseJson(parsed: ParsedRegistrationResponse): RegistrationResponseJSON {
  const { response } = parsed;
  return {
    id: parsed.id,
    rawId: parsed.rawId,
    type: parsed.type,
    clientExtensionResults: {},
    response: {
      clientDataJSON: response.clientDataJSON,
      attestationObject: response.attestationObject,
      ...(response.transports !== undefined && { transports: response.transports }),
    },
  };
}

export function createRegisterVerifyHandler(config: AuthPasskeyFeatureOptions) {
  return defineWriteHandler({
    name: "register-verify",
    systemScope: true,
    schema: z.object({
      response: registrationResponseSchema,
      name: z.string().trim().min(1).max(100),
      currentPassword: z.string().min(1).optional(),
      mfaCode: z.string().optional(),
      emailRequestId: z.string().optional(),
      emailCode: z.string().optional(),
    }),
    rateLimit: { per: "user+handler", limit: 5, windowSeconds: 300 },
    escapeHatch: {
      grants: ["systemIdentity", "unsafeRaw"],
      reason:
        "Reads the caller's own passwordHash and address (privileged-only fields) via " +
        "ctx.dispatch.queryAs(SYSTEM, user:findForAuth) to re-verify the password, check the mailed " +
        "confirmation code and mail the owner, and reads the MFA enrollment of the caller via the " +
        "mfaVerifier callback.",
    },
    access: {
      openToAll: {
        reason:
          "each signed-in user completes registering a passkey for their own account only, " +
          "after re-verifying their own password, MFA code or mailed code; the challenge is " +
          "bound to the caller's id",
        personalData: "tenant-members",
      },
    },
    description:
      "Completes passkey registration for the signed-in user after re-verifying their password (and MFA code when enrolled), or for an account with neither the code mailed to its address: checks the authenticator's response against the stored challenge, saves the passkey and mails the account address that a passkey was added. Other sessions stay signed in.",
    agent: { expose: false },
    handler: async (event, ctx) => {
      if (!ctx.services.redis) return passkeyRedisMissing("register-verify");

      const me = await loadReauthRow(ctx, event.user);
      if (!me) return passkeyReauthRequired();
      const reauthFailure = await checkReauth(config, ctx, event.user, me, event.payload);
      if (reauthFailure) return reauthFailure;

      const challenge = await consumeRegistrationChallenge(ctx.services.redis, event.user.id);
      if (challenge === null) return invalidPasskeyChallenge();
      if (await credentialsChangedSince(ctx.services.redis, event.user.id, challenge.issuedAtMs)) {
        return invalidPasskeyChallenge();
      }

      let verification: Awaited<ReturnType<typeof verifyRegistrationResponse>>;
      try {
        verification = await verifyRegistrationResponse({
          response: toRegistrationResponseJson(event.payload.response),
          expectedChallenge: challenge.challenge,
          expectedOrigin: [...config.origins],
          expectedRPID: config.rpId,
          requireUserVerification: true,
        });
      } catch {
        return passkeyRegistrationFailed();
      }
      if (!verification.verified) return passkeyRegistrationFailed();
      const { credential, credentialBackedUp } = verification.registrationInfo;

      const duplicate = await ctx.systemDb
        .acknowledgeCrossTenant(PASSKEY_GLOBAL_ROWS_REASON)
        .global(userPasskeyTable)
        .fetchOne<{ id: string }>({ credentialId: credential.id });
      if (duplicate) return passkeyAlreadyRegistered();

      const result = await executor.create(
        {
          userId: event.user.id,
          credentialId: credential.id,
          publicKey: Buffer.from(credential.publicKey).toString("base64url"),
          signCount: credential.counter,
          transports: encodeTransports(credential.transports ?? []),
          name: event.payload.name,
          backedUp: credentialBackedUp,
          lastUsedAt: null,
        },
        event.user,
        ctx.systemDb.acknowledgeCrossTenant(PASSKEY_GLOBAL_ROWS_REASON),
      );
      if (!result.isSuccess) return result;

      await notifyPasskeyAdded(ctx, me, event.payload.name);

      return { isSuccess: true, data: { registered: true } };
    },
  });
}
