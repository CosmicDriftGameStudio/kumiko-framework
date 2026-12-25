import {
  defineFeature,
  EXT_TENANT_DATA,
  EXT_USER_DATA,
  type TenantDataDestroyHook,
  type UserDataDeleteHook,
  type UserDataExportHook,
} from "@cosmicdrift/kumiko-framework/engine";
import { scopesOf } from "./connection-events.ts";
import { OAUTH_CODE_ENTITY, OAUTH_FEATURE, OAUTH_REFRESH_TOKEN_ENTITY } from "./constants.ts";
import { oauthCodeTable, oauthRefreshTokenTable } from "./schema.ts";

// One entry per connection, not per rotation row; hashes stay out of the export.
export const oauthConnectionExportHook: UserDataExportHook = async (ctx) => {
  const rows = await ctx.db.selectMany(oauthRefreshTokenTable, {
    userId: ctx.userId,
    tenantId: ctx.tenantId,
  });
  const byConnection = Map.groupBy(rows, (row) => String(row["patId"]));
  if (byConnection.size === 0) return null;
  return {
    entity: "oauth-connection",
    rows: [...byConnection.values()].map((history) => {
      const sorted = history.toSorted((a, b) =>
        String(a["createdAt"]).localeCompare(String(b["createdAt"])),
      );
      const first = sorted[0] ?? {};
      const latest = sorted.at(-1) ?? {};
      return {
        clientId: String(first["clientId"]),
        scopes: scopesOf(first),
        createdAt: String(first["createdAt"]),
        lastUsedAt: String(latest["lastUsedAt"]),
        endsAt: String(latest["revokedAt"] ?? latest["connectionExpiresAt"]),
      };
    }),
  };
};

const noCodeExport: UserDataExportHook = async () => null;

// Unmanaged direct-write stores (no event stream): a direct DELETE is rebuild-safe.
const deleteUserCodes: UserDataDeleteHook = async (ctx) => {
  await ctx.db.deleteMany(oauthCodeTable, { userId: ctx.userId, tenantId: ctx.tenantId });
};

const deleteUserRefreshTokens: UserDataDeleteHook = async (ctx) => {
  await ctx.db.deleteMany(oauthRefreshTokenTable, { userId: ctx.userId, tenantId: ctx.tenantId });
};

const destroyTenantCodes: TenantDataDestroyHook = async (ctx) => {
  await ctx.db.deleteMany(oauthCodeTable, { tenantId: ctx.tenantId });
};

const destroyTenantRefreshTokens: TenantDataDestroyHook = async (ctx) => {
  await ctx.db.deleteMany(oauthRefreshTokenTable, { tenantId: ctx.tenantId });
};

export const oauthUserDataFeature = defineFeature("oauth-user-data", (r) => {
  r.describe(
    "GDPR coverage for the oauth feature's authorization codes and refresh records: a user's connected apps (client, scopes, created, last used, end) are part of the data export, and both tables are emptied when an account or a tenant is deleted. Kept separate from `oauth` so apps without the user-data-rights and tenant-lifecycle stacks don't pull them in.",
  );
  r.requires({ features: [OAUTH_FEATURE, "user-data-rights", "tenant-lifecycle"] });
  r.applyExtension({
    name: EXT_USER_DATA,
    entity: OAUTH_REFRESH_TOKEN_ENTITY,
    export: oauthConnectionExportHook,
    delete: deleteUserRefreshTokens,
  });
  r.applyExtension({
    name: EXT_USER_DATA,
    entity: OAUTH_CODE_ENTITY,
    export: noCodeExport,
    delete: deleteUserCodes,
  });
  r.applyExtension({
    name: EXT_TENANT_DATA,
    entity: OAUTH_REFRESH_TOKEN_ENTITY,
    destroy: destroyTenantRefreshTokens,
  });
  r.applyExtension({
    name: EXT_TENANT_DATA,
    entity: OAUTH_CODE_ENTITY,
    destroy: destroyTenantCodes,
  });
});
