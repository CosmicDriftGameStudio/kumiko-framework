import { createEventStoreExecutor } from "@cosmicdrift/kumiko-framework/db";
import {
  buildSessionRoles,
  createSystemUser,
  defineWriteHandler,
  type SessionUser,
  SYSTEM_TENANT_ID,
  TENANT_MEMBERSHIPS_QUERY,
} from "@cosmicdrift/kumiko-framework/engine";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import {
  type AuthenticationResponseJSON,
  verifyAuthenticationResponse,
} from "@simplewebauthn/server";
import * as z from "zod";
import {
  chooseActiveMembership,
  credentialsChangedSince,
  mintAuthSession,
} from "../../shared/index.ts";
import { isPrincipalBlockedForNewAuth, UserQueries } from "../../user/index.ts";
import { consumeLoginChallenge } from "../challenge-store.ts";
import type { AuthPasskeyFeatureOptions } from "../config.ts";
import { PASSKEY_GLOBAL_ROWS_REASON } from "../credential-revoke-reason.ts";
import { findPasskeyRowByCredentialId } from "../db/queries.ts";
import { invalidPasskeyChallenge, passkeyLoginFailed } from "../errors.ts";
import { decodeTransports, userPasskeyEntity, userPasskeyTable } from "../schema/user-passkey.ts";
import { passkeyRedisMissing } from "./redis-required.ts";

const executor = createEventStoreExecutor(userPasskeyTable, userPasskeyEntity, {
  entityName: "user-passkey",
});

const authenticationResponseSchema = z.object({
  id: z.string().min(1),
  rawId: z.string().min(1),
  type: z.literal("public-key"),
  response: z.object({
    clientDataJSON: z.string().min(1),
    authenticatorData: z.string().min(1),
    signature: z.string().min(1),
    userHandle: z.string().optional(),
  }),
});

const SYSTEM_USER_ID = "00000000-0000-4000-8000-000000000000";

const membershipListSchema = z.array(
  z.object({ tenantId: z.string(), roles: z.array(z.string()) }),
);

const authUserRowSchema = z.object({
  lastActiveTenantId: z.string().nullish(),
  status: z.string(),
  isDeleted: z.boolean(),
  roles: z.array(z.string()),
  timezone: z.string().nullish(),
  locale: z.string().nullish(),
});

type ParsedAuthenticationResponse = z.infer<typeof authenticationResponseSchema>;

function toAuthenticationResponseJson(
  parsed: ParsedAuthenticationResponse,
): AuthenticationResponseJSON {
  const { response } = parsed;
  return {
    id: parsed.id,
    rawId: parsed.rawId,
    type: parsed.type,
    clientExtensionResults: {},
    response: {
      clientDataJSON: response.clientDataJSON,
      authenticatorData: response.authenticatorData,
      signature: response.signature,
      ...(response.userHandle !== undefined && { userHandle: response.userHandle }),
    },
  };
}

// A counter that stays 0 on both sides means the authenticator has none (synced passkeys);
// otherwise it must strictly grow, or the credential was cloned.
function isSignCountRegression(stored: number, received: number): boolean {
  return (stored > 0 || received > 0) && received <= stored;
}

