import { credentialsChangedSince } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import { generateToken } from "@cosmicdrift/kumiko-framework/api";
import { hashOpaqueTokenSync } from "@cosmicdrift/kumiko-framework/crypto";
import { deleteMany, insertOne, selectMany, updateMany } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser, type HandlerContext } from "@cosmicdrift/kumiko-framework/engine";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { accessTokenScopes } from "./authorize-request.ts";
import {
  type ConnectionEndReason,
  endConnection,
  recordConnectionGrant,
  requireSystemDb,
  scopesOf,
} from "./connection-events.ts";
import {
  ACCESS_TOKEN_TTL_SECONDS,
  HOURS_PER_DAY,
  MILLIS_PER_HOUR,
  type OauthErrorCode,
  OFFLINE_ACCESS_SCOPE,
  REFRESH_REUSE_GRACE_SECONDS,
} from "./constants.ts";
import type { ResolvedOauthOptions } from "./options.ts";
import { isWellFormedCodeVerifier, verifierMatchesChallenge } from "./pkce.ts";
import { oauthCodeTable, oauthRefreshTokenTable } from "./schema.ts";
import type { McpTokenRef } from "./token-port.ts";

export type TokenResponse = {
  readonly access_token: string;
  readonly token_type: "Bearer";
  readonly expires_in: number;
  /** Only issued when the connection was granted `offline_access`. */
  readonly refresh_token?: string;
  readonly scope: string;
};

export type TokenOutcome =
  | { readonly ok: true; readonly response: TokenResponse }
  | { readonly ok: false; readonly error: OauthErrorCode; readonly description: string };

const CROSS_TENANT_REASON =
  "the token endpoint is anonymous and serves grants of every tenant; the tenant is bound by the stored grant, not by the caller";

function fail(error: OauthErrorCode, description: string): TokenOutcome {
  return { ok: false, error, description };
}

function crossTenantDb(ctx: HandlerContext) {
  return requireSystemDb(ctx).acknowledgeCrossTenant(CROSS_TENANT_REASON);
}

function text(row: Record<string, unknown>, key: string): string {
  const value = row[key];
  return typeof value === "string" ? value : "";
}

function isSet(value: unknown): boolean {
  return value !== null && value !== undefined;
}

function epochMillis(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Temporal.Instant) return value.epochMilliseconds;
  return null;
}

export type GrantInput = {
  readonly clientId: string;
  readonly redirectUri: string;
  readonly codeChallenge: string;
  readonly userId: string;
  readonly tenantId: string;
  readonly scopes: readonly string[];
  /** When the consent request began; a credential change since then voids the code. */
  readonly issuedAtMs: number;
};

// Only the hash is stored; the raw code exists once, in the redirect to the client.
export async function createAuthorizationCode(
  ctx: HandlerContext,
  options: ResolvedOauthOptions,
  grant: GrantInput,
): Promise<string> {
  const code = generateToken();
  const now = ctx.tz.now();
  await insertOne(requireSystemDb(ctx).scopedTo(grant.tenantId), oauthCodeTable, {
    id: generateId(),
    codeHash: hashOpaqueTokenSync(code),
    clientId: grant.clientId,
    redirectUri: grant.redirectUri,
    codeChallenge: grant.codeChallenge,
    userId: grant.userId,
    tenantId: grant.tenantId,
    scopes: grant.scopes.join(" "),
    createdAt: Temporal.Instant.fromEpochMilliseconds(grant.issuedAtMs),
    expiresAt: now.add({ seconds: options.codeTtlSeconds }),
  });
  return code;
}

type RefreshRowInput = {
  readonly patId: string;
  readonly accessToken: string;
  readonly clientId: string;
  readonly userId: string;
  readonly tenantId: string;
  readonly scopes: readonly string[];
  readonly connectionExpiresAt: Temporal.Instant;
};

function refFromRow(row: Record<string, unknown>): McpTokenRef {
  return {
    tenantId: text(row, "tenantId"),
    userId: text(row, "userId"),
    tokenId: text(row, "patId"),
  };
}

async function insertRefreshToken(
  ctx: HandlerContext,
  input: RefreshRowInput,
): Promise<{ readonly id: string; readonly refreshToken: string }> {
  const id = generateId();
  const refreshToken = generateToken();
  const now = ctx.tz.now();
  await insertOne(crossTenantDb(ctx), oauthRefreshTokenTable, {
    id,
    tokenHash: hashOpaqueTokenSync(refreshToken),
    patId: input.patId,
    accessTokenHash: hashOpaqueTokenSync(input.accessToken),
    clientId: input.clientId,
    userId: input.userId,
    tenantId: input.tenantId,
    scopes: input.scopes.join(" "),
    createdAt: now,
    lastUsedAt: now,
    connectionExpiresAt: input.connectionExpiresAt,
  });
  return { id, refreshToken };
}

