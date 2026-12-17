import * as z from "zod";
import { MAX_TTL_SECONDS } from "./mcp-token-rules.ts";
import { PAT_META_MAX_LENGTH } from "./web/constants.ts";

// The label shows next to the token name: letters, digits, spaces and . - _ ( ) only.
export const PAT_META_PATTERN = /^[\p{L}\p{N} ._()-]+$/u;

export const patSystemIssuePayloadSchema = z.object({
  userId: z.string().min(1).max(36),
  /** Granted scopes as `<domain>:read` or `<domain>:write`, from the app's scope catalog. */
  scopes: z.array(z.string().min(1)).min(1),
  ttlSeconds: z.number().int().positive().max(MAX_TTL_SECONDS),
  /** Shown to the member as the token's name. */
  label: z.string().min(1).max(120),
  /** Shown next to the name, for example the connecting client's name. */
  meta: z.string().min(1).max(PAT_META_MAX_LENGTH).regex(PAT_META_PATTERN).optional(),
});
export const patSystemIssueResultSchema = z.object({
  tokenId: z.string(),
  rawToken: z.string(),
  expiresAt: z.string(),
});

export const patSystemRekeyPayloadSchema = z.object({
  tokenId: z.uuid(),
  ttlSeconds: z.number().int().positive().max(MAX_TTL_SECONDS),
});
export const patSystemRekeyResultSchema = z.object({
  rawToken: z.string(),
  expiresAt: z.string(),
});

export const patSystemRevokePayloadSchema = z.object({ tokenId: z.uuid() });
export const patSystemRevokeResultSchema = z.object({ revoked: z.boolean() });

export const patSystemIsActivePayloadSchema = z.object({ tokenId: z.uuid() });
export const patSystemIsActiveResultSchema = z.object({ active: z.boolean() });

export const patSystemFindByRawTokenPayloadSchema = z.object({
  rawToken: z.string().min(1).max(256),
});
export const patSystemFindByRawTokenResultSchema = z.object({ tokenId: z.string().nullable() });