export function createLoginVerifyHandler(config: AuthPasskeyFeatureOptions) {
  return defineWriteHandler({
    name: "login-verify",
    systemScope: true,
    schema: z.object({
      challengeId: z.string().min(1).max(100),
      response: authenticationResponseSchema,
    }),
    access: { roles: ["anonymous"], personalData: "public-intake" },
    rateLimit: { per: "ip+handler", limit: 20, windowSeconds: 60 },
    escapeHatch: {
      grants: ["systemIdentity"],
      reason:
        "Pre-auth passkey step has no session yet: it re-derives the user via " +
        "ctx.dispatch.queryAs(SYSTEM, user:findForAuth) and the memberships via " +
        "ctx.auth.resolveActiveMembership before a session exists.",
    },
    description:
      "Finishes a passkey sign-in by verifying the signed assertion against the stored challenge and the registered public key, then derives the session. User verification is enforced, so the passkey counts as two factors and no further MFA step follows.",
    agent: { expose: false },
    handler: async (event, ctx) => {
      if (!ctx.services.redis) return passkeyRedisMissing("login-verify");

      const challenge = await consumeLoginChallenge(ctx.services.redis, event.payload.challengeId);
      if (challenge === null) return invalidPasskeyChallenge();

      const row = await findPasskeyRowByCredentialId(
        ctx.systemDb.acknowledgeCrossTenant(PASSKEY_GLOBAL_ROWS_REASON),
        event.payload.response.id,
      );
      if (!row) return passkeyLoginFailed();

      let verification: Awaited<ReturnType<typeof verifyAuthenticationResponse>>;
      try {
        verification = await verifyAuthenticationResponse({
          response: toAuthenticationResponseJson(event.payload.response),
          expectedChallenge: challenge.challenge,
          expectedOrigin: [...config.origins],
          expectedRPID: config.rpId,
          credential: {
            id: row.credentialId,
            publicKey: Buffer.from(row.publicKey, "base64url"),
            counter: row.signCount,
            transports: decodeTransports(row.transports),
          },
          requireUserVerification: true,
        });
      } catch {
        return passkeyLoginFailed();
      }
      if (!verification.verified) return passkeyLoginFailed();
      const { newCounter, credentialBackedUp } = verification.authenticationInfo;
      if (isSignCountRegression(row.signCount, newCounter)) return passkeyLoginFailed();

      const userId = row.userId;
      if (await credentialsChangedSince(ctx.services.redis, userId, challenge.issuedAtMs)) {
        return passkeyLoginFailed();
      }
      const parsedUser = authUserRowSchema.safeParse(
        await ctx.dispatch.queryAs(createSystemUser(SYSTEM_USER_ID), UserQueries.findForAuth, {
          id: userId,
        }),
      );
      if (!parsedUser.success) return passkeyLoginFailed();
      const userRow = parsedUser.data;
      if (userRow.isDeleted || isPrincipalBlockedForNewAuth(userRow.status)) {
        return passkeyLoginFailed();
      }

      const parsedMemberships = membershipListSchema.safeParse(
        await ctx.dispatch.queryAs(createSystemUser(SYSTEM_USER_ID), TENANT_MEMBERSHIPS_QUERY, {
          userId,
        }),
      );
      if (!parsedMemberships.success) return passkeyLoginFailed();
      const choice = await chooseActiveMembership(
        ctx,
        userId,
        userRow.lastActiveTenantId,
        parsedMemberships.data,
      );
      if (choice.kind !== "chosen") return passkeyLoginFailed();
      const chosen = choice.membership;
      const tenantId = chosen.tenantId;

      const scopedUser: SessionUser = { id: userId, tenantId: SYSTEM_TENANT_ID, roles: ["User"] };
      const update = await executor.update(
        {
          id: row.id,
          version: row.version,
          changes: {
            signCount: newCounter,
            backedUp: credentialBackedUp,
            lastUsedAt: Temporal.Now.instant(),
          },
        },
        scopedUser,
        ctx.systemDb.acknowledgeCrossTenant(PASSKEY_GLOBAL_ROWS_REASON),
      );
      if (!update.isSuccess) return update;

      // No MFA step on purpose: the assertion required user verification (biometric or PIN)
      // on a device-bound key, which already is possession plus knowledge/inherence.
      const session = await mintAuthSession(ctx, {
        userId,
        tenantId,
        roles: buildSessionRoles(userRow.roles, chosen.roles),
        timezone: userRow.timezone,
        locale: userRow.locale,
      });
      return { isSuccess: true, data: { kind: "auth-session" as const, session } };
    },
  });
}
