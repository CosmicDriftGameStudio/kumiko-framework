import { insertOne, selectMany } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser, defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { UnprocessableError, writeFailure } from "@cosmicdrift/kumiko-framework/errors";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import {
  encryptForDirectWrite,
  type ReauthMfaVerifier,
  reauthFailure,
  refuseTokenSession,
  unprocessable,
} from "../../shared/index.ts";
import { UserQueries } from "../../user/index.ts";
import { isExpiredAt } from "../expiry.ts";
import { mintPatToken } from "../hash.ts";
import { apiTokenEntity, apiTokenTable } from "../schema/api-token.ts";
import {
  API_TOKEN_ENTITY_NAME,
  DEFAULT_MCP_TOKEN_MAX_DAYS,
  DEFAULT_MCP_TOKENS_PER_USER,
  MCP_TOKEN_MAX_DAYS_KEY,
  MCP_TOKENS_PER_USER_KEY,
  PAT_DEFAULT_EXPIRES_IN_DAYS,
  PAT_KINDS,
  PAT_MAX_EXPIRES_IN_DAYS,
  PatErrors,
  type PatKind,
} from "../web/constants.ts";

export type PatMfaVerifyResult = Awaited<ReturnType<ReauthMfaVerifier>>;

export type CreatePatOptions = {
  // Opt-in MFA re-auth gate — auth-mfa (if mounted) wires this in at
  // app-composition time via mfaVerifierFromFeature. Deliberately generic
  // here, same decoupling as login.write.ts's mfaStatusChecker: this
  // feature must not import auth-mfa's types, only this shape.
  readonly mfaVerifier?: ReauthMfaVerifier;
  /** Kinds the app allows; the first is the default. Default all, `api` first. */
  readonly kinds?: readonly PatKind[];
};

function reauthFailed() {
  return unprocessable(PatErrors.reauthRequired, "errors.reauthRequired");
}

function kindNotAllowed(kind: PatKind, allowedKinds: readonly PatKind[]) {
  return writeFailure(
    new UnprocessableError(PatErrors.kindNotAllowed, {
      i18nKey: "pat.errors.kindNotAllowed",
      details: { kind, allowedKinds },
    }),
  );
}

function reauthCodeUnsupported() {
  return unprocessable(PatErrors.reauthCodeUnsupported, "pat.errors.reauthCodeUnsupported");
}

// pg_advisory_xact_lock namespace (int4): 'pmcp' as ASCII, disjoint from the other fixed advisory-lock keys.
const MCP_TOKEN_CAP_LOCK_NAMESPACE = 0x706d6370;

