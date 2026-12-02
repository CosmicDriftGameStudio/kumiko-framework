// EXT_USER_DATA hooks for userMfa (GDPR Art. 15/17/20). Both totpSecret and
// recoveryCodes are annotated `personal: { of: "userId" }` in the schema
// for exactly this: on forget, the row must actually disappear — a
// leftover TOTP secret or recovery-code hash under an anonymized user is
// still a live credential nobody can rotate. Executor-based delete (rebuild-safe:
// forget replays via the event, a raw DELETE would be resurrected by a
// projection rebuild). Registered by the auth-mfa feature itself.

import { createEventStoreExecutor } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  type UserDataDeleteHook,
  type UserDataExportHook,
} from "@cosmicdrift/kumiko-framework/engine";
import { collectErasureFailure, throwIfErasureFailed } from "../shared/index.ts";
import { userMfaEntity, userMfaTable } from "./schema/user-mfa.ts";
import { userMfaEmailEntity, userMfaEmailTable } from "./schema/user-mfa-email.ts";

const emailExecutor = createEventStoreExecutor(userMfaEmailTable, userMfaEmailEntity, {
  entityName: "user-mfa-email",
});

export const userMfaEmailExportHook: UserDataExportHook = async (ctx) => {
  const rows = await ctx.db.selectMany<{ id: string; enabledAt: unknown }>(userMfaEmailTable, {
    userId: ctx.userId,
    tenantId: ctx.tenantId,
  });
  if (rows.length === 0) return null;
  return {
    entity: "user-mfa-email",
    rows: rows.map((r) => ({ enrolled: true, enabledAt: String(r.enabledAt ?? "") })),
  };
};

export const userMfaEmailDeleteHook: UserDataDeleteHook = async (ctx) => {
  const rows = await ctx.db.selectMany<{ id: string }>(userMfaEmailTable, {
    userId: ctx.userId,
    tenantId: ctx.tenantId,
  });
  // skip: no e-mail factor enrolled for this user
  if (rows.length === 0) return;
  const systemUser = createSystemUser(ctx.tenantId);
  const failures: string[] = [];
  for (const row of rows) {
    collectErasureFailure(
      await emailExecutor.forget({ id: row.id }, systemUser, ctx.db),
      "user-mfa-email",
      row.id,
      failures,
    );
  }
  throwIfErasureFailed(failures);
};

const executor = createEventStoreExecutor(userMfaTable, userMfaEntity, {
  entityName: "user-mfa",
});

// Never includes totpSecret/recoveryCodes — secret-derived credential
// material, not portable personal data (same reasoning as api-token's
// tokenHash exclusion in user-data-rights-defaults). Just confirms
// enrollment + when, which is what a data subject actually needs to see.
export const userMfaExportHook: UserDataExportHook = async (ctx) => {
  const rows = await ctx.db.selectMany<{ id: string; enabledAt: unknown }>(userMfaTable, {
    userId: ctx.userId,
    tenantId: ctx.tenantId,
  });
  if (rows.length === 0) return null;
  return {
    entity: "user-mfa",
    rows: rows.map((r) => ({ enrolled: true, enabledAt: String(r.enabledAt ?? "") })),
  };
};

// Always a real hard-delete regardless of the incoming strategy — a 2FA
// secret can't be anonymized, and `personal: { of: "userId" }` already
// means this row belongs to exactly one user (never shared tenant data).
export const userMfaDeleteHook: UserDataDeleteHook = async (ctx) => {
  const rows = await ctx.db.selectMany<{ id: string }>(userMfaTable, {
    userId: ctx.userId,
    tenantId: ctx.tenantId,
  });
  // skip: nothing enrolled for this user — no row to erase
  if (rows.length === 0) return;
  const systemUser = createSystemUser(ctx.tenantId);
  const failures: string[] = [];
  for (const row of rows) {
    collectErasureFailure(
      await executor.forget({ id: row.id }, systemUser, ctx.db),
      "user-mfa",
      row.id,
      failures,
    );
  }
  throwIfErasureFailed(failures);
};
