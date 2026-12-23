import type {
  ExecutorCreateOptions,
  ExecutorSaveContext,
} from "@cosmicdrift/kumiko-types/event-store-executor-types";
import type { TenantDb } from "@cosmicdrift/kumiko-types/tenant-db-types";
import type { ZodType } from "zod";
import { buildInsertSchema } from "../engine/schema-builder.ts";
import type { SessionUser, TenantId } from "../engine/types/index.ts";
import type { WriteFailure } from "../errors/index.ts";
import { resolveFileHandles } from "../files/resolve-file-handles.ts";
import { generateId } from "../utils/index.ts";
import { flattenCompoundTypes } from "./compound-types.ts";
import type { DbRow } from "./connection.ts";
import { type ExecutorContext, entityEventName } from "./event-store-executor-context.ts";
import type {
  AppendedEvent,
  EventWriteSteps,
  WriteRunner,
} from "./event-store-executor-write-append.ts";
import { createWriteGuards } from "./event-store-executor-write-guards.ts";
import type { PreparedCreate } from "./event-store-executor-write-many.ts";
import type { RowChecks } from "./event-store-executor-write-row-checks.ts";
import {
  fieldStateFailure,
  projectEntityEvent,
  runPreSave,
} from "./event-store-executor-write-steps.ts";
import { createOwnershipFailure } from "./write-ownership-failures.ts";

export function createCreateSteps(
  ctx: ExecutorContext,
  events: EventWriteSteps,
  checks: RowChecks,
) {
  const {
    entity,
    entityName,
    streamTenantFor,
    streamTenantCreateFailure,
    encryptForStorage,
    applyDefaults,
    stripSensitive,
  } = ctx;
  const {
    assertTenantAllowedOnGlobalEntity,
    assertTenantKeyStaysInStreamTenant,
    assertOnlyEntityColumns,
    fieldApprovalFailure,
  } = createWriteGuards(ctx);
  let insertSchema: ZodType | undefined;
  const createOutputSchema = () => (insertSchema ??= buildInsertSchema(entity));

  function createTenantFailure(
    payload: Record<string, unknown>,
    user: SessionUser,
    db: TenantDb,
    streamTenantId: TenantId | undefined,
  ): WriteFailure | undefined {
    assertTenantAllowedOnGlobalEntity("create", "payload.tenantId", payload["tenantId"]);
    assertTenantKeyStaysInStreamTenant(
      "create",
      "payload.tenantId",
      payload["tenantId"],
      [streamTenantFor(user, streamTenantId), user.tenantId, db.tenantId],
      user,
      db,
    );
    return streamTenantCreateFailure(db, payload, streamTenantId);
  }

  async function resolveCreateData(
    payload: Record<string, unknown>,
    user: SessionUser,
    db: TenantDb,
    options: ExecutorCreateOptions | undefined,
  ) {
    const { id: _id, ...payloadWithHandles } = payload;
    const handles = await resolveFileHandles(entity, entityName, payloadWithHandles, db, user);
    if ("failure" in handles) return handles;
    const preSaveResult = await runPreSave(
      options?.preSave,
      applyDefaults(handles.values),
      {},
      true,
      entityName,
      "create",
      createOutputSchema,
    );
    if ("failure" in preSaveResult) return preSaveResult;
    return {
      data: preSaveResult.data,
      payloadWithoutId: handles.values,
      claimedFileRefIds: handles.claimedFileRefIds,
    };
  }

  async function createDeniedFailure(
    { data, payloadWithoutId }: { data: DbRow; payloadWithoutId: DbRow },
    user: SessionUser,
    db: TenantDb,
    options: ExecutorCreateOptions | undefined,
  ): Promise<WriteFailure | undefined> {
    checks.assertFieldWritesAllowed(db, "create", data);
    const approvalRequired = fieldApprovalFailure(user, data, undefined);
    if (approvalRequired) return approvalRequired;
    const streamTenantId = options?.streamTenantId;
    const writeAccess = await checks.resolveWriteAccess(
      user,
      streamTenantId,
      db,
      [data],
      options?.parentVisibility,
    );
    const ownershipDenied = createOwnershipFailure({
      writeAccess,
      entity,
      entityName,
      user,
      streamTenantId,
      payloadWithoutId,
      data,
      applyDefaults,
    });
    return ownershipDenied || fieldStateFailure(entity.fields, data);
  }

  async function prepareCreate(
    submittedPayload: Record<string, unknown>,
    user: SessionUser,
    db: TenantDb,
    options: ExecutorCreateOptions | undefined,
  ): Promise<WriteFailure | PreparedCreate> {
    const payload = assertOnlyEntityColumns("create", submittedPayload);
    const streamTenantId = options?.streamTenantId;
    const tenantFailure = createTenantFailure(payload, user, db, streamTenantId);
    if (tenantFailure) return tenantFailure;
    // An explicit id in the payload is respected (seed pattern, SCIM import).
    const submittedId = payload["id"];
    const aggregateId = typeof submittedId === "string" ? submittedId : generateId();
    const resolved = await resolveCreateData(payload, user, db, options);
    if ("failure" in resolved) return resolved.failure;
    const { data } = resolved;
    const denied = await createDeniedFailure(resolved, user, db, options);
    if (denied) return denied;

    const flatCreateData = flattenCompoundTypes(data, entity);
    // subjectSource carries the freshly minted aggregateId: the create payload has no id
    // column, but a pii:true self-subject resolves from it.
    const flatData = await encryptForStorage(flatCreateData, user, {
      subjectSource: { ...flatCreateData, id: aggregateId },
      keyTenantId: streamTenantId,
    });
    const streamTenant = streamTenantFor(user, streamTenantId);
    return {
      aggregateId,
      streamTenantId,
      streamTenant,
      data,
      flatCreateData,
      claimedFileRefIds: resolved.claimedFileRefIds,
      toAppend: events.entityEvent(user, {
        aggregateId,
        tenantId: streamTenant,
        expectedVersion: 0,
        type: entityEventName(entityName, "created"),
        payload: flatData,
      }),
    };
  }

  async function finishCreate(
    db: TenantDb,
    runner: WriteRunner,
    prepared: PreparedCreate,
    event: AppendedEvent,
    row: DbRow,
  ): Promise<ExecutorSaveContext> {
    const projection = await events.readProjectedRow(row);
    // The persisted event carries ciphertext by design and is what projections see (live equals
    // rebuild); the caller-facing echo for hooks and the response is plaintext like every other field.
    const echoEvent = { ...event, payload: stripSensitive(prepared.flatCreateData) };
    await projectEntityEvent(db, runner, event, echoEvent);
    return {
      kind: "save",
      id: prepared.aggregateId,
      data: projection,
      changes: prepared.data,
      previous: {},
      isNew: true,
      entityName,
      event: echoEvent,
      claimedFileRefIds: prepared.claimedFileRefIds,
    };
  }

  return { prepareCreate, finishCreate };
}
