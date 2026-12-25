import {
  type FeatureRegistrar,
  type ProbeContext,
  type ProbeVerdict,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { fetchListing } from "../connections/catalog.ts";
import { PLATFORM_SLOTS, readPlatformKey } from "../connections/platform.ts";
import { listTenantConnections } from "../connections/resolver.ts";
import type { FEATURE_NAME } from "../foundation-options.ts";
import { CONNECTIONS_SCREEN_ID, PLATFORM_SCREEN_ID } from "../web.ts";
import { AI_PROBE_KEYS } from "./i18n.ts";
import { throwOnListingError } from "./listing-outcome.ts";
import { connectionCtxOf } from "./probe-connection-ctx.ts";

const SCREEN_PREFIX = "ai-foundation:screen:";

// Only the listing call runs here: nothing is stored, so a check leaves no event behind.
async function listingVerdict(
  ctx: ProbeContext,
  tenantId: string,
  connectionId: string,
): Promise<ProbeVerdict> {
  const listing = throwOnListingError(
    ctx,
    await fetchListing(connectionCtxOf(ctx), tenantId, connectionId),
  );
  return listing.status === "connected"
    ? {
        status: "ok",
        message: { key: AI_PROBE_KEYS.listed, params: { count: listing.models.length } },
      }
    : { status: "skipped", message: { key: AI_PROBE_KEYS.noListing } };
}

export function registerConnectionProbes(r: FeatureRegistrar<typeof FEATURE_NAME>): void {
  r.probe({
    name: "ai-connections",
    scope: "tenant",
    cost: "free",
    area: AI_PROBE_KEYS.area,
    label: AI_PROBE_KEYS.connectionsLabel,
    fixScreen: `${SCREEN_PREFIX}${CONNECTIONS_SCREEN_ID}`,
    targets: async (ctx) =>
      (await listTenantConnections(connectionCtxOf(ctx), ctx.tenantId)).map((row) => ({
        id: row.id,
        label: { key: AI_PROBE_KEYS.connection, params: { name: row.name } },
      })),
    run: async (ctx, target) => {
      if (target === undefined) throw new Error("ai-connections probe runs per connection");
      return listingVerdict(ctx, ctx.tenantId, target.id);
    },
  });

  r.probe({
    name: "ai-platform-connections",
    scope: "system",
    cost: "free",
    area: AI_PROBE_KEYS.area,
    label: AI_PROBE_KEYS.platformLabel,
    fixScreen: `${SCREEN_PREFIX}${PLATFORM_SCREEN_ID}`,
    targets: async (ctx) => {
      const connectionCtx = connectionCtxOf(ctx);
      const withKey = [];
      for (const slot of PLATFORM_SLOTS) {
        if ((await readPlatformKey(connectionCtx, slot)) !== undefined) withKey.push(slot);
      }
      return withKey.map((slot) => ({
        id: slot.id,
        label: { key: AI_PROBE_KEYS.platformConnection, params: { name: slot.name } },
      }));
    },
    run: async (ctx, target) => {
      if (target === undefined) throw new Error("ai-platform-connections probe runs per slot");
      return listingVerdict(ctx, SYSTEM_TENANT_ID, target.id);
    },
  });
}
