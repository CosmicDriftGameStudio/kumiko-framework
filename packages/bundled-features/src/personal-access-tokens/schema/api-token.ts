import { deriveEntityTableMeta } from "@cosmicdrift/kumiko-framework/db";
import {
  access,
  createEntity,
  createTextField,
  createTimestampField,
} from "@cosmicdrift/kumiko-framework/engine";
import { PAT_META_MAX_LENGTH } from "../web/constants.ts";

// One row per Personal Access Token. Like store_user_sessions this is a
// direct-write store (r.unmanagedTable): the create/revoke handlers write it and
// the resolver point-reads it on the hot auth path. `tokenHash` is the SHA-256
// of the plaintext (never the plaintext); the unique index on it makes the
// resolver a single point-read. All columns are privileged-write so no user
// request can forge ownership/scope/hash by poking a field directly — the
// handlers mutate them via ctx.db inside the pipeline.
export const apiTokenEntity = createEntity({
  name: "api-token",
  table: "store_api_tokens",
  // No softDelete: revocation is its own lifecycle (revokedAt timestamp), and
  // we keep revoked rows for the "your tokens" audit list.
  softDelete: false,
  fields: {
    userId: createTextField({
      required: true,
      maxLength: 36,
      access: { write: access.privileged },
      personal: false,
      reason: "pseudonymous_fk",
    }),
    tenantId: createTextField({
      required: true,
      maxLength: 36,
      access: { write: access.privileged },
      personal: false,
      reason: "pseudonymous_fk",
    }),
    name: createTextField({
      required: true,
      maxLength: 120,
      access: { write: access.privileged },
      personal: { of: "userId" },
      find: "none",
    }),
    // SHA-256 hash of the plaintext token — credential material, but kept
    // Klasse 1 deliberately: resolver.ts point-reads this row with a raw
    // exact-match `{ tokenHash: hashPatToken(rawToken) }` query on the hot
    // auth path. A subject annotation here would make encryptForDirectWrite
    // store ciphertext while the resolver keeps querying for the plaintext
    // hash — every bearer-token request would 401 once a KMS is active.
    // Fixing that needs a blind-index-backed lookup (like email's
    // find:"exact" companion column), a resolver.ts rewrite, so this stays
    // unencrypted until a blind-index lookup exists.
    tokenHash: createTextField({
      required: true,
      maxLength: 64,
      access: { write: access.privileged },
      personal: false,
      reason: "credential_hash_used_as_exact_lookup_key",
    }),
    // Short displayable prefix ("your tokens" list) — not the secret itself,
    // but still identifies which of the user's tokens this row is. Kept
    // Klasse 1: list.query.ts returns `r.prefix` straight through with no
    // decrypt call (unlike `name`, which goes through decryptStoredPii) — a
    // subject annotation would leak ciphertext to the UI once a KMS is
    // active.
    prefix: createTextField({
      required: true,
      maxLength: 16,
      access: { write: access.privileged },
      personal: false,
      reason: "credential_prefix_read_without_decrypt",
    }),
    // JSON-encoded string[] of granted scope names — mirrors the roles-column
    // convention (parseRoles-style text); the resolver JSON.parses it.
    scopes: createTextField({
      required: true,
      access: { write: access.privileged },
      personal: false,
      reason: "technical_reference",
    }),
    // "api" (default) tokens call the HTTP API, "mcp" tokens only the MCP endpoint and carry the
    // shorter lifetime and the daily row budget.
    kind: createTextField({
      required: true,
      maxLength: 8,
      default: "api",
      access: { write: access.privileged },
      personal: false,
      reason: "technical_reference",
    }),
    // Free text a server-side minter attaches to a token (for example the connecting client's name);
    // null for tokens members create themselves.
    meta: createTextField({
      maxLength: PAT_META_MAX_LENGTH,
      access: { write: access.privileged },
      personal: false,
      reason: "technical_reference",
    }),
    createdAt: createTimestampField({ required: true, access: { write: access.privileged } }),
    expiresAt: createTimestampField({ access: { write: access.privileged } }),
    revokedAt: createTimestampField({ access: { write: access.privileged } }),
    // Who switched the token off; null for a revoke by the system (password change, tenant destruction).
    revokedBy: createTextField({
      maxLength: 36,
      access: { write: access.privileged },
      personal: false,
      reason: "pseudonymous_fk",
    }),
    // Written at most every 5 minutes (touch-last-used.ts); null until the first call.
    lastUsedAt: createTimestampField({ access: { write: access.privileged } }),
  },
  // userId: the token list and the cross-tenant revoke on password change filter by user.
  indexes: [
    { unique: true, columns: ["tokenHash"], name: "store_api_tokens_hash_unique" },
    { columns: ["userId"] },
  ],
});

// deriveEntityTableMeta (not buildEntityTable): this is a direct-write store, so
// the table must be Writable, which only source: "unmanaged" yields — same as
// sessions' userSessionTable.
export const apiTokenTable = deriveEntityTableMeta(apiTokenEntity, {
  source: "unmanaged",
});