// A rotated token never outlives the connection it belongs to.
function accessTtlSeconds(connectionExpiresAtMillis: number, nowMillis: number): number {
  const remaining = Math.floor((connectionExpiresAtMillis - nowMillis) / 1000);
  return Math.min(ACCESS_TOKEN_TTL_SECONDS, Math.max(1, remaining));
}

function tokenResponse(
  accessToken: string,
  refreshToken: string,
  scopes: readonly string[],
  ttlSeconds: number,
): TokenResponse {
  return {
    access_token: accessToken,
    token_type: "Bearer",
    expires_in: ttlSeconds,
    ...(scopes.includes(OFFLINE_ACCESS_SCOPE) && { refresh_token: refreshToken }),
    scope: scopes.join(" "),
  };
}

export type CodeExchange = {
  readonly code: string;
  readonly codeVerifier: string;
  readonly clientId: string;
  readonly redirectUri?: string;
};

// The code is already spent when this runs; every reason here refuses it for good.
async function refusalOfClaimedCode(
  ctx: HandlerContext,
  row: Record<string, unknown>,
  input: CodeExchange,
): Promise<TokenOutcome | undefined> {
  const expiresAt = epochMillis(row["expiresAt"]);
  if (expiresAt === null || expiresAt <= ctx.tz.now().epochMilliseconds) {
    return fail("invalid_grant", "the authorization code has expired");
  }
  const isForeignRedirect =
    input.redirectUri !== undefined && text(row, "redirectUri") !== input.redirectUri;
  if (text(row, "clientId") !== input.clientId || isForeignRedirect) {
    return fail(
      "invalid_grant",
      "the authorization code was issued to a different client or redirect_uri",
    );
  }
  if (!verifierMatchesChallenge(input.codeVerifier, text(row, "codeChallenge"))) {
    return fail("invalid_grant", "code_verifier does not match the code_challenge");
  }
  // A consent that was running during a password or MFA change can commit its code after the revoker.
  const issuedAtMs = epochMillis(row["createdAt"]) ?? 0;
  if (await credentialsChangedSince(ctx.services.redis, text(row, "userId"), issuedAtMs)) {
    return fail("invalid_grant", "the authorization code was issued before a credential change");
  }
  return undefined;
}

export async function exchangeAuthorizationCode(
  ctx: HandlerContext,
  options: ResolvedOauthOptions,
  input: CodeExchange,
): Promise<TokenOutcome> {
  if (!isWellFormedCodeVerifier(input.codeVerifier)) {
    return fail("invalid_request", "code_verifier is malformed");
  }
  const db = crossTenantDb(ctx);
  const codeHash = hashOpaqueTokenSync(input.code);
  const rows = await selectMany(db, oauthCodeTable, { codeHash });
  const row = rows[0];
  if (!row) return fail("invalid_grant", "the authorization code is unknown or already used");
  if (isSet(row["usedAt"])) return rejectCodeReplay(ctx, options, row);
  // Consume first: of two parallel exchanges only one flips usedAt from null.
  const claimed = await updateMany(
    db,
    oauthCodeTable,
    { usedAt: ctx.tz.now() },
    { id: text(row, "id"), usedAt: null },
  );
  if (claimed.length === 0) {
    const [latest] = await selectMany(db, oauthCodeTable, { id: text(row, "id") });
    return rejectCodeReplay(ctx, options, latest ?? row);
  }

  const refusal = await refusalOfClaimedCode(ctx, row, input);
  if (refusal) return refusal;
  const grant = {
    userId: text(row, "userId"),
    tenantId: text(row, "tenantId"),
    scopes: scopesOf(row),
  };
  const issued = await options.mcpTokens.issue(ctx, {
    ...grant,
    scopes: accessTokenScopes(grant.scopes),
    ttlSeconds: ACCESS_TOKEN_TTL_SECONDS,
    label: options.clientLabelFor(input.clientId),
  });
  if (issued === null) {
    return fail("invalid_grant", "the connection could not be set up for this account");
  }
  await updateMany(db, oauthCodeTable, { patId: issued.tokenId }, { id: text(row, "id") });
  const connectionExpiresAt = grant.scopes.includes(OFFLINE_ACCESS_SCOPE)
    ? ctx.tz.now().add({ hours: options.connectionMaxDays * HOURS_PER_DAY })
    : issued.expiresAt;
  const { refreshToken } = await insertRefreshToken(ctx, {
    ...grant,
    clientId: input.clientId,
    patId: issued.tokenId,
    accessToken: issued.rawToken,
    connectionExpiresAt,
  });
  await recordConnectionGrant(ctx.dispatch, createSystemUser(grant.tenantId), {
    userId: grant.userId,
    clientId: input.clientId,
    scopes: grant.scopes,
    tokenId: issued.tokenId,
    connectionExpiresAt: connectionExpiresAt.toString(),
  });
  return {
    ok: true,
    response: tokenResponse(issued.rawToken, refreshToken, grant.scopes, ACCESS_TOKEN_TTL_SECONDS),
  };
}

