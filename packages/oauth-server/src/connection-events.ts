import type { CredentialRevoker } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import { updateMany } from "@cosmicdrift/kumiko-framework/db";
import {
  defineWriteHandler,
  type HandlerContext,
  type SessionUser,
  SYSTEM_ROLE,
} from "@cosmicdrift/kumiko-framework/engine";
import { appendDomainEventCore } from "@cosmicdrift/kumiko-framework/pipeline";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { v5 as uuidv5 } from "uuid";
import * as z from "zod";
import {
  CONNECTION_AGGREGATE_TYPE,
  CONNECTION_ENDED_EVENT_QN,
  CONNECTION_GRANTED_EVENT_QN,
  OAUTH_FEATURE,
  OauthHandlers,
} from "./constants.ts";
import { oauthCodeTable, oauthRefreshTokenTable } from "./schema.ts";
import type { McpTokenPort, McpTokenRef } from "./token-port.ts";

export const connectionGrantedSchema = z.object({
  userId: z.string().min(1),
  clientId: z.string().min(1),
  scopes: z.array(z.string()),
  tokenId: z.string().min(1),
  connectionExpiresAt: z.string(),
});

export const connectionEndedSchema = z.object({
  userId: z.string().min(1),
  tokenId: z.string().min(1),
  reason: z.enum(["disconnected", "reuse", "expired", "inactive", "credentials_revoked"]),
});

export type ConnectionGrant = z.infer<typeof connectionGrantedSchema>;
export type ConnectionEndReason = z.infer<typeof connectionEndedSchema>["reason"];

const CONNECTION_STREAM_NAMESPACE = "6f0d2a4e-8b1c-4f7a-9c35-2e9d1b7a40c6";

// The event store keys streams by aggregate id alone, and the token feature writes its own stream
// under the token id. A rekey keeps the token id, so it names the connection for its whole life.
export function connectionStreamId(tokenId: string): string {
  return uuidv5(tokenId, CONNECTION_STREAM_NAMESPACE);
}

// Connections opened before these events existed have no stream yet, so no version can be expected.
const END_APPEND_REASON =
  "ending is claimed by revoking the live refresh rows in the same transaction, so it is appended once";

export function requireSystemDb(ctx: HandlerContext) {
  if (ctx.systemDb === undefined) throw new Error("oauth-server needs r.systemScope() handlers");
  return ctx.systemDb;
}

export function scopesOf(row: Record<string, unknown>): string[] {
  return String(row["scopes"] ?? "")
    .split(" ")
    .filter((scope) => scope !== "");
}

type Dispatcher = Pick<HandlerContext["dispatch"], "writeAs">;

// Both run as the connection's tenant, because the events belong to it and the token endpoint
// itself runs in the anonymous one.
async function dispatchOrThrow(
  dispatch: Dispatcher,
  user: SessionUser,
  handler: string,
  payload: unknown,
): Promise<void> {
  const result = await dispatch.writeAs(user, handler, payload);
  if (!result.isSuccess) {
    throw new Error(`${handler} failed: ${result.error.code} ${result.error.message}`);
  }
}

export async function recordConnectionGrant(
  dispatch: Dispatcher,
  tenantUser: SessionUser,
  grant: ConnectionGrant,
): Promise<void> {
  await dispatchOrThrow(dispatch, tenantUser, OauthHandlers.recordConnectionGrant, grant);
}

/** Revokes the refresh rows of a connection and records its end, once. */
export async function endConnection(
  dispatch: Dispatcher,
  tenantUser: SessionUser,
  ref: McpTokenRef,
  reason: ConnectionEndReason,
): Promise<void> {
  await dispatchOrThrow(dispatch, tenantUser, OauthHandlers.endConnection, {
    tokenId: ref.tokenId,
    userId: ref.userId,
    reason,
  });
}

// Under READ COMMITTED an update that waited for a running rotation does not see the successor row
// that rotation inserted; a further statement does. Left live, the successor would end the
// connection a second time.
async function updateUntilNoRowMatches<Row>(
  update: () => Promise<readonly Row[]>,
): Promise<readonly Row[]> {
  const updated: Row[] = [];
  for (;;) {
    const rows = await update();
    if (rows.length === 0) return updated;
    updated.push(...rows);
  }
}

