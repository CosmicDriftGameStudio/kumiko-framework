import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { definePagedQueryHandler } from "@cosmicdrift/kumiko-framework/engine";
import { mapWithConcurrency } from "@cosmicdrift/kumiko-framework/utils";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { decryptStoredPii, KMS_POOL_CONCURRENCY } from "../../shared/index.ts";
import { readableIp } from "../readable-ip.ts";
import { userSessionTable } from "../schema/user-session.ts";
import {
  formatDeviceLabel,
  parsedDeviceSchema,
  parseUserAgent,
  USER_AGENT_OPERATING_SYSTEMS,
} from "../web/user-agent.ts";

// The phone list shows this i18n key as the row's second mark; null on every other row.
const SESSION_MINE_THIS_DEVICE_KEY = "sessions.mine.current.thisDevice";

// "My live sessions" — the backing data for a devices/sessions UI. Returns
// ONLY the current user's own, currently-live sessions, ordered by most-
// recently-used first. Revoked and expired rows excluded. Paged
// envelope so the self-service projectionList screen can bind to it; a user's
// live-session count is small, so there is a single page (nextCursor null).
export const mineQuery = definePagedQueryHandler({
  name: "user-session:mine",
  schema: z.object({}),
  access: {
    openToAll: {
      reason:
        "each signed-in user lists only their own live sessions; the query filters " +
        "userSessionTable by the caller's own userId",
    },
  },
  description:
    "Lists the calling user's own still-live sessions, newest first, each flagged whether it is the one making the request; use it to show a user their signed-in devices.",
  outputSchema: z.object({
    rows: z.array(
      z.object({
        id: z.string(),
        createdAt: z.unknown(),
        expiresAt: z.unknown(),
        lastSeenAt: z.unknown(),
        ip: z.string().nullable(),
        userAgent: z.string().nullable(),
        device: parsedDeviceSchema,
        deviceLabel: z.string().nullable(),
        os: z.enum(USER_AGENT_OPERATING_SYSTEMS).nullable(),
        current: z.boolean(),
        thisDevice: z.string().nullable(),
      }),
    ),
    nextCursor: z.string().nullable(),
  }),
  handler: async (query, ctx) => {
    const rows = await selectMany<{
      id: string;
      createdAt: unknown;
      expiresAt: unknown;
      lastSeenAt: unknown;
      ip: string | null;
      userAgent: string | null;
    }>(
      ctx.db,
      userSessionTable,
      { userId: query.user.id, revokedAt: null, expiresAt: { gt: Temporal.Now.instant() } },
      {
        orderBy: { col: "createdAt", direction: "desc" },
      },
    );
    const currentSid = query.user.sid;
    const decryptedRows = await mapWithConcurrency(rows, KMS_POOL_CONCURRENCY, async (r) => {
      const userAgent = r.userAgent
        ? await decryptStoredPii(r.userAgent, "userAgent", "sessions:mine")
        : r.userAgent;
      const device = parseUserAgent(userAgent);
      return {
        id: r.id,
        createdAt: r.createdAt,
        expiresAt: r.expiresAt,
        lastSeenAt: r.lastSeenAt,
        ip: r.ip ? readableIp(await decryptStoredPii(r.ip, "ip", "sessions:mine")) : r.ip,
        userAgent,
        device,
        deviceLabel: formatDeviceLabel(device),
        os: device?.os ?? null,
        current: currentSid === r.id,
        thisDevice: currentSid === r.id ? SESSION_MINE_THIS_DEVICE_KEY : null,
      };
    });
    return { rows: decryptedRows, nextCursor: null };
  },
});
