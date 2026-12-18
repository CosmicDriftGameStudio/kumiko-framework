import { selectMany, type WhereObject } from "@cosmicdrift/kumiko-framework/db";
import { defineQueryHandler, SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { redactPiiCiphertext } from "../../shared/index.ts";
import { tenantMembershipsTable } from "../../tenant/index.ts";

// GDPR Art. 15 self-disclosure: users may read only their own audit log.
// `createdBy = ctx.user.id` is hard-coded to prevent cross-user snooping;
// no `tenantId` filter is applied because the user is entitled to an
// account-wide view across all tenants, as in the forget path. Payloads are
// only returned for tenants the user is still a member of.
const MAX_LIMIT = 100;

const MY_AUDIT_LOG_REASON =
  "reads the caller's own events across all tenant memberships, bounded by createdBy = caller";

export const myAuditLogQuery = defineQueryHandler({
  name: "my-audit-log",
  schema: z
    .object({
      before: z.string().regex(/^\d+$/, "cursor must be a positive integer").optional(),
      limit: z.number().int().min(1).max(MAX_LIMIT).default(50),
      aggregateType: z.string().optional(),
      eventType: z.string().optional(),
      from: z.iso.datetime().optional(),
      to: z.iso.datetime().optional(),
    })
    .refine((v) => !v.from || !v.to || v.from <= v.to, {
      message: "`from` must be less than or equal to `to`",
      path: ["from"],
    }),
  access: {
    openToAll: {
      reason:
        "each signed-in user reads only their own event-store history for the GDPR " +
        "Art. 15 self-disclosure; the query hard-codes createdBy = caller and can never " +
        "read another user's history",
    },
  },
  description:
    "Returns the calling user's own event-store entries across all their tenant memberships, paged and filterable by aggregate type, event type and time range, for the GDPR Art. 15 self-disclosure; it can never read another user's history.",
  escapeHatch: {
    grants: ["unsafeRaw"],
    reason: MY_AUDIT_LOG_REASON,
  },
  handler: async (query, ctx) => {
    const p = query.payload;

    const where: WhereObject = { createdBy: query.user.id };
    if (p.aggregateType) where["aggregateType"] = p.aggregateType;
    if (p.eventType) where["type"] = p.eventType;
    if (p.from || p.to) {
      const range: { gte?: unknown; lte?: unknown } = {};
      if (p.from) range.gte = Temporal.Instant.from(p.from);
      if (p.to) range.lte = Temporal.Instant.from(p.to);
      where["createdAt"] = range;
    }
    if (p.before) where["id"] = { lt: BigInt(p.before) };

    const rows = await selectMany<{
      id: bigint;
      tenantId: string;
      aggregateId: string;
      aggregateType: string;
      version: number;
      type: string;
      payload: Record<string, unknown>;
      createdAt: unknown;
    }>(ctx.db.unsafeRawAllTenants(), eventsTable, where, {
      orderBy: { col: "id", direction: "desc" },
      limit: p.limit,
    });

    // The payload of an event can hold business data of its tenant (previous states of other
    // people, settings), which a user who left that tenant must no longer read. For former
    // tenants only type and time stay visible. On the system tenant, where nobody is a member, only
    // the user's own account aggregate stays readable: other tenant-agnostic aggregates the user once
    // changed (as a former SystemAdmin) belong to someone else.
    const activeTenantIds = new Set<string>([
      ...(
        await selectMany<{ tenantId: string }>(
          ctx.db.unsafeRawAllTenants(),
          tenantMembershipsTable,
          {
            userId: query.user.id,
          },
        )
      ).map((membership) => membership.tenantId),
    ]);

    const isReadable = (r: { tenantId: string; aggregateId: string }): boolean =>
      activeTenantIds.has(r.tenantId) ||
      (r.tenantId === SYSTEM_TENANT_ID && r.aggregateId === query.user.id);

    const serialised = rows.map((r) =>
      isReadable(r)
        ? {
            id: String(r["id"]),
            aggregateId: r["aggregateId"],
            aggregateType: r["aggregateType"],
            version: r["version"],
            type: r["type"],
            payload: redactPiiCiphertext(r["payload"]),
            createdAt: r["createdAt"],
          }
        : {
            id: String(r["id"]),
            aggregateId: null,
            aggregateType: r["aggregateType"],
            version: null,
            type: r["type"],
            payload: null,
            createdAt: r["createdAt"],
          },
    );
    const last = serialised[serialised.length - 1];
    return {
      rows: serialised,
      nextBefore: serialised.length === p.limit && last ? last["id"] : null,
    };
  },
});
