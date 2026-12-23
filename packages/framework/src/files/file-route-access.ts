import { isUuid } from "@cosmicdrift/kumiko-types/identifiers";
import type { RateLimitResolver } from "@cosmicdrift/kumiko-types/rate-limit-types";
import type { Context } from "hono";
import { ROLES } from "../auth/roles.ts";
import type { DbConnection } from "../db/connection.ts";
import { selectMany } from "../db/query.ts";
import { systemTenantReadDb } from "../db/system-tenant-read-db.ts";
import { createProjectingTenantDb, type TenantDb } from "../db/tenant-db.ts";
import { isAnonymousSessionUser } from "../engine/system-user.ts";
import { type SessionUser, SYSTEM_TENANT_ID, type TenantId } from "../engine/types/index.ts";
import { respondRateLimited } from "../rate-limit/middleware.ts";
import { createDefaultGuard, DEFAULT_PRIVILEGED_ROLES } from "./default-file-guard.ts";
import { fileRefsTable } from "./file-ref-table.ts";
import type {
  FileAccessDecision,
  FileAccessGuard,
  FileRef,
  FileRoutesOptions,
} from "./file-route-contract.ts";
import {
  collectCrossTenantFileReadQueries,
  foreignTenantFileReadDb,
} from "./foreign-tenant-file-read.ts";
import { collectRecordOnlyFileEntityTypes } from "./record-only-file-entity-types.ts";

export type ReadableFile = { readonly fileRef: FileRef; readonly foreign: boolean };

export function canReadSystemTenantFile(user: SessionUser, fileTenantId: TenantId): boolean {
  return fileTenantId === SYSTEM_TENANT_ID && user.roles.includes(ROLES.SystemAdmin);
}

export const notFound = (c: Context) => c.json({ error: "not_found" }, 404);

export function fileRefOfRow(row: Record<string, unknown>): FileRef {
  return row as FileRef; // @cast-boundary db-row (file_refs rows, decrypted where read via executor.detail)
}

// Anonymous visitors share one user id and own no file by it; the check precedes an app's
// accessGuard so a custom guard cannot reopen reads or deletes between visitors.
function createRouteGuard(options: FileRoutesOptions): FileAccessGuard {
  const configuredGuard: FileAccessGuard =
    options.accessGuard ??
    createDefaultGuard(
      options.privilegedRoles ?? DEFAULT_PRIVILEGED_ROLES,
      options.canReadRecord,
      options.unclaimedUploadReaders ?? [],
      options.registry ? collectRecordOnlyFileEntityTypes(options.registry) : new Set<string>(),
    );
  return (args) => (isAnonymousSessionUser(args.user) ? "deny" : configuredGuard(args));
}

async function selectFileRef(
  readDb: DbConnection | TenantDb,
  id: string,
  tenantId: TenantId,
): Promise<FileRef | null> {
  // fileRefsTable.id is a UUID column — a malformed id must fail here, not
  // at Postgres (22P02 poisons the pooled connection). 404, not
  // 400: an authenticated caller sending a bad id must see the same
  // response as a nonexistent one, no existence-oracle.
  if (!isUuid(id)) return null;
  // isDeleted:false — soft-deleted (trashed) rows stay recoverable but must
  // never surface to reads/guards.
  const [row] = await selectMany(readDb, fileRefsTable, { id, tenantId, isDeleted: false });
  return row === undefined ? null : fileRefOfRow(row);
}

