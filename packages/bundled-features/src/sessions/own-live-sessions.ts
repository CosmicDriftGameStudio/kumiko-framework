import { selectMany, type TenantDb } from "@cosmicdrift/kumiko-framework/db";
import { mapWithConcurrency } from "@cosmicdrift/kumiko-framework/utils";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { decryptStoredPii, KMS_POOL_CONCURRENCY } from "../shared/index.ts";
import { userSessionTable } from "./schema/user-session.ts";
import { formatDeviceLabel, type ParsedDevice, parseUserAgent } from "./web/user-agent.ts";

export type OwnLiveSession = {
  readonly id: string;
  readonly tenantId: string;
  readonly createdAt: unknown;
  readonly expiresAt: unknown;
  readonly signedInAt: unknown;
  readonly lastSeenAt: unknown;
  readonly userAgent: string | null;
  readonly device: ParsedDevice;
  readonly deviceLabel: string | null;
};

type SessionRow = {
  readonly id: string;
  readonly tenantId: string;
  readonly createdAt: unknown;
  readonly expiresAt: unknown;
  readonly signedInAt: unknown;
  readonly lastSeenAt: unknown;
  readonly userAgent: string | null;
};

// The one place that answers "which sessions does this person have": always keyed by the caller's
// own userId, never an input. The IP stays out on purpose; callers that need it read the table.
export async function ownLiveSessions(
  db: TenantDb,
  userId: string,
  decryptContext: string,
): Promise<readonly OwnLiveSession[]> {
  const rows = await selectMany<SessionRow>(
    db,
    userSessionTable,
    { userId, revokedAt: null, expiresAt: { gt: Temporal.Now.instant() } },
    { orderBy: { col: "createdAt", direction: "desc" } },
  );
  return mapWithConcurrency(rows, KMS_POOL_CONCURRENCY, async (row) => {
    const userAgent = row.userAgent
      ? await decryptStoredPii(row.userAgent, "userAgent", decryptContext)
      : row.userAgent;
    const device = parseUserAgent(userAgent);
    return {
      id: row.id,
      tenantId: row.tenantId,
      createdAt: row.createdAt,
      expiresAt: row.expiresAt,
      signedInAt: row.signedInAt,
      lastSeenAt: row.lastSeenAt,
      userAgent,
      device,
      deviceLabel: formatDeviceLabel(device),
    };
  });
}

// A React Native app sends the HTTP stack of its platform and no browser name; see the pattern list in user-agent.ts.
export function isNativeAppSession(session: Pick<OwnLiveSession, "device">): boolean {
  const { device } = session;
  return (
    device !== null && device.browser === null && (device.os === "iOS" || device.os === "Android")
  );
}
