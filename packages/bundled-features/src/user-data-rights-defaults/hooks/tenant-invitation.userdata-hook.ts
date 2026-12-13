import { createEventStoreExecutor, WritePurposes } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  type UserDataDeleteHook,
  type UserDataExportHook,
  type UserDataHookCtx,
} from "@cosmicdrift/kumiko-framework/engine";
import { mapWithConcurrency } from "@cosmicdrift/kumiko-framework/utils";
import {
  collectErasureFailure,
  decryptStoredPii,
  KMS_POOL_CONCURRENCY,
  throwIfErasureFailed,
} from "../../shared/index.ts";
import { tenantInvitationEntity, tenantInvitationsTable } from "../../tenant/index.ts";
import { userTable } from "../../user/index.ts";
import { featureMounted } from "./feature-mounted.ts";

// userData-Hooks for tenant-invitation rows. Event-sourced entity → all
// forget writes go through the executor so a projection rebuild replays the
// erasure (a direct write would be wiped — the Art.17 hole the user/fileRef
// hooks already close).
//
// Two subject paths in one hook:
//   invitee — rows whose `email` is the user's email. delete → executor
//             forget (row purged); anonymize → email pseudonymized.
//   inviter — rows whose `invitedBy` is the user. The row belongs to the
//             invitee, so both strategies only sever the person-link
//             (invitedBy → pseudonym; the field is required, null not
//             allowed).
//
// Email source: on forget the user hook may already have anonymized the
// user row, so ctx.userEmailBeforeDelete (captured by runForgetCleanup
// before the transaction) takes precedence over a live lookup.

const crud = createEventStoreExecutor(tenantInvitationsTable, tenantInvitationEntity, {
  entityName: "tenant-invitation",
});

const INVITED_BY_ANONYMIZED = "anonymized";

async function resolveUserEmail(ctx: UserDataHookCtx): Promise<string | null> {
  if (ctx.userEmailBeforeDelete) return ctx.userEmailBeforeDelete.toLowerCase();
  const row = (await ctx.db.fetchOne(userTable, { id: ctx.userId })) as {
    email: string;
  } | null; // @cast-boundary db-runner
  if (!row) return null;
  // Stored value is ciphertext with an active KMS; lowercasing a base64
  // blob would break both lookup arms — decrypt first.
  const email = await decryptStoredPii(row.email, "email", "user-data-rights:invitation-hook");
  return email.toLowerCase();
}

export const tenantInvitationExportHook: UserDataExportHook = async (ctx) => {
  if (!featureMounted(ctx, "tenant")) return null;
  const email = await resolveUserEmail(ctx);
  if (!email) return null;
  // Invitation emails are lowercase-normalized on insert, so an exact match
  // is a case-insensitive match.
  const rows = await ctx.db.selectMany<Record<string, unknown>>(tenantInvitationsTable, {
    tenantId: ctx.tenantId,
    email,
  });
  if (rows.length === 0) return null;
  return {
    entity: "tenant-invitation",
    // Stored `email` is subject-KMS ciphertext (pii:true, not field-encrypted).
    // decryptSnippetFields only sweeps collectEncryptedFieldNames — it would
    // leave this as a base64 blob in the GDPR export. Decrypt here, same as
    // invitations.query.ts and resolveUserEmail above.
    rows: await mapWithConcurrency(rows, KMS_POOL_CONCURRENCY, async (r) => {
      const rawEmail = r["email"];
      const decryptedEmail =
        typeof rawEmail === "string"
          ? await decryptStoredPii(rawEmail, "email", "user-data-rights:invitation-hook")
          : rawEmail;
      return {
        email: decryptedEmail,
        role: r["role"],
        status: r["status"],
        expiresAt: String(r["expiresAt"] ?? ""),
      };
    }),
  };
};

export const tenantInvitationDeleteHook: UserDataDeleteHook = async (ctx, strategy) => {
  // skip: tenant not mounted — its table doesn't exist, nothing to erase.
  if (!featureMounted(ctx, "tenant")) return;
  const systemUser = createSystemUser(ctx.tenantId);
  const failures: string[] = [];

  const email = await resolveUserEmail(ctx);
  if (email) {
    const inviteeRows = await ctx.db.selectMany<Record<string, unknown>>(tenantInvitationsTable, {
      tenantId: ctx.tenantId,
      email,
    });
    for (const row of inviteeRows) {
      const id = row["id"]; // @cast-boundary db-row
      if (typeof id !== "string") continue;
      if (strategy === "delete") {
        collectErasureFailure(
          await crud.forget({ id }, systemUser, ctx.db),
          "tenant-invitation",
          id,
          failures,
        );
      } else {
        // Row-id in the pseudonym keeps the (tenantId, email) unique index
        // collision-free when a user has invitations in several states.
        const pseudonymized = await crud.update(
          { id, changes: { email: `forgotten-${id}@anonymized.invalid` } },
          systemUser,
          ctx.db,
          { skipOptimisticLock: true, writePurpose: WritePurposes.erasure },
        );
        collectErasureFailure(pseudonymized, "tenant-invitation", id, failures);
      }
    }
  }

  // `invitedBy` is `lookupable` — the query compiler matches the plaintext
  // filter value against the generated blind-index column
  // (`invitedByBidx`), so this selects only this user's own invites-sent
  // without loading + decrypting every invitation in the tenant. See
  // tenant/handlers/invitations.query.ts for the same lookupable-filter
  // pattern on `email`.
  const inviterRows = await ctx.db.selectMany<Record<string, unknown>>(tenantInvitationsTable, {
    tenantId: ctx.tenantId,
    invitedBy: ctx.userId,
  });
  for (const row of inviterRows) {
    const id = row["id"]; // @cast-boundary db-row
    if (typeof id !== "string") continue;
    const severed = await crud.update(
      { id, changes: { invitedBy: INVITED_BY_ANONYMIZED } },
      systemUser,
      ctx.db,
      { skipOptimisticLock: true, writePurpose: WritePurposes.erasure },
    );
    collectErasureFailure(severed, "tenant-invitation", id, failures);
  }
  throwIfErasureFailed(failures);
};
