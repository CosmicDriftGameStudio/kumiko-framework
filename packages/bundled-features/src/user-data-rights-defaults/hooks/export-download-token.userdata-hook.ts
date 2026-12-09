import { createEventStoreExecutor } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  type UserDataDeleteHook,
  type UserDataExportHook,
} from "@cosmicdrift/kumiko-framework/engine";
import { collectErasureFailure, throwIfErasureFailed } from "../../shared/index.ts";
import {
  exportDownloadTokenEntity,
  exportDownloadTokensTable,
} from "../../user-data-rights/index.ts";

// Event-sourced entity: forget goes through the executor so the erasure replays
// on rebuild and removes the projection row including the audit ip/user agent.
const crud = createEventStoreExecutor(exportDownloadTokensTable, exportDownloadTokenEntity, {
  entityName: "export-download-token",
});

// tokenHash stays out of the export: it is the lookup secret of the download link, not data
// about the user. Tokens issued before ownerUserId existed carry no owner and expire by retention.
export const exportDownloadTokenExportHook: UserDataExportHook = async (ctx) => {
  const rows = await ctx.db.selectMany<Record<string, unknown>>(exportDownloadTokensTable, {
    tenantId: ctx.tenantId,
    ownerUserId: ctx.userId,
  });
  if (rows.length === 0) return null;
  return {
    entity: "export-download-token",
    rows: rows.map((r) => ({
      issuedAt: r["issuedAt"],
      expiresAt: r["expiresAt"],
      lastUsedAt: r["lastUsedAt"],
      useCount: r["useCount"],
      lastUsedFromIp: r["lastUsedFromIp"],
      lastUsedUserAgent: r["lastUsedUserAgent"],
    })),
  };
};

// Purges the row (not only the key): ownerUserId would otherwise keep linking the user to the
// token until retention, and not every forget path shreds the subject key.
export const exportDownloadTokenDeleteHook: UserDataDeleteHook = async (ctx) => {
  const systemUser = createSystemUser(ctx.tenantId);
  const rows = await ctx.db.selectMany<Record<string, unknown>>(exportDownloadTokensTable, {
    tenantId: ctx.tenantId,
    ownerUserId: ctx.userId,
  });
  const failures: string[] = [];
  for (const row of rows) {
    const id = row["id"];
    if (typeof id !== "string") continue;
    collectErasureFailure(
      await crud.forget({ id }, systemUser, ctx.db),
      "export-download-token",
      id,
      failures,
    );
  }
  throwIfErasureFailed(failures);
};