export function createRecordConnectionGrantHandler() {
  return defineWriteHandler({
    name: "record-connection-grant",
    schema: connectionGrantedSchema,
    access: { roles: [SYSTEM_ROLE] },
    dispatchOnly: true,
    systemScope: true,
    agent: { expose: false },
    description:
      "Records in the event log that an OAuth client was connected to an account. Dispatched by the token endpoint when it redeems an authorization code.",
    handler: async (event, ctx) => {
      await ctx.events.unsafeAppend({
        aggregateId: connectionStreamId(event.payload.tokenId),
        aggregateType: CONNECTION_AGGREGATE_TYPE,
        type: CONNECTION_GRANTED_EVENT_QN,
        payload: event.payload,
        expectedVersion: 0,
      });
      return { isSuccess: true, data: { recorded: true } };
    },
  });
}

export function createEndConnectionHandler() {
  return defineWriteHandler({
    name: "end-connection",
    schema: connectionEndedSchema,
    access: { roles: [SYSTEM_ROLE] },
    dispatchOnly: true,
    systemScope: true,
    agent: { expose: false },
    description:
      "Revokes the refresh records of one OAuth connection and records why it ended. Dispatched by the token endpoint, the disconnect handlers and the cleanup job. Deleting an account or a tenant removes the records without a connection-ended event.",
    handler: async (event, ctx) => {
      const { tokenId, userId } = event.payload;
      const { tenantId } = event.user;
      const db = requireSystemDb(ctx).scopedTo(tenantId);
      const revoked = await updateUntilNoRowMatches(() =>
        updateMany(
          db,
          oauthRefreshTokenTable,
          { revokedAt: ctx.tz.now() },
          { patId: tokenId, userId, tenantId, revokedAt: null },
        ),
      );
      if (revoked.length > 0) {
        await ctx.events.unsafeAppend({
          aggregateId: connectionStreamId(tokenId),
          aggregateType: CONNECTION_AGGREGATE_TYPE,
          type: CONNECTION_ENDED_EVENT_QN,
          payload: event.payload,
          blindAppendReason: END_APPEND_REASON,
        });
      }
      return { isSuccess: true, data: { ended: revoked.length > 0 } };
    },
  });
}

// Password and MFA changes: an open code must not become a new connection afterwards.
export function createConnectionCredentialRevoker(mcpTokens: McpTokenPort): CredentialRevoker {
  return {
    revokeAllForUser: async (runner, userId, { registry }) => {
      const now = Temporal.Now.instant();
      // Codes first: an exchange running right now holds its code row, so this waits for it and the
      // statements below see the refresh records and the access token it wrote.
      const codes = await updateMany(
        runner,
        oauthCodeTable,
        { usedAt: now },
        { userId, usedAt: null },
      );
      const rows = await updateUntilNoRowMatches(() =>
        updateMany<{ patId: string; tenantId: string }>(
          runner,
          oauthRefreshTokenTable,
          { revokedAt: now },
          { userId, revokedAt: null },
        ),
      );
      // Again after the token feature's own revoker: that one may have run before the exchange
      // committed its access token.
      await mcpTokens.revokeAllForUser(registry, runner, userId);
      const connections = new Map(rows.map((row) => [row.patId, row.tenantId]));
      for (const [tokenId, tenantId] of connections) {
        await appendDomainEventCore(
          {
            registry,
            db: runner,
            tenantId,
            userId,
            callSiteLabel: "oauth.revokeAllForUser",
            callerFeature: OAUTH_FEATURE,
          },
          {
            aggregateId: connectionStreamId(tokenId),
            aggregateType: CONNECTION_AGGREGATE_TYPE,
            type: CONNECTION_ENDED_EVENT_QN,
            payload: { userId, tokenId, reason: "credentials_revoked" },
            blindAppendReason: END_APPEND_REASON,
          },
        );
      }
      return codes.length + connections.size;
    },
  };
}