function createForeignFileAccess(options: FileRoutesOptions, guard: FileAccessGuard) {
  const { db } = options;
  const crossTenantFileReadQueries = options.registry
    ? collectCrossTenantFileReadQueries(options.registry)
    : new Map<string, string>();
  const canReadForeignTenantFile =
    crossTenantFileReadQueries.size > 0 ? options.canReadForeignTenantFile : undefined;
  // Located across tenants only for declared entity types; whether the user may read it is decided
  // by readDecisionFor, so a caller that skips it must not hand the file out.
  async function loadForeignFile(id: string, user: SessionUser): Promise<ReadableFile | null> {
    if (canReadForeignTenantFile === undefined || isAnonymousSessionUser(user)) return null;
    if (!isUuid(id)) return null;
    const [row] = await selectMany(foreignTenantFileReadDb(db), fileRefsTable, {
      id,
      isDeleted: false,
    });
    const fileRef = row === undefined ? undefined : fileRefOfRow(row);
    if (fileRef === undefined || fileRef.tenantId === user.tenantId) return null;
    if (fileRef.entityType === null || fileRef.entityId === null) return null;
    if (!crossTenantFileReadQueries.has(fileRef.entityType)) return null;
    return { fileRef, foreign: true };
  }

  // A foreign tenant's file is decided by the declared query alone: the guard's privilegedRoles
  // would otherwise hand it to any admin of any tenant.
  async function readDecisionFor(
    { fileRef, foreign }: ReadableFile,
    user: SessionUser,
  ): Promise<FileAccessDecision> {
    if (!foreign) return guard({ fileRef, user, operation: "read" });
    if (canReadForeignTenantFile === undefined || isAnonymousSessionUser(user)) return "deny";
    return (await canReadForeignTenantFile({ fileRef, user })) ? "allow" : "deny";
  }

  return { loadForeignFile, readDecisionFor };
}

export type FileAccess = ReturnType<typeof createFileAccess>;

export function createFileAccess(options: FileRoutesOptions) {
  const { db } = options;
  const guard = createRouteGuard(options);
  const { loadForeignFile, readDecisionFor } = createForeignFileAccess(options, guard);
  const tenantDbFor = (tenantId: TenantId): TenantDb =>
    createProjectingTenantDb(db, tenantId, options.registry);

  // Read-only crossings: SYSTEM_TENANT_ID files (e.g. helpdesk attachments) are visible to a
  // SystemAdmin whose session sits in another tenant, and files of entities that declare
  // crossTenantFileRead to users their query admits. Delete and upload keep using
  // loadFileForTenant and stay tenant-equal.
  async function loadReadableFile(id: string, user: SessionUser): Promise<ReadableFile | null> {
    const own = await loadFileForTenant(id, user.tenantId);
    if (own) return { fileRef: own, foreign: false };
    if (canReadSystemTenantFile(user, SYSTEM_TENANT_ID)) {
      const system = await selectFileRef(systemTenantReadDb(db), id, SYSTEM_TENANT_ID);
      if (system) return { fileRef: system, foreign: false };
    }
    return loadForeignFile(id, user);
  }

  async function loadOwnOrForeignFile(id: string, user: SessionUser): Promise<ReadableFile | null> {
    const own = await loadFileForTenant(id, user.tenantId);
    return own ? { fileRef: own, foreign: false } : loadForeignFile(id, user);
  }

  const loadFileForTenant = (id: string, tenantId: TenantId) => selectFileRef(db, id, tenantId);

  // 404 rather than 403 at every caller: a denied file and a missing one answer alike.
  async function loadAllowed(
    load: (id: string, user: SessionUser) => Promise<ReadableFile | null>,
    id: string,
    user: SessionUser,
  ): Promise<ReadableFile | null> {
    const readable = await load(id, user);
    if (!readable || (await readDecisionFor(readable, user)) === "deny") return null;
    return readable;
  }

  return {
    options,
    guard,
    tenantDbFor,
    loadFileForTenant,
    loadReadableFile,
    loadOwnOrForeignFile,
    loadForeignFile,
    loadAllowed,
  };
}

// A limiter outage lets the request through: charging is abuse control, not authorization.
export async function chargeRouteLimit(
  c: Context,
  resolver: RateLimitResolver,
  bucket: string,
  rule: Parameters<RateLimitResolver["check"]>[1],
  onFailOpen: (e: unknown) => void,
): Promise<Response | undefined> {
  try {
    const decision = await resolver.check(bucket, rule);
    if (!decision.allowed) return respondRateLimited(c, decision, bucket);
  } catch (e) {
    onFailOpen(e);
  }
  return undefined;
}
