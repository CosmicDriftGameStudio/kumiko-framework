import { isUuid } from "@cosmicdrift/kumiko-types/identifiers";
import type { Hono } from "hono";
import { getUser } from "../api/auth-middleware.ts";
import { isAnonymousSessionUser } from "../engine/system-user.ts";
import { type SessionUser, SYSTEM_TENANT_ID } from "../engine/types/index.ts";
import { createFailOpenReporter } from "../rate-limit/middleware.ts";
import { getFileRefExecutor } from "./create-file-ref.ts";
import {
  canReadSystemTenantFile,
  chargeRouteLimit,
  type FileAccess,
  fileRefOfRow,
  notFound,
} from "./file-route-access.ts";
import type { FileRef } from "./file-route-contract.ts";

const MAX_BATCH_META_IDS = 100;
const META_BATCH_IDS_PER_WINDOW = 1_000;
const META_BATCH_WINDOW_SECONDS = 60;
// Each detail() read decrypts through the KMS pool; a bounded chunk keeps one batch from hogging it.
const BATCH_META_CONCURRENCY = 10;

// Metadata without the bytes. Unlike the byte-serving routes, this returns
// fileName as JSON — and fileName is `personal: "self"`, so it must
// go through the entity executor's detail() to decrypt instead of
// loadFileForTenant's raw, still-encrypted read.
async function loadReadableFileMeta(access: FileAccess, id: string, user: SessionUser) {
  const { guard, tenantDbFor } = access;
  const executor = getFileRefExecutor();
  // Same 22P02-avoidance as loadFileForTenant — detail() doesn't validate
  // id shape before it hits the UUID column.
  if (!isUuid(id)) return null;
  // file_refs has no system read policy: the system tenant's rows are read in the system tenant's own scope.
  const row =
    (await executor.detail({ id }, user, tenantDbFor(user.tenantId))) ??
    (canReadSystemTenantFile(user, SYSTEM_TENANT_ID)
      ? await executor.detail({ id }, user, tenantDbFor(SYSTEM_TENANT_ID))
      : null);
  if (!row) return loadForeignFileMeta(access, id, user);
  const fileRef = fileRefOfRow(row);
  // detail()'s "pass"-ownership read widens to tenantId IN (self, SYSTEM),
  // narrower in loadFileForTenant's selectMany. Restore that here so meta
  // doesn't leak reference-tenant rows.
  if (fileRef.tenantId !== user.tenantId && !canReadSystemTenantFile(user, fileRef.tenantId)) {
    return null;
  }

  const decision = await guard({ fileRef, user, operation: "read" });
  if (decision === "deny") return null;

  return metaOf(fileRef);
}

// The foreign file is located and authorized first; only then is it decrypted through detail()
// in the file's own tenant.
async function loadForeignFileMeta(access: FileAccess, id: string, user: SessionUser) {
  const readable = await access.loadAllowed(access.loadForeignFile, id, user);
  if (!readable) return null;
  const tenantDb = access.tenantDbFor(readable.fileRef.tenantId);
  const row = await getFileRefExecutor().detail({ id }, user, tenantDb);
  return row ? metaOf(fileRefOfRow(row)) : null;
}

function metaOf(fileRef: FileRef) {
  return {
    id: fileRef.id,
    fileName: fileRef.fileName,
    mimeType: fileRef.mimeType,
    size: fileRef.size,
    entityType: fileRef.entityType,
    entityId: fileRef.entityId,
    fieldName: fileRef.fieldName,
  };
}

// GET /files/meta?ids=a,b,c — meta of many files in one request (list/card cells otherwise fire one
// request per row). Unreadable and unknown ids are left out of the answer, same as /files/:id/meta
// answering 404 for them. Mounted before /files/:id so "meta" is never taken for an id.
export function mountBatchMetaRoute(api: Hono, access: FileAccess): void {
  const { rateLimitResolver } = access.options;
  const reportFailOpen = createFailOpenReporter("files-meta-batch");
  api.get("/files/meta", async (c) => {
    const user = getUser(c);
    if (isAnonymousSessionUser(user)) return notFound(c);
    const ids = [...new Set((c.req.query("ids") ?? "").split(",").filter((id) => isUuid(id)))];
    if (ids.length > MAX_BATCH_META_IDS) return c.json({ error: "too_many_ids" }, 400);
    if (rateLimitResolver && ids.length > 0) {
      const bucket = `files-meta:${user.tenantId}:${user.id}`;
      const rule = {
        limit: META_BATCH_IDS_PER_WINDOW,
        windowSeconds: META_BATCH_WINDOW_SECONDS,
        cost: ids.length,
      };
      const limited = await chargeRouteLimit(c, rateLimitResolver, bucket, rule, reportFailOpen);
      if (limited) return limited;
    }
    const files: ReturnType<typeof metaOf>[] = [];
    for (let start = 0; start < ids.length; start += BATCH_META_CONCURRENCY) {
      const chunk = ids.slice(start, start + BATCH_META_CONCURRENCY);
      const metas = await Promise.all(chunk.map((id) => loadReadableFileMeta(access, id, user)));
      files.push(...metas.filter((meta) => meta !== null));
    }
    return c.json({ files });
  });
}

export function mountMetaRoute(api: Hono, access: FileAccess): void {
  api.get("/files/:id/meta", async (c) => {
    const meta = await loadReadableFileMeta(access, c.req.param("id"), getUser(c));
    return meta ? c.json(meta) : notFound(c);
  });
}
