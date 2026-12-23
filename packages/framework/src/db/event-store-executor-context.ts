import type { ParentVisibilityOption } from "@cosmicdrift/kumiko-types/event-store-executor-types";
import type { EntityDefinition } from "@cosmicdrift/kumiko-types/fields";
import type { EntityId } from "@cosmicdrift/kumiko-types/identifiers";
import { requestContext } from "../api/request-context.ts";
import type { ErasedSubjectHandling, SubjectKeyReader } from "../crypto/pii-field-encryption.ts";
import type { WhereObject } from "../db/query.ts";
import { scalarFieldDefault } from "../engine/field-approval.ts";
import { SYSTEM_TENANT_ID } from "../engine/types/identifiers.ts";
import type { SessionUser, TenantId } from "../engine/types/index.ts";

import {
  AccessDeniedError,
  InternalError,
  UniqueViolationError,
  type WriteFailure,
  writeFailure,
} from "../errors/index.ts";
import type { EventMetadata } from "../event-store/index.ts";

import type { SearchAdapter } from "../search/types.ts";
import { assertUnreachable } from "../utils/index.ts";
import type { TableColumns } from "./dialect.ts";
import { executorFieldCrypto } from "./event-store-executor-field-crypto.ts";
import { executorRowLoading } from "./event-store-executor-load-row.ts";
import type { EventStoreExecutorOptions } from "./event-store-executor.ts";
import { constraintOf, isUniqueViolation } from "./pg-error.ts";
import { toSnakeCase } from "./table-builder.ts";
import { columnHandleName } from "./table-introspection.ts";
import type { TenantDb } from "./tenant-db.ts";

// Shared context-building for the event-store-executor CRUD verbs (create/
// update/delete/forget/restore/list/detail — see event-store-executor-write.ts
// and event-store-executor-read.ts). Precomputes entity-derived state once
// per createEventStoreExecutor() call and bundles the crypto/ownership
// helpers the verbs need, so the verb modules don't each re-derive them.

export type Table = TableColumns;

// Screen filter: maps an operator to a WhereObject condition.
// The boot validator checks field existence, filterability, and operator/type compatibility.
// `op` is normalized to {eq,ne,lt,gt,lte,gte,in}; "in" with an
// empty array explicitly matches nothing.
export function buildFilterWhere(
  field: string,
  op: "eq" | "ne" | "lt" | "gt" | "lte" | "gte" | "in",
  value: unknown,
): WhereObject | null {
  switch (op) {
    case "eq":
      return { [field]: value };
    case "ne":
    case "lt":
    case "gt":
    case "lte":
    case "gte":
      return { [field]: { [op]: value } };
    case "in":
      if (Array.isArray(value) && value.length > 0) {
        return { [field]: value };
      }
      return null; // no-match short-circuit
    default:
      return assertUnreachable(op, "filter op");
  }
}

// Tenant-based write-ownership rules (from("user:tenantId", "tenantId")) compare the caller's
// tenant with the row's. An explicit cross-tenant grant (streamTenantId, checked against the
// loaded row) is evaluated as the operator acting inside the target tenant. Only this
// evaluation sees the target tenant: stream actor, metadata and PII keys keep the real identity.
export function ownershipSubject(
  user: SessionUser,
  streamTenantId: TenantId | undefined,
): SessionUser {
  return streamTenantId === undefined ? user : { ...user, tenantId: streamTenantId };
}

// A "global" entity's stream must live on SYSTEM_TENANT_ID — otherwise the
// projection row and event stream would disagree on which tenant "owns" it.
export function isForeignTenantOnGlobalEntity(
  entity: EntityDefinition,
  tenantIdValue: unknown,
): boolean {
  if (entity.tenancy !== "global") return false;
  return tenantIdValue !== undefined && tenantIdValue !== SYSTEM_TENANT_ID;
}

