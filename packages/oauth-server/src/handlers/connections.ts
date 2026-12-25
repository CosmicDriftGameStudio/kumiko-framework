import { refuseTokenSession } from "@cosmicdrift/kumiko-bundled-features/shared/refuse-token-session";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  defineQueryHandler,
  defineWriteHandler,
  type HandlerContext,
  type SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import { failNotFound } from "@cosmicdrift/kumiko-framework/errors";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { requireSystemDb } from "../connection-events.ts";
import { HOURS_PER_DAY, MILLIS_PER_HOUR } from "../constants.ts";
import { clientHostOf, type ResolvedOauthOptions } from "../options.ts";
import { oauthRefreshTokenTable } from "../schema.ts";
import { disconnectConnection } from "../token-flow.ts";

const MINE_RATE_LIMIT = { per: "ip+handler", limit: 60, windowSeconds: 60 } as const;
const CONNECTION_ENTITY = "oauth-connection";

export type MyConnection = {
  readonly patId: string;
  readonly label: string;
  readonly clientHost: string;
  readonly createdAt: string;
  readonly lastUsedAt: string;
  readonly expiresAt: string;
};

type Row = Record<string, unknown>;

function ownRows(ctx: HandlerContext, user: SessionUser) {
  return requireSystemDb(ctx).scopedTo(user.tenantId);
}

function instantOf(value: unknown): Temporal.Instant | null {
  return value instanceof Temporal.Instant ? value : null;
}

function earliest(a: Temporal.Instant | null, b: Temporal.Instant | null) {
  if (a === null || b === null) return a ?? b;
  return Temporal.Instant.compare(a, b) <= 0 ? a : b;
}

function latest(a: Temporal.Instant | null, b: Temporal.Instant | null) {
  if (a === null || b === null) return a ?? b;
  return Temporal.Instant.compare(a, b) >= 0 ? a : b;
}

type Candidate = {
  readonly connection: MyConnection;
  readonly connectionEndsAt: Temporal.Instant | null;
  readonly lastUsedAt: Temporal.Instant | null;
};

// A rotation adds a refresh row per use, so one connection (one patId) has several rows: it began
// with the oldest, was last used with the newest and ends where its first sign-in fixed it.
function candidatesOf(rows: readonly Row[], options: ResolvedOauthOptions): Candidate[] {
  const byPat = new Map<
    string,
    { created: Temporal.Instant | null; used: Temporal.Instant | null; row: Row }
  >();
  for (const row of rows) {
    const patId = String(row["patId"]);
    const seen = byPat.get(patId);
    byPat.set(patId, {
      created: earliest(seen?.created ?? null, instantOf(row["createdAt"])),
      used: latest(seen?.used ?? null, instantOf(row["lastUsedAt"])),
      row,
    });
  }
  return [...byPat.entries()].map(([patId, { created, used, row }]) => {
    const clientId = String(row["clientId"]);
    const connectionEndsAt = instantOf(row["connectionExpiresAt"]);
    return {
      connection: {
        patId,
        label: options.clientLabelFor(clientId),
        clientHost: clientHostOf(clientId),
        createdAt: String(created ?? ""),
        lastUsedAt: String(used ?? ""),
        expiresAt: String(connectionEndsAt ?? ""),
      },
      connectionEndsAt,
      lastUsedAt: used,
    };
  });
}

// A connection lives until its stored end (the daily access token without offline_access, the
// maximum lifetime with it) unless it sat idle for too long; a daily access token that expired
// earlier does not end a connection that can still refresh.
function isLiving(candidate: Candidate, options: ResolvedOauthOptions, now: Temporal.Instant) {
  const { connectionEndsAt, lastUsedAt } = candidate;
  if (connectionEndsAt === null || lastUsedAt === null) return false;
  const idleLimitMillis = options.refreshIdleDays * HOURS_PER_DAY * MILLIS_PER_HOUR;
  return (
    Temporal.Instant.compare(connectionEndsAt, now) > 0 &&
    now.epochMilliseconds - lastUsedAt.epochMilliseconds < idleLimitMillis
  );
}

export function createMyConnectionsQuery(options: ResolvedOauthOptions) {
  return defineQueryHandler({
    name: "my-connections",
    schema: z.object({}),
    access: {
      openToAll: {
        reason:
          "each signed-in user lists only their own OAuth connections; rows are filtered by the caller's tenant and user id",
      },
    },
    systemScope: true,
    agent: { expose: false },
    description:
      "Lists the caller's own connected apps (such as Claude): connection id, label, host of the client, connected since, last used, expiry. Never returns a token.",
    handler: async (query, ctx) => {
      refuseTokenSession(query.user);
      const rows = await selectMany<Row>(ownRows(ctx, query.user), oauthRefreshTokenTable, {
        userId: query.user.id,
        revokedAt: null,
      });
      const now = ctx.tz.now();
      const candidates = candidatesOf(rows, options);
      const living = candidates.filter((candidate) => isLiving(candidate, options, now));
      const unrevoked = await options.mcpTokens.unrevokedIds(ctx, {
        tenantId: query.user.tenantId,
        userId: query.user.id,
        tokenIds: living.map((candidate) => candidate.connection.patId),
      });
      const active: MyConnection[] = living
        .filter((candidate) => unrevoked.has(candidate.connection.patId))
        .map((candidate) => candidate.connection);
      return { rows: active };
    },
  });
}

export function createDisconnectMineHandler(options: ResolvedOauthOptions) {
  return defineWriteHandler({
    name: "disconnect-mine",
    schema: z.object({ patId: z.string().min(1).max(36) }),
    access: {
      openToAll: {
        reason:
          "each signed-in user ends only their own connections; the connection is looked up by the caller's user id and session tenant",
      },
    },
    systemScope: true,
    rateLimit: MINE_RATE_LIMIT,
    agent: { expose: false },
    description:
      "Ends one of the caller's own connected apps: its access token stops at once and every refresh record of the connection is deleted. An id that is not the caller's answers not found.",
    handler: async (event, ctx) => {
      refuseTokenSession(event.user);
      const owned = await selectMany<Row>(ownRows(ctx, event.user), oauthRefreshTokenTable, {
        patId: event.payload.patId,
        userId: event.user.id,
      });
      if (owned.length === 0) return failNotFound(CONNECTION_ENTITY, event.payload.patId);
      const removedRefreshTokens = await disconnectConnection(ctx, options, {
        tenantId: event.user.tenantId,
        userId: event.user.id,
        tokenId: event.payload.patId,
      });
      return { isSuccess: true, data: { disconnected: true, removedRefreshTokens } };
    },
  });
}