// A code presented twice means it leaked: the connection the first exchange opened ends (RFC 6749
// section 4.1.2).
async function rejectCodeReplay(
  ctx: HandlerContext,
  options: ResolvedOauthOptions,
  row: Record<string, unknown>,
): Promise<TokenOutcome> {
  const patId = text(row, "patId");
  if (patId !== "") {
    await revokeConnection(
      ctx,
      options,
      { tenantId: text(row, "tenantId"), userId: text(row, "userId"), tokenId: patId },
      "reuse",
    );
  }
  return fail("invalid_grant", "the authorization code is unknown or already used");
}

// Ends the connection: every refresh token of the access token and the access token itself.
export async function revokeConnection(
  ctx: HandlerContext,
  options: ResolvedOauthOptions,
  ref: McpTokenRef,
  reason: ConnectionEndReason,
): Promise<void> {
  await endConnection(ctx.dispatch, createSystemUser(ref.tenantId), ref, reason);
  await options.mcpTokens.revoke(ctx, ref);
}

// Ends a connection from the app's own "connected apps" page: the access token stops working and
// the refresh records and the revoked token row are removed, not just marked, so nothing of the grant is left behind.
export async function disconnectConnection(
  ctx: HandlerContext,
  options: ResolvedOauthOptions,
  ref: McpTokenRef,
): Promise<number> {
  const db = requireSystemDb(ctx).scopedTo(ref.tenantId);
  // Lock order, same as revocation and rotation: refresh rows first, then the access token row.
  await endConnection(ctx.dispatch, createSystemUser(ref.tenantId), ref, "disconnected");
  await options.mcpTokens.revoke(ctx, ref);
  const deleted = await deleteMany(db, oauthRefreshTokenTable, {
    patId: ref.tokenId,
    tenantId: ref.tenantId,
    userId: ref.userId,
  });
  await options.mcpTokens.deleteEnded(ctx.dispatch, {
    tenantId: ref.tenantId,
    userId: ref.userId,
    tokenIds: [ref.tokenId],
  });
  return deleted;
}

export type RefreshExchange = { readonly refreshToken: string; readonly clientId: string };

export async function rotateRefreshToken(
  ctx: HandlerContext,
  options: ResolvedOauthOptions,
  input: RefreshExchange,
): Promise<TokenOutcome> {
  const db = crossTenantDb(ctx);
  const rows = await selectMany(db, oauthRefreshTokenTable, {
    tokenHash: hashOpaqueTokenSync(input.refreshToken),
  });
  const row = rows[0];
  if (!row) return fail("invalid_grant", "the refresh token is unknown");
  const ref = refFromRow(row);
  if (text(row, "clientId") !== input.clientId) {
    return fail("invalid_grant", "the refresh token was issued to a different client");
  }
  if (isSet(row["revokedAt"])) return fail("invalid_grant", "the refresh token has been revoked");
  if (isSet(row["usedAt"])) return redeemUsedToken(ctx, options, row);

  const lastUsedAt = epochMillis(row["lastUsedAt"]);
  const idleLimit = options.refreshIdleDays * HOURS_PER_DAY * MILLIS_PER_HOUR;
  if (lastUsedAt === null || ctx.tz.now().epochMilliseconds - lastUsedAt >= idleLimit) {
    await revokeConnection(ctx, options, ref, "inactive");
    return fail("invalid_grant", "the refresh token was not used for too long");
  }
  const claimed = await updateMany(
    db,
    oauthRefreshTokenTable,
    { usedAt: ctx.tz.now() },
    { id: text(row, "id"), usedAt: null, revokedAt: null },
  );
  if (claimed.length > 0) return issueSuccessor(ctx, options, row);
  return redeemCurrentState(ctx, options, row);
}

