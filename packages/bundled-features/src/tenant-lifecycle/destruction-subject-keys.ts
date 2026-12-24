import {
  configuredPiiSubjectKms,
  isRecordKeyedField,
  isSelfPiiField,
  type SubjectId,
  subjectIdToKey,
} from "@cosmicdrift/kumiko-framework/crypto";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { purgeSearchDocumentsAfterConsumerTurn } from "@cosmicdrift/kumiko-framework/search";
import { chunk } from "@cosmicdrift/kumiko-framework/utils";
import { entitiesOf } from "../shared/index.ts";
import {
  type TenantLifecycleStatus,
  tenantMembershipsTable,
  tenantTable,
} from "../tenant/index.ts";
import type { DestructionStageCtx, StageRunOutcome } from "./stages.ts";

const IRREVERSIBLY_DESTROYED_STATUSES: ReadonlySet<string> = new Set<TenantLifecycleStatus>([
  "destroying",
  "destroyed",
]);

// A user key outlives the tenant while the user still belongs to another live tenant:
// erasing it would tombstone the key and break every later PII write for that user.
async function userIdsWithoutOtherLiveTenant(
  ctx: DestructionStageCtx,
  userIds: readonly string[],
): Promise<readonly string[]> {
  // skip: no members, nothing to look up.
  if (userIds.length === 0) return [];
  const otherMemberships = (
    await selectMany<{ userId: string; tenantId: string }>(ctx.db, tenantMembershipsTable, {
      userId: { in: [...userIds] },
    })
  ).filter((membership) => membership.tenantId !== ctx.tenantId);
  // skip: every member belongs to this tenant only.
  if (otherMemberships.length === 0) return userIds;
  const otherTenants = await selectMany<{ id: string; status: string }>(ctx.db, tenantTable, {
    id: { in: [...new Set(otherMemberships.map((membership) => membership.tenantId))] },
  });
  // A tenant already destroying is past the point of return: two overlapping destructions with a
  // shared member must not each count the other as live, or the user key would never be erased.
  const liveTenantIds = new Set(
    otherTenants
      .filter((tenant) => !IRREVERSIBLY_DESTROYED_STATUSES.has(tenant.status))
      .map((tenant) => tenant.id),
  );
  const retainedUserIds = new Set(
    otherMemberships
      .filter((membership) => liveTenantIds.has(membership.tenantId))
      .map((membership) => membership.userId),
  );
  return userIds.filter((userId) => !retainedUserIds.has(userId));
}

const AGGREGATE_ID_CHUNK_SIZE = 1000;

// Self-PII fields of a tenant's entities sit under user:<rowId>, record-owned and whenAbsent "self"
// fields under record:<entity>:<rowId>. None of them is reachable through the tenant key or a member,
// yet their ciphertext stays in kumiko_events, so the keys have to go with the tenant.
async function selfAndRecordSubjectsOfTenant(
  ctx: DestructionStageCtx,
): Promise<{ users: readonly string[]; records: readonly SubjectId[] }> {
  const userIds = new Set<string>();
  const records: SubjectId[] = [];
  for (const feature of ctx.registry.features.values()) {
    for (const [entityName, entity] of entitiesOf(feature)) {
      const fields = Object.values(entity.fields);
      const selfUserKeyed = fields.some((field) => isSelfPiiField(field));
      const recordKeyed = fields.some((field) => isRecordKeyedField(field));
      if (!selfUserKeyed && !recordKeyed) continue;
      const created = await selectMany<{ aggregateId: string }>(
        ctx.db,
        eventsTable,
        { tenantId: ctx.tenantId, aggregateType: entityName, version: 1 },
        { fields: ["aggregateId"] },
      );
      for (const { aggregateId } of created) {
        if (selfUserKeyed) userIds.add(aggregateId);
        if (recordKeyed) {
          records.push({ kind: "record", entity: entityName, id: aggregateId });
        }
      }
    }
  }
  return { users: [...userIds], records };
}

async function userIdsWithoutOtherLiveTenantChunked(
  ctx: DestructionStageCtx,
  userIds: readonly string[],
): Promise<readonly string[]> {
  const erasable: string[] = [];
  for (const batch of chunk(userIds, AGGREGATE_ID_CHUNK_SIZE)) {
    erasable.push(...(await userIdsWithoutOtherLiveTenant(ctx, batch)));
  }
  return erasable;
}

export async function eraseSubjectKeys(ctx: DestructionStageCtx): Promise<StageRunOutcome> {
  const kms = configuredPiiSubjectKms();
  if (!kms) {
    ctx.log?.("[tenant-lifecycle] subject-keys stage skipped: no KMS adapter configured");
    // skip: KMS optional — apps without crypto-shredding still run other destroy stages
    return { done: true, processed: 0 };
  }
  const memberships = await selectMany<{ userId: string }>(ctx.db, tenantMembershipsTable, {
    tenantId: ctx.tenantId,
  });
  const tenantRecordSubject: SubjectId = { kind: "record", entity: "tenant", id: ctx.tenantId };
  const owned = await selfAndRecordSubjectsOfTenant(ctx);
  const userIds = new Set(
    await userIdsWithoutOtherLiveTenantChunked(ctx, [
      ...new Set([...memberships.map((m) => m.userId), ...owned.users]),
    ]),
  );
  const subjects: SubjectId[] = [
    { kind: "tenant", tenantId: ctx.tenantId },
    tenantRecordSubject,
    ...[...userIds].map((userId) => ({ kind: "user" as const, userId })),
    ...owned.records,
  ];
  for (const subject of subjects) {
    await kms.eraseKey(subject, {
      requestId: `tenant-lifecycle:destroy:${ctx.tenantId}`,
      eraseReason: "tenant-destroy stage subject-keys",
    });
  }
  if (ctx.searchAdapter) {
    await purgeSearchDocumentsAfterConsumerTurn(
      ctx.db,
      ctx.registry.features,
      ctx.searchAdapter,
      subjectIdToKey(tenantRecordSubject),
      tenantRecordSubject,
    );
  }
  return { done: true, processed: 0 };
}