// Maps PG-23505 (unique-violation) caught from applyEntityEvent
// (create and update paths) to WriteFailure(UniqueViolationError 409).
// Other errors propagate via re-throw. Extracted because this pattern
// occurs in two places in the executor; the caller wraps the
// applyEntityEvent call in try-catch and delegates the mapping here.
//
// Returns WriteFailure on match, null otherwise (caller re-throws).
export function tryMapUniqueViolation(e: unknown, entityName: string): WriteFailure | null {
  if (!isUniqueViolation(e)) return null;
  const constraintName = constraintOf(e);
  return writeFailure(
    new UniqueViolationError(
      {
        entityName,
        ...(constraintName !== undefined && { constraintName }),
      },
      { cause: e instanceof Error ? e : undefined },
    ),
  );
}

// Build the metadata envelope for an append. userId always set; requestId +
// correlation + causation come from the AsyncLocalStorage request-context
// when present (e.g. HTTP request, MSP-apply, job run). requestId is a pure
// trace marker — HTTP-level retry idempotency runs separately via
// pipeline/idempotency.ts (Redis-cached response replay), so a single
// request can write N events freely without the events-table needing a
// uniqueness constraint.
export function buildEventMetadata(user: SessionUser): EventMetadata {
  const reqCtx = requestContext.get();
  return {
    userId: String(user.id),
    ...(reqCtx?.requestId ? { requestId: reqCtx.requestId } : {}),
    ...(reqCtx?.correlationId ? { correlationId: reqCtx.correlationId } : {}),
    ...(reqCtx?.causationId ? { causationId: reqCtx.causationId } : {}),
  };
}

// Lifecycle verbs the event-store-executor auto-emits. MSPs that react
// to entity creates/updates/etc should reference this helper instead of
// hardcoding the string — a future rename in the executor then surfaces
// as a type error at every call site rather than a silent miss.
export type EntityLifecycleVerb = "created" | "updated" | "deleted" | "restored" | "forgotten";

export function entityEventName(entityName: string, verb: EntityLifecycleVerb): string {
  return `${entityName}.${verb}`;
}

export type DecryptForReadOptions = {
  // Read paths (list/detail) degrade an undecryptable encrypted field to null
  // and report its name here; write paths omit it and keep failing loud.
  readonly degradeUndecryptable?: (field: string) => void;
  // Shared by the rows of one list read, so rows of the same subject cost one key lookup.
  readonly subjectKeys?: SubjectKeyReader;
};

export type WriteSnapshot =
  | { readonly row: null }
  | {
      readonly row: Record<string, unknown>;
      readonly rawRow: Record<string, unknown>;
      readonly streamVersion: number;
      readonly archived: boolean;
    };