// Another request changed the row while this one waited for it.
async function redeemCurrentState(
  ctx: HandlerContext,
  options: ResolvedOauthOptions,
  row: Record<string, unknown>,
): Promise<TokenOutcome> {
  const [latest] = await selectMany(crossTenantDb(ctx), oauthRefreshTokenTable, {
    id: text(row, "id"),
  });
  if (!latest || isSet(latest["revokedAt"])) {
    return fail("invalid_grant", "the refresh token has been revoked");
  }
  return redeemUsedToken(ctx, options, latest);
}

// An already used token is honoured once more while its successor is unused and the rotation is
// recent: the response got lost, or two requests ran in parallel. Anything else is theft.
async function redeemUsedToken(
  ctx: HandlerContext,
  options: ResolvedOauthOptions,
  row: Record<string, unknown>,
): Promise<TokenOutcome> {
  const db = crossTenantDb(ctx);
  const rotatedAt = epochMillis(row["usedAt"]);
  const successorId = text(row, "successorId");
  const isWithinGrace =
    rotatedAt !== null &&
    successorId !== "" &&
    ctx.tz.now().epochMilliseconds - rotatedAt <= REFRESH_REUSE_GRACE_SECONDS * 1000;
  if (isWithinGrace) {
    // Locks this row, so parallel retries take turns.
    const locked = await updateMany(
      db,
      oauthRefreshTokenTable,
      { successorId },
      { id: text(row, "id"), successorId, revokedAt: null },
    );
    if (locked.length === 0) return redeemCurrentState(ctx, options, row);
    const superseded = await updateMany(
      db,
      oauthRefreshTokenTable,
      { usedAt: ctx.tz.now() },
      { id: successorId, usedAt: null, revokedAt: null },
    );
    if (superseded.length > 0) return issueSuccessor(ctx, options, row);
  }
  await revokeConnection(ctx, options, refFromRow(row), "reuse");
  return fail("invalid_grant", "the refresh token was already used");
}

// The caller has claimed the right to rotate `row`.
async function issueSuccessor(
  ctx: HandlerContext,
  options: ResolvedOauthOptions,
  row: Record<string, unknown>,
): Promise<TokenOutcome> {
  const ref = refFromRow(row);
  const nowMillis = ctx.tz.now().epochMilliseconds;
  const connectionExpiresAt = epochMillis(row["connectionExpiresAt"]);
  if (connectionExpiresAt === null || connectionExpiresAt <= nowMillis) {
    await revokeConnection(ctx, options, ref, "expired");
    return fail("invalid_grant", "the connection has reached its maximum lifetime");
  }
  const scopes = scopesOf(row);
  // Refuses a token revoked on the token page or a member who left the tenant; that ends the grant.
  const ttlSeconds = accessTtlSeconds(connectionExpiresAt, nowMillis);
  const rekeyed = await options.mcpTokens.rekey(ctx, ref, ttlSeconds);
  if (rekeyed === null) {
    await revokeConnection(ctx, options, ref, "disconnected");
    return fail("invalid_grant", "the access token of this connection is no longer valid");
  }
  const successor = await insertRefreshToken(ctx, {
    patId: ref.tokenId,
    accessToken: rekeyed.rawToken,
    clientId: text(row, "clientId"),
    userId: ref.userId,
    tenantId: ref.tenantId,
    scopes,
    connectionExpiresAt: Temporal.Instant.fromEpochMilliseconds(connectionExpiresAt),
  });
  await updateMany(
    crossTenantDb(ctx),
    oauthRefreshTokenTable,
    { successorId: successor.id },
    { id: text(row, "id") },
  );
  return {
    ok: true,
    response: tokenResponse(rekeyed.rawToken, successor.refreshToken, scopes, ttlSeconds),
  };
}

// RFC 7009: unknown tokens are not an error, the caller learns nothing either way.
export async function revokeToken(
  ctx: HandlerContext,
  options: ResolvedOauthOptions,
  rawToken: string,
  lookupTenantId: string,
): Promise<void> {
  const db = crossTenantDb(ctx);
  const tokenHash = hashOpaqueTokenSync(rawToken);
  const asRefresh = await selectMany(db, oauthRefreshTokenTable, { tokenHash });
  const asAccess = await selectMany(db, oauthRefreshTokenTable, {
    accessTokenHash: tokenHash,
    usedAt: null,
    revokedAt: null,
  });
  const connectionRow = asRefresh[0] ?? asAccess[0];
  if (connectionRow) {
    await revokeConnection(ctx, options, refFromRow(connectionRow), "disconnected");
    return;
  }
  const found = await options.mcpTokens.findByRawToken(ctx, lookupTenantId, rawToken);
  if (found !== null) {
    await revokeConnection(
      ctx,
      options,
      { tenantId: lookupTenantId, userId: found.userId, tokenId: found.tokenId },
      "disconnected",
    );
  }
}