// Mint a PAT for the calling user in their active tenant. The plaintext token
// is returned ONCE (data.token) and never again — only the hash is stored.
// `scopes` are granted scope names; unknown names simply grant nothing at
// resolve time (fail-closed), so no cross-check against the app config here.
//
// Minting a long-lived bearer credential re-verifies the caller's password
// (and MFA code, if enrolled) even though the request is already
// session-authed — a stolen/leaked session cookie must not be enough to
// stand up a durable API credential.
export function createPatCreateHandler(opts: CreatePatOptions = {}) {
  const kinds = opts.kinds ?? PAT_KINDS;
  const create = defineWriteHandler({
    name: "create",
    schema: z.object({
      name: z.string().min(1).max(120),
      scopes: z.array(z.string().min(1)).min(1),
      kind: z.enum(PAT_KINDS).optional(),
      expiresInDays: z.number().int().positive().max(PAT_MAX_EXPIRES_IN_DAYS).optional(),
      currentPassword: z.string().min(1),
      mfaCode: z.string().optional(),
    }),
    rateLimit: { per: "user+handler", limit: 5, windowSeconds: 300 },
    access: {
      openToAll: {
        reason:
          "each signed-in user may mint a personal access token for their own account " +
          "only, after re-verifying their own password (and MFA code, if enrolled)",
      },
    },
    escapeHatch: {
      grants: ["systemIdentity", "unsafeRaw"],
      reason:
        "Reads the caller's own passwordHash (privileged-only field) via ctx.dispatch.queryAs(SYSTEM, " +
        "user:findForAuth) to re-verify the current password before minting the token. Also " +
        "reads the MFA enrollment of the user being re-authenticated via the mfaVerifier callback.",
    },
    description:
      "Mints a personal access token for the calling user after re-verifying their password (and MFA code when enrolled) and returns the plaintext token exactly once; use it when a user needs a long-lived API credential.",
    // Returns the plaintext token once; an agent turn would archive it in the
    // LLM transcript, where it stays valid until revoked.
    agent: { expose: false },
    handler: async (event, ctx) => {
      refuseTokenSession(event.user);
      const systemUser = createSystemUser(event.user.tenantId);
      const me = (await ctx.dispatch.queryAs(systemUser, UserQueries.findForAuth, {
        id: event.user.id,
      })) as { passwordHash: string | null } | null; // @cast-boundary db-runner
      // A token needs a password to re-verify: a passwordless account has none and stays refused.
      if (!me?.passwordHash) return reauthFailed();
      const failure = await reauthFailure({
        ctx,
        user: event.user,
        account: me,
        input: event.payload,
        mfaVerifier: opts.mfaVerifier,
      });
      // No mail-code verifier is passed, so "code" means the account's second factor is the mailed code.
      if (failure === "code") return reauthCodeUnsupported();
      if (failure !== null) return reauthFailed();

      const kind = event.payload.kind ?? "api";
      let expiresInDays = event.payload.expiresInDays ?? PAT_DEFAULT_EXPIRES_IN_DAYS;
      if (kind === "mcp") {
        const configured = await ctx.config?.(MCP_TOKEN_MAX_DAYS_KEY);
        const maxDays = typeof configured === "number" ? configured : DEFAULT_MCP_TOKEN_MAX_DAYS;
        if (event.payload.expiresInDays === undefined) {
          expiresInDays = Math.min(expiresInDays, maxDays);
        } else if (expiresInDays > maxDays) {
          return writeFailure(
            new UnprocessableError(PatErrors.mcpLifetimeTooLong, {
              i18nKey: "pat.errors.mcpLifetimeTooLong",
              i18nParams: { maxDays },
              details: { maxDays },
            }),
          );
        }
      }

      if (kind === "mcp") {
        // Count and insert run under one lock per user, so parallel creates cannot both pass the cap.
        await ctx.db.advisoryXactLock(MCP_TOKEN_CAP_LOCK_NAMESPACE, event.user.id);
        const configuredLimit = await ctx.config?.(MCP_TOKENS_PER_USER_KEY);
        const maxTokens =
          typeof configuredLimit === "number" ? configuredLimit : DEFAULT_MCP_TOKENS_PER_USER;
        const own = await selectMany<{ expiresAt: { epochMilliseconds: number } | null }>(
          ctx.db,
          apiTokenTable,
          { userId: event.user.id, tenantId: event.user.tenantId, kind: "mcp", revokedAt: null },
        );
        const active = own.filter((row) => !isExpiredAt(row.expiresAt)).length;
        if (active >= maxTokens) {
          return writeFailure(
            new UnprocessableError(PatErrors.mcpTokenLimitReached, {
              i18nKey: "pat.errors.mcpTokenLimitReached",
              i18nParams: { maxTokens },
              details: { maxTokens },
            }),
          );
        }
      }

      const { raw, hash, prefix } = mintPatToken(kind);
      const now = Temporal.Now.instant();
      const id = generateId();
      const row = await encryptForDirectWrite(
        apiTokenEntity,
        API_TOKEN_ENTITY_NAME,
        {
          id,
          userId: event.user.id,
          tenantId: event.user.tenantId,
          name: event.payload.name,
          tokenHash: hash,
          prefix,
          scopes: JSON.stringify(event.payload.scopes),
          createdAt: now,
          kind,
          expiresAt: now.add({ hours: 24 * expiresInDays }),
          revokedAt: null,
          lastUsedAt: null,
        },
        "pat:create",
      );
      await insertOne(ctx.db, apiTokenTable, row);
      return { isSuccess: true, data: { id, token: raw, prefix } };
    },
  });
  // Fills in the default kind and refuses one the app does not offer, before any password check.
  const guarded: typeof create = {
    ...create,
    handler: async (event, ctx) => {
      const kind = event.payload.kind ?? kinds[0] ?? "api";
      if (!kinds.includes(kind)) return kindNotAllowed(kind, kinds);
      return create.handler({ ...event, payload: { ...event.payload, kind } }, ctx);
    },
  };
  return guarded;
}
