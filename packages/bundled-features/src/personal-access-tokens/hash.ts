import { generateToken, PAT_TOKEN_PREFIX } from "@cosmicdrift/kumiko-framework/api";
import { hashOpaqueTokenSync } from "@cosmicdrift/kumiko-framework/crypto";
import { MCP_TOKEN_PREFIX, PAT_PREFIX_DISPLAY_LENGTH, type PatKind } from "./web/constants.ts";

// A PAT is high-entropy (32 random bytes from generateToken). A single SHA-256
// is the right hash here: fast on the per-request auth path, and there's no
// brute-force surface that would justify argon2 (that's for low-entropy
// passwords). Only the hash is persisted — the plaintext exists once, in the
// create response.
//
// MCP tokens hash over "mcp:" + secret and carry their own prefix: a build from before this
// namespace (rollback, old pod during a rollout) neither recognises the prefix nor finds the hash,
// so it answers 401 instead of letting an MCP token through on /api/query.
export function hashPatToken(rawToken: string): string {
  return hashOpaqueTokenSync(rawToken.startsWith(MCP_TOKEN_PREFIX) ? `mcp:${rawToken}` : rawToken);
}

export function mintPatToken(kind: PatKind = "api"): { raw: string; hash: string; prefix: string } {
  const raw = `${kind === "mcp" ? MCP_TOKEN_PREFIX : PAT_TOKEN_PREFIX}${generateToken()}`;
  return { raw, hash: hashPatToken(raw), prefix: raw.slice(0, PAT_PREFIX_DISPLAY_LENGTH) };
}
