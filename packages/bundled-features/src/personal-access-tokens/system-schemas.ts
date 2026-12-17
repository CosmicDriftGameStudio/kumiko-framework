import * as z from "zod";
import { MAX_TTL_SECONDS } from "./mcp-token-rules.ts";

export const patSystemIssuePayloadSchema = z.object({
  userId: z.string().min(1).max(36),
  /** Granted scopes as `<domain>:read` or `<domain>:write`, from the app's scope catalog. */
  scopes: z.array(z.string().min(1)).min(1),
  ttlSeconds: z.number().int().positive().max(MAX_TTL_SECONDS),
  /** Shown to the member as the token's name. */
  label: z.string().min(1).max(120),
});

export const patSystemRekeyPayloadSchema = z.object({
  tokenId: z.uuid(),
  userId: z.string().min(1).max(36),
  ttlSeconds: z.number().int().positive().max(MAX_TTL_SECONDS),
});

export const patSystemRevokePayloadSchema = z.object({
  tokenId: z.uuid(),
  userId: z.string().min(1).max(36),
});

export const patSystemIsActivePayloadSchema = z.object({
  tokenId: z.uuid(),
  userId: z.string().min(1).max(36),
});

export const patSystemFindByRawTokenPayloadSchema = z.object({
  rawToken: z.string().min(1).max(256),
});
