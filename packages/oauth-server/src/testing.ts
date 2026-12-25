import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import type { McpTokenPort, McpTokenRef } from "./token-port.ts";

export type InMemoryMcpToken = {
  rawToken: string;
  userId: string;
  tenantId: string;
  label: string;
  active: boolean;
};

// In-memory stand-in for the PAT-backed port: lets the OAuth logic be tested without the
// personal-access-tokens feature. It never touches the real token table. Like the real system
// API it refuses a token of another user or tenant, and re-keys an active token whenever asked.
export function createInMemoryMcpTokenPort() {
  const tokens = new Map<string, InMemoryMcpToken>();
  const newRawToken = () => `kmcp_${generateId()}${generateId()}`;
  const expiryIn = (ttlSeconds: number) => Temporal.Now.instant().add({ seconds: ttlSeconds });
  const owned = (ref: McpTokenRef) => {
    const entry = tokens.get(ref.tokenId);
    return entry?.userId === ref.userId && entry.tenantId === ref.tenantId ? entry : undefined;
  };
  const port: McpTokenPort = {
    canIssue: async () => null,
    issue: async (_ctx, grant) => {
      const tokenId = generateId();
      const rawToken = newRawToken();
      tokens.set(tokenId, {
        rawToken,
        userId: grant.userId,
        tenantId: grant.tenantId,
        label: grant.label,
        active: true,
      });
      return { tokenId, rawToken, expiresAt: expiryIn(grant.ttlSeconds) };
    },
    rekey: async (_ctx, ref, ttlSeconds) => {
      const entry = owned(ref);
      if (!entry?.active) return null;
      entry.rawToken = newRawToken();
      return { rawToken: entry.rawToken, expiresAt: expiryIn(ttlSeconds) };
    },
    revoke: async (_ctx, ref) => {
      const entry = owned(ref);
      if (entry) entry.active = false;
    },
    revokeAllForUser: async (_registry, _runner, userId) => {
      const live = [...tokens.values()].filter((entry) => entry.userId === userId && entry.active);
      for (const entry of live) entry.active = false;
      return live.length;
    },
    unrevokedIds: async (_ctx, { tenantId, userId, tokenIds }) =>
      new Set(tokenIds.filter((tokenId) => owned({ tenantId, userId, tokenId })?.active === true)),
    deleteEnded: async (_dispatch, { tenantId, userId, tokenIds }) => {
      let deleted = 0;
      for (const tokenId of tokenIds) {
        if (owned({ tenantId, userId, tokenId })?.active === false) {
          tokens.delete(tokenId);
          deleted += 1;
        }
      }
      return deleted;
    },
    findByRawToken: async (_ctx, tenantId, rawToken) => {
      for (const [tokenId, entry] of tokens) {
        if (entry.rawToken === rawToken && entry.tenantId === tenantId) {
          return { tokenId, userId: entry.userId };
        }
      }
      return null;
    },
  };
  return { port, tokens };
}
