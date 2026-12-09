import {
  createSystemUser,
  defineWriteHandler,
  type WriteResult,
} from "@cosmicdrift/kumiko-framework/engine";
import { InternalError, writeFailure } from "@cosmicdrift/kumiko-framework/errors";
import * as z from "zod";
import { invalidLoginCode } from "../errors.ts";
import { verifyLoginCode } from "../login-code-store.ts";

import {
  claimAccountForProvenMailbox,
  completeLoginAfterCredentials,
  gateEnforceAccountStatus,
  type LoginHandlerOptions,
  type LoginResult,
} from "./login.write.ts";
import { findAuthUser } from "./token-request-handler.ts";

const SYSTEM_USER_ID = "00000000-0000-4000-8000-000000000000";

export type LoginWithCodeOptions = Pick<LoginHandlerOptions, "mfaStatusChecker">;

export function createLoginWithCodeHandler(opts: LoginWithCodeOptions = {}) {
  return defineWriteHandler({
    name: "login-with-code",
    schema: z.object({
      requestId: z.string().min(1),
      code: z.string().min(1),
    }),
    access: { roles: ["anonymous"] },
    // The code attempt limit lives in the store (5 per requestId); the IP bucket bounds requestId spraying.
    rateLimit: { per: "ip+handler", limit: 20, windowSeconds: 60 },
    escapeHatch: {
      grants: ["systemIdentity", "unsafeRaw"],
      reason:
        "Unauthenticated login has no caller identity yet — it looks up the user row by " +
        "id via ctx.dispatch.queryAs(SYSTEM, ...) and resolves tenant membership via " +
        "ctx.auth.resolveActiveMembership before a session exists. It also reads the MFA " +
        "enrollment of the tenant via the mfaStatusChecker callback. When the code proves " +
        "the mailbox of an unconfirmed account it confirms the address through " +
        "ctx.dispatch.writeAs(SYSTEM, user:update) and revokes the credentials of every " +
        "tenant on the unsafeRaw runner.",
    },
    // Anonymous credential intake (one-time code) — must never enter an LLM transcript.
    agent: { expose: false, risk: "high" },
    description:
      "Signs a user in with the 6-digit code mailed by request-login-code, running the account-status, tenant-membership and MFA gates, and answering with a session or with an MFA challenge or setup requirement; every code failure is one generic error.",
    handler: async (event, ctx): Promise<WriteResult<LoginResult>> => {
      let loginStartedAtMs = Date.now();
      if (!ctx.services.redis) {
        return writeFailure(
          new InternalError({
            message: "login-with-code requires ctx.services.redis to verify the code",
          }),
        );
      }
      const verified = await verifyLoginCode(
        ctx.services.redis,
        event.payload.requestId,
        event.payload.code,
      );
      if (!verified.ok || !z.uuid().safeParse(verified.subject).success) return invalidLoginCode();

      const found = await findAuthUser(ctx, createSystemUser(SYSTEM_USER_ID), {
        id: verified.subject,
      });
      if (!found || found.isDeleted) return invalidLoginCode();

      const statusGate = gateEnforceAccountStatus(found);
      if (!statusGate.ok) return statusGate.result;

      // No lockout and no email-verified gate: the code proves the mailbox, which is what
      // verification stands for, and it is no password guess to count. An unconfirmed account is
      // claimed instead: password, factors and sessions of whoever registered it are dropped.
      const claimFailure = await claimAccountForProvenMailbox(ctx, found);
      if (claimFailure !== undefined) return claimFailure;
      // A claim revokes credentials itself; only a revoke from someone else must refuse this login.
      if (found.emailVerified !== true) loginStartedAtMs = Date.now();

      return completeLoginAfterCredentials(ctx, opts, found, loginStartedAtMs);
    },
  });
}