export type ExecutorContext = {
  readonly table: Table;
  readonly entity: EntityDefinition;
  readonly entityName: string;
  readonly searchAdapter?: SearchAdapter;
  readonly softDelete: boolean;
  readonly streamTenantCreateFailure: (
    db: TenantDb,
    payload: Record<string, unknown>,
    requestedStreamTenantId: TenantId | undefined,
  ) => WriteFailure | undefined;
  readonly streamTenantFor: (user: SessionUser, requestedStreamTenantId?: TenantId) => TenantId;
  readonly streamTenantOverrideFailure: (
    db: TenantDb,
    row: Record<string, unknown>,
    requestedStreamTenantId: TenantId | undefined,
  ) => WriteFailure | undefined;
  readonly idFilter: (id: EntityId) => WhereObject;
  readonly assertStreamWritable: (db: TenantDb, id: EntityId, tenantId: TenantId) => Promise<void>;
  readonly isRowReadable: (
    id: EntityId,
    user: SessionUser,
    db: TenantDb,
    parentVisibility: ParentVisibilityOption | undefined,
  ) => Promise<boolean>;
  readonly loadDetailRow: (
    db: TenantDb,
    idWhere: WhereObject,
    ownership:
      | { kind: "pass" }
      | { kind: "empty" }
      | { kind: "sql"; sqlText: string; params: readonly unknown[] },
  ) => Promise<Record<string, unknown> | null>;
  readonly loadWriteSnapshot: (
    db: TenantDb,
    id: EntityId,
    user: SessionUser,
    options: {
      readonly includeDeleted?: boolean;
      readonly streamTenant: TenantId;
      readonly parentVisibility?: ParentVisibilityOption | undefined;
    },
  ) => Promise<WriteSnapshot>;
  readonly assertExpectKeysComparable: (expectKeys: readonly string[]) => void;
  readonly expectColumnOf: (field: string) => string;
  readonly encryptForStorage: (
    row: Record<string, unknown>,
    user: SessionUser,
    opts?: {
      onlyKeys?: Iterable<string>;
      subjectSource?: Record<string, unknown>;
      keyTenantId?: TenantId | undefined;
      ownerFallback?: Record<string, unknown>;
      onErasedSubject?: ErasedSubjectHandling;
    },
  ) => Promise<Record<string, unknown>>;
  readonly decryptForRead: (
    row: Record<string, unknown>,
    opts?: DecryptForReadOptions,
  ) => Promise<Record<string, unknown>>;
  readonly subjectKeysForOneRead: () => Pick<DecryptForReadOptions, "subjectKeys">;
  readonly ownerTransitionRekeys: (
    previous: Record<string, unknown>,
    mergedNew: Record<string, unknown>,
    submittedChanges: Record<string, unknown>,
  ) => Record<string, unknown>;
  readonly applyDefaults: (payload: Record<string, unknown>) => Record<string, unknown>;
  readonly stripSensitive: (
    payload: Record<string, unknown> | undefined,
  ) => Record<string, unknown>;
};

function assertEventSourcedEntity(entity: EntityDefinition, entityName: string): void {
  // Without systemStream: true, a "global" entity would silently fork one event stream per creating tenant.
  if (entity.tenancy === "global" && entity.systemStream !== true) {
    throw new Error(
      `event-store-executor requires entity "${entityName}" to declare systemStream: true ` +
        'when tenancy: "global" is set — a global entity\'s event stream must live on the ' +
        "system tenant, not the creating tenant's.",
    );
  }

  // idType default (undefined) is now "uuid" — the ES-pivot made UUID the
  // only valid aggregate-id type. Explicit `idType: "serial"` is the only
  // shape that's incompatible with the event-store and still rejected.
  if (entity.idType !== undefined && entity.idType !== "uuid") {
    throw new Error(
      `event-store-executor requires entity "${entityName}" to declare idType: "uuid" — ` +
        `got idType: "${entity.idType}". ` +
        `The events-table keys aggregates by uuid(aggregate_id); non-UUID PKs would ` +
        `require a schema split the framework does not currently support. ` +
        `Fix: remove the \`idType\`-override from createEntity({...}) for "${entityName}" ` +
        `(the default is "uuid"). The framework auto-assigns UUIDs on create — ` +
        `you do not need to generate them yourself. ` +
        `See docs/plans/architecture/event-sourcing-pivot.md (section "UUID-only aggregate IDs") for the full rationale.`,
    );
  }
}

