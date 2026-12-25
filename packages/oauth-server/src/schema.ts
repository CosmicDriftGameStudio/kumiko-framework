import { deriveEntityTableMeta } from "@cosmicdrift/kumiko-framework/db";
import {
  access,
  createEntity,
  createTextField,
  createTimestampField,
} from "@cosmicdrift/kumiko-framework/engine";
import { OAUTH_CODE_ENTITY, OAUTH_REFRESH_TOKEN_ENTITY } from "./constants.ts";

const privilegedWrite = { write: access.privileged };

function technicalText(maxLength: number, reason: string) {
  return createTextField({
    required: true,
    maxLength,
    access: privilegedWrite,
    personal: false,
    reason,
  });
}

const pseudonymousId = () => technicalText(36, "pseudonymous_fk");

// A used code is not deleted but marked (`usedAt`, plus the `patId` it produced), so a second
// exchange is recognised as a replay and ends the connection the first one opened.
// Only the SHA-256 of the code is stored. The exchange reads it by hash from an anonymous request,
// so the hash column stays unencrypted like the personal-access-token hash.
export const oauthCodeEntity = createEntity({
  name: OAUTH_CODE_ENTITY,
  table: "store_oauth_codes",
  softDelete: false,
  fields: {
    codeHash: technicalText(64, "credential_hash_used_as_exact_lookup_key"),
    clientId: technicalText(2048, "technical_reference"),
    redirectUri: technicalText(2048, "technical_reference"),
    codeChallenge: technicalText(64, "technical_reference"),
    userId: pseudonymousId(),
    tenantId: pseudonymousId(),
    scopes: technicalText(2048, "technical_reference"),
    createdAt: createTimestampField({ required: true, access: privilegedWrite }),
    expiresAt: createTimestampField({ required: true, access: privilegedWrite }),
    usedAt: createTimestampField({ access: privilegedWrite }),
    patId: createTextField({
      maxLength: 36,
      access: privilegedWrite,
      personal: false,
      reason: "pseudonymous_fk",
    }),
  },
  indexes: [{ unique: true, columns: ["codeHash"], name: "store_oauth_codes_hash_unique" }],
});

// `patId` is the one access token of this connection; every rotation of its refresh token keeps
// the same patId, so reuse of an old refresh token revokes the whole chain through it.
// `accessTokenHash` is the SHA-256 of the connection's current access token, so an access token
// can be revoked without knowing its tenant.
// `lastUsedAt` starts the idle clock; `connectionExpiresAt` is fixed at the first sign-in and
// copied along the chain.
export const oauthRefreshTokenEntity = createEntity({
  name: OAUTH_REFRESH_TOKEN_ENTITY,
  table: "store_oauth_refresh_tokens",
  softDelete: false,
  fields: {
    tokenHash: technicalText(64, "credential_hash_used_as_exact_lookup_key"),
    patId: pseudonymousId(),
    accessTokenHash: technicalText(64, "credential_hash_used_as_exact_lookup_key"),
    clientId: technicalText(2048, "technical_reference"),
    userId: pseudonymousId(),
    tenantId: pseudonymousId(),
    scopes: technicalText(2048, "technical_reference"),
    createdAt: createTimestampField({ required: true, access: privilegedWrite }),
    lastUsedAt: createTimestampField({ required: true, access: privilegedWrite }),
    connectionExpiresAt: createTimestampField({ required: true, access: privilegedWrite }),
    usedAt: createTimestampField({ access: privilegedWrite }),
    revokedAt: createTimestampField({ access: privilegedWrite }),
    successorId: createTextField({
      maxLength: 36,
      access: privilegedWrite,
      personal: false,
      reason: "technical_reference",
    }),
  },
  indexes: [
    { unique: true, columns: ["tokenHash"], name: "store_oauth_refresh_tokens_hash_unique" },
    { columns: ["patId"] },
    { columns: ["accessTokenHash"] },
    { columns: ["userId"] },
  ],
});

export const oauthCodeTable = deriveEntityTableMeta(oauthCodeEntity, { source: "unmanaged" });
export const oauthRefreshTokenTable = deriveEntityTableMeta(oauthRefreshTokenEntity, {
  source: "unmanaged",
});
