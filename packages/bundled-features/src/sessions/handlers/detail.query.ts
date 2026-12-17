import { fetchOne } from "@cosmicdrift/kumiko-framework/db";
import { access, defineQueryHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { decryptStoredPii } from "../../shared/index.ts";
import { USER_SESSION_SOURCE } from "../constants.ts";
import { userSessionTable } from "../schema/user-session.ts";
import { formatDeviceLabel, parsedDeviceSchema, parseUserAgent } from "../web/user-agent.ts";

// Admin single-session inspector — mirrors list.query's decrypt handling for
// the one-row case. ctx.db (TenantDb) applies tenant-scoping automatically.
const sessionRowSchema = z.object({
  id: z.string(),
  userId: z.string(),
  createdAt: z.unknown(),
  expiresAt: z.unknown(),
  revokedAt: z.unknown(),
  ip: z.string().nullable(),
  userAgent: z.string().nullable(),
  device: parsedDeviceSchema,
  deviceLabel: z.string().nullable(),
});

export const createDetailQuery = (adminRoles: readonly string[] = access.admin) =>
  defineQueryHandler({
    name: "user-session:detail",
    schema: z.object({ id: z.uuid() }),
    access: { roles: adminRoles },
    liveSources: [USER_SESSION_SOURCE],
    description:
      "Loads one session of the active tenant by its id with owner, timestamps and decrypted IP/user-agent; use it when an admin investigates a specific session found through the session list.",
    // Decrypted IP and user-agent.
    agent: { risk: "high" },
    outputSchema: sessionRowSchema.nullable(),
    handler: async (query, ctx) => {
      const row = await fetchOne<{
        id: string;
        userId: string;
        createdAt: unknown;
        expiresAt: unknown;
        revokedAt: unknown;
        ip: string | null;
        userAgent: string | null;
      }>(ctx.db, userSessionTable, { id: query.payload.id });
      if (!row) return null;
      const userAgent = row.userAgent
        ? await decryptStoredPii(row.userAgent, "userAgent", "sessions:detail")
        : row.userAgent;
      const device = parseUserAgent(userAgent);
      return {
        id: row.id,
        userId: row.userId,
        createdAt: row.createdAt,
        expiresAt: row.expiresAt,
        revokedAt: row.revokedAt,
        ip: row.ip ? await decryptStoredPii(row.ip, "ip", "sessions:detail") : row.ip,
        userAgent,
        device,
        deviceLabel: formatDeviceLabel(device),
      };
    },
  });