function streamTenantRules(entity: EntityDefinition, entityName: string) {
  // Stream-tenant choke-point. A systemStream entity (tenant-independent, e.g.
  // user) lives on SYSTEM_TENANT_ID deterministically — every op addresses it
  // there. Everything else stays on the caller's tenant (byte-identical to the
  // old hardcoded user.tenantId). Single source of truth for the stream key.
  const streamTenantFor = (user: SessionUser, requestedStreamTenantId?: TenantId): TenantId =>
    entity.systemStream ? SYSTEM_TENANT_ID : (requestedStreamTenantId ?? user.tenantId);

  // Only a system-mode db (r.systemScope() / acknowledged cross-tenant) or a tenant-mode db bound
  // to exactly that stream tenant (ctx.tenants.writeTarget) may address another tenant's stream, and only
  // the tenant of the row it just loaded.
  const streamTenantOverrideFailure = (
    db: TenantDb,
    row: Record<string, unknown>,
    requestedStreamTenantId: TenantId | undefined,
  ): WriteFailure | undefined => {
    if (requestedStreamTenantId === undefined) return undefined;
    if (db.mode !== "system" && db.tenantId !== requestedStreamTenantId) {
      return writeFailure(
        new AccessDeniedError({
          message: `${entityName}: streamTenantId requires a system-mode db or a db bound to that tenant`,
        }),
      );
    }
    if (row["tenantId"] !== requestedStreamTenantId) {
      return writeFailure(
        new AccessDeniedError({
          message: `${entityName}: streamTenantId does not match the tenant of the addressed row`,
        }),
      );
    }
    return undefined;
  };

  // Create has no loaded row: the payload's own tenantId (if any) must agree with the target stream.
  const streamTenantCreateFailure = (
    db: TenantDb,
    payload: Record<string, unknown>,
    requestedStreamTenantId: TenantId | undefined,
  ): WriteFailure | undefined =>
    streamTenantOverrideFailure(
      db,
      { tenantId: payload["tenantId"] ?? requestedStreamTenantId },
      requestedStreamTenantId,
    );

  return { streamTenantFor, streamTenantOverrideFailure, streamTenantCreateFailure };
}

export function buildExecutorContext(
  table: Table,
  entity: EntityDefinition,
  options: EventStoreExecutorOptions,
): ExecutorContext {
  const { searchAdapter, entityName } = options;
  assertEventSourcedEntity(entity, entityName);
  const { isStoredEncrypted, ...fieldCrypto } = executorFieldCrypto(entity, options);

  // Pre-compute defaults once so create() doesn't loop the entity every call.
  const fieldDefaults = Object.entries(entity.fields).flatMap(([name, field]) => {
    const def = scalarFieldDefault(field);
    return def === undefined ? [] : [{ name, def }];
  });

  // The event log stores sensitive fields as table ciphertext (boot validates
  // sensitive ⇒ pii | encrypted) — this list only strips the caller-facing
  // event echo so responses never carry the value.
  const sensitiveFields = Object.entries(entity.fields)
    .filter(([, field]) => "sensitive" in field && field.sensitive === true)
    .map(([name]) => name);

  function applyDefaults(payload: Record<string, unknown>): Record<string, unknown> {
    if (fieldDefaults.length === 0) return payload;
    const result: Record<string, unknown> = { ...payload };
    for (const { name, def } of fieldDefaults) {
      if (result[name] === undefined) result[name] = def;
    }
    return result;
  }

  function stripSensitive(payload: Record<string, unknown> | undefined): Record<string, unknown> {
    if (!payload) return {};
    if (sensitiveFields.length === 0) return payload;
    return Object.fromEntries(
      Object.entries(payload).filter(([key]) => !sensitiveFields.includes(key)),
    );
  }

  function expectColumnOf(field: string): string {
    return columnHandleName(table, field) ?? toSnakeCase(field);
  }

  // expect: compares raw column values, so encrypted/PII columns would compare ciphertext.
  function assertExpectKeysComparable(expectKeys: readonly string[]): void {
    for (const key of expectKeys) {
      if (table[key] === undefined) {
        throw new InternalError({
          message: `expect: "${key}" is not a column of entity "${entityName}"`,
        });
      }
      if (isStoredEncrypted(key)) {
        throw new InternalError({
          message: `expect: "${key}" on entity "${entityName}" is stored encrypted and cannot be compared as plaintext`,
        });
      }
    }
  }

  return {
    table,
    entity,
    entityName,
    searchAdapter,
    softDelete: entity.softDelete ?? false,
    ...streamTenantRules(entity, entityName),
    ...executorRowLoading(table, entity, fieldCrypto.decryptForRead),
    ...fieldCrypto,
    assertExpectKeysComparable,
    expectColumnOf,
    applyDefaults,
    stripSensitive,
  };
}
