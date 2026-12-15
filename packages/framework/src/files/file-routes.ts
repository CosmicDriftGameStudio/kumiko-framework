import type { FileDownloadLinkSigner } from "@cosmicdrift/kumiko-types/file-handle-types";
import { isUuid } from "@cosmicdrift/kumiko-types/identifiers";
import type { RateLimitResolver } from "@cosmicdrift/kumiko-types/rate-limit-types";
import { isOneOf } from "@cosmicdrift/kumiko-types/type-guards";
import type { Clock } from "@cosmicdrift/kumiko-types/tz-context";
import type {
  WriteErrorInfo,
  WriteFailure,
} from "@cosmicdrift/kumiko-types/write-error-info-types";
import { type Context, Hono, type MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { getStaleCredentialCode, getUser } from "../api/auth-middleware.ts";
import {
  type ClientIpResolver,
  clientIpSourceFromHonoContext,
  rateLimitKeyOfClientIp,
} from "../api/client-ip.ts";
import { requestContext } from "../api/request-context.ts";
import { ROLES } from "../auth/roles.ts";
import {
  collectPiiSubjectFields,
  configuredPiiSubjectKms,
  decryptPiiFieldValues,
  isPiiCiphertext,
  type KmsContext,
  PII_ERASED_SENTINEL,
} from "../crypto/index.ts";
import type { DbConnection } from "../db/connection.ts";
import { selectMany } from "../db/query.ts";
import {
  runInRowLevelSecurityScope,
  tenantRowLevelSecurityScope,
} from "../db/row-level-security-scope.ts";
import { systemTenantReadDb } from "../db/system-tenant-read-db.ts";
import { createProjectingTenantDb, type TenantDb } from "../db/tenant-db.ts";
import { createDerivativesContext, resolveRenderer } from "../derivatives/derivatives-context.ts";
import { resolveFieldVariant } from "../derivatives/index.ts";
import { isFileField } from "../engine/field-helpers.ts";
import { isAnonymousSessionUser } from "../engine/system-user.ts";
import type { FieldDefinition } from "../engine/types/fields.ts";
import {
  type Registry,
  type SessionUser,
  SYSTEM_TENANT_ID,
  type TenantId,
} from "../engine/types/index.ts";

import { createFailOpenReporter, respondRateLimited } from "../rate-limit/middleware.ts";
import { listActionFormFileFields, mayUseActionForm } from "./action-form-upload.ts";
import { parseByteRange, sliceByteStream } from "./byte-range.ts";
import { buildContentDispositionHeader } from "./content-disposition.ts";
import {
  DEFAULT_MAX_UPLOAD_SIZE,
  getFileRefExecutor,
  storeFileAsFileRef,
} from "./create-file-ref.ts";
import { createDefaultGuard, DEFAULT_PRIVILEGED_ROLES } from "./default-file-guard.ts";
import { isFileSubField } from "./file-field-slots.ts";
import { createFileContext, createTenantFileContext } from "./file-handle.ts";
import { fileRefEntity } from "./file-ref-entity.ts";
import { fileRefsTable } from "./file-ref-table.ts";
import {
  collectCrossTenantFileReadQueries,
  type ForeignTenantFileReadCheck,
  foreignTenantFileReadDb,
} from "./foreign-tenant-file-read.ts";
import type { FileProviderResolver } from "./provider-resolver.ts";
import { readStreamWithPrefix } from "./read-stream-with-prefix.ts";
import { collectRecordOnlyFileEntityTypes } from "./record-only-file-entity-types.ts";
import type { RecordReadCheck } from "./record-read-check.ts";
import {
  isStoredRecordLocked,
  type RecordWriteCheck,
  RecordWriteDecisions,
} from "./record-write-check.ts";
import { neutralFileNameForMimeType } from "./resolve-content-type.ts";
import {
  type FileStorageProvider,
  parseMaxSize,
  resolveServedContentType,
  SNIFF_PREFIX_BYTE_COUNT,
} from "./types.ts";
import {
  isAnonymousPendingUploadAllowed,
  registryHasAnonymousUploadField,
  resolveMaxAnonymousUploadBytes,
} from "./upload-field-resolution.ts";
import { withUploadLedger } from "./upload-ledger.ts";

// Exactly the httpStatus values declared by KumikoError subclasses across packages/*.
const ERROR_STATUSES = [400, 401, 403, 404, 409, 422, 429, 500, 503, 504] as const;

export function fileFailureResponseFor(error: WriteErrorInfo): {
  readonly status: (typeof ERROR_STATUSES)[number];
  readonly code: string;
} {
  const status = isOneOf(ERROR_STATUSES, error.httpStatus) ? error.httpStatus : 500;
  return { status, code: status === 404 ? "not_found" : error.code };
}

// Decision returned by a FileAccessGuard — distinct from boolean so callers
// can't accidentally negate or default it.
export type FileAccessDecision = "allow" | "deny";

export type FileRef = {
  id: string;
  tenantId: TenantId;
  storageKey: string;
  fileName: string;
  mimeType: string;
  size: number;
  entityType: string | null;
  entityId: string | null;
  fieldName: string | null;
  insertedById: string | null;
};

// fileRef is a standard ES entity: upload/delete go through the entity
// executor (executor.create/delete below), which emits `fileRef.created` /
// `fileRef.deleted` and materialises file_refs via applyEntityEvent in one
// tx. Downstream MSPs (e.g. storage-tracking) subscribe on those entity
// event types — there is no bespoke files:event:* anymore.

// Checks whether `user` may read/delete the given file. The default guard
// approves uploaders, any role in privilegedRoles and, for reads, everyone who
// may read the record the file is attached to. Apps can supply a custom guard
// to replace that decision entirely.
export type FileAccessGuard = (args: {
  readonly fileRef: FileRef;
  readonly user: SessionUser;
  readonly operation: "read" | "delete";
}) => FileAccessDecision | Promise<FileAccessDecision>;

// Uploads reach no write handler, so an app that locks writes per tenant (unsigned contract, ended
// plan) must lock them here too. Runs before the body is read, for signed-in callers only. A failure
// answers with its own status, code and i18nKey. Reading and deleting files stay untouched.
export type FileUploadCheck = (args: {
  readonly user: SessionUser;
  readonly db: TenantDb;
}) => Promise<WriteFailure | null>;

export type FileRoutesOptions = {
  readonly db: DbConnection;
  // Absent: GET /files/link/:token is not mounted.
  readonly downloadLinkSigner?: FileDownloadLinkSigner;
  readonly clock?: Clock;
  // Charges GET /files/meta by id count (every id costs a KMS-decrypting read) and anonymous
  // uploads by client IP. Absent: these routes are limited only by the global request limiter.
  readonly rateLimitResolver?: RateLimitResolver;
  // Keys the anonymous upload bucket; without it anonymous uploads are not charged.
  readonly clientIpResolver?: ClientIpResolver;
  // Per-tenant provider resolver — resolves through file-foundation so uploads,
  // ctx.services.files and the GDPR jobs all hit the same store. Resolution runs under
  // system identity for the secret-read; request-user authorization is the
  // accessGuard's job below.
  readonly resolveProvider: FileProviderResolver;
  readonly registry?: Registry;
  readonly maxUploadSize?: string; // global default, e.g. "10mb"
  // Roles that bypass the default owner-check on entity-attached files.
  // Defaults to ["Admin", "SystemAdmin"]; override to match your app's roles.
  readonly privilegedRoles?: readonly string[];
  // Roles that may read uploads without a target field (entityType and entityId null, e.g.
  // inbox or dropzone files). Such files belong to no record, so the app decides declaratively
  // who reads them within the tenant. Read only: never delete, and attached files stay behind
  // their record's access. System-generated files (uploaded by the system user) are excluded.
  readonly unclaimedUploadReaders?: readonly string[];
  // Replaces the default guard entirely. When set, privilegedRoles, unclaimedUploadReaders and
  // canReadRecord are ignored — the app takes full responsibility.
  readonly accessGuard?: FileAccessGuard;
  readonly uploadCheck?: FileUploadCheck;
  // Lets the default guard grant read on an attached file to everyone who may
  // read its record. buildServer wires it to the entity's detail query.
  readonly canReadRecord?: RecordReadCheck;
  // Lets a user read a file of another tenant whose entity declares crossTenantFileRead. For such
  // a file only this check decides; the guard never applies. Absent: no cross-tenant reads.
  readonly canReadForeignTenantFile?: ForeignTenantFileReadCheck;
  // Gates uploads that name an entityId (attach to a stored record). Absent: such uploads
  // answer 403. A custom accessGuard does not replace it; the guard only covers read/delete
  // of existing files.
  readonly canWriteRecord?: RecordWriteCheck;
};

function uploadTextField(
  body: Readonly<Record<string, unknown>>,
  name: string,
): string | undefined {
  const value = body[name];
  return typeof value === "string" ? value : undefined;
}

// 401 (not 403) lets the client tell a missing sign-in from a missing permission. Only a visitor
// whose stale session cookie was downgraded gets the session-ended code; a visitor who never
// signed in must not be sent to the "session ended" banner.
function unauthenticatedUploadResponse(c: Context): Response {
  const code = getStaleCredentialCode(c) === undefined ? "sign_in_required" : "unauthenticated";
  return c.json({ error: "unauthenticated: sign in to upload files", code }, 401);
}

// 15 minutes — long enough for a download to start, short enough that a
// leaked URL (e.g. from a browser history screenshot) isn't a long-lived
// credential (see "Signed-URL default expiry" in core-files.md).
const SIGNED_URL_DEFAULT_EXPIRY_SECONDS = 15 * 60;

const MAX_BATCH_META_IDS = 100;
const META_BATCH_IDS_PER_WINDOW = 1_000;
const META_BATCH_WINDOW_SECONDS = 60;
export const ANONYMOUS_UPLOADS_PER_WINDOW = 20;
const ANONYMOUS_UPLOAD_WINDOW_SECONDS = 60;
// Each detail() read decrypts through the KMS pool; a bounded chunk keeps one batch from hogging it.
const BATCH_META_CONCURRENCY = 10;

type FileMeta = Pick<
  FileRef,
  "id" | "fileName" | "mimeType" | "size" | "entityType" | "entityId" | "fieldName"
>;

// Multipart framing plus the small entityType/entityId/fieldName parts
// riding alongside the file.
const MULTIPART_OVERHEAD_MARGIN_BYTES = 64 * 1024;

function fileFieldMaxSizes(field: FieldDefinition): readonly string[] {
  if (field.type === "embedded") {
    return Object.values(field.schema).flatMap((sub) =>
      isFileSubField(sub) && sub.maxSize ? [sub.maxSize] : [],
    );
  }
  return isFileField(field) && field.maxSize ? [field.maxSize] : [];
}

// entityType/fieldName (and therefore the field's own maxSize) are only
// known after the body is parsed, so this covers the largest configured
// field, not just the global default.
export function resolveMaxUploadBodyBytes(
  options: Pick<FileRoutesOptions, "registry" | "maxUploadSize">,
): number {
  let maxBytes = parseMaxSize(options.maxUploadSize ?? DEFAULT_MAX_UPLOAD_SIZE);
  for (const entity of options.registry?.getAllEntities().values() ?? []) {
    for (const field of Object.values(entity.fields)) {
      for (const maxSize of fileFieldMaxSizes(field)) {
        maxBytes = Math.max(maxBytes, parseMaxSize(maxSize));
      }
    }
  }
  for (const { fieldDef } of listActionFormFileFields(options.registry)) {
    if (fieldDef.maxSize) maxBytes = Math.max(maxBytes, parseMaxSize(fieldDef.maxSize));
  }
  return maxBytes + MULTIPART_OVERHEAD_MARGIN_BYTES;
}

// Upload-route policy carried by createFilesFeature(opts?) — read from the
// feature's exports so callers apply it without a parallel options surface.
export function readFilesRouteOptions(
  registry: Registry,
): Pick<
  FileRoutesOptions,
  "accessGuard" | "privilegedRoles" | "unclaimedUploadReaders" | "maxUploadSize" | "uploadCheck"
> {
  const exp = registry.features.get("files")?.exports;
  if (exp && typeof exp === "object" && "routeOptions" in exp) {
    const ro = exp.routeOptions;
    if (ro && typeof ro === "object") {
      // @cast-boundary feature-exports — typeof-checked read-back from untyped feature.exports
      return ro as Pick<
        FileRoutesOptions,
        | "accessGuard"
        | "privilegedRoles"
        | "unclaimedUploadReaders"
        | "maxUploadSize"
        | "uploadCheck"
      >;
    }
  }
  return {};
}

// Explicitly configured global upload limit in bytes; undefined when createFilesFeature set none.
export function configuredMaxUploadBytes(registry: Registry): number | undefined {
  const configured = readFilesRouteOptions(registry).maxUploadSize;
  return configured === undefined ? undefined : parseMaxSize(configured);
}

function canReadSystemTenantFile(user: SessionUser, fileTenantId: TenantId): boolean {
  return fileTenantId === SYSTEM_TENANT_ID && user.roles.includes(ROLES.SystemAdmin);
}

export function createFileRoutes(options: FileRoutesOptions): Hono {
  const { db, rateLimitResolver, clientIpResolver } = options;
  const reportMetaBatchLimiterFailOpen = createFailOpenReporter("files-meta-batch");
  const reportAnonymousUploadLimiterFailOpen = createFailOpenReporter("files-upload-anon");
  // Plain resolvers (not built via withFileProviderResolver) get the ledger on the route's own root connection.
  const resolveProvider: FileProviderResolver = options.resolveProvider.uploadLedgerFor
    ? options.resolveProvider
    : withUploadLedger(options.resolveProvider, db);
  const privilegedRoles = options.privilegedRoles ?? DEFAULT_PRIVILEGED_ROLES;
  const configuredGuard: FileAccessGuard =
    options.accessGuard ??
    createDefaultGuard(
      privilegedRoles,
      options.canReadRecord,
      options.unclaimedUploadReaders ?? [],
      options.registry ? collectRecordOnlyFileEntityTypes(options.registry) : new Set<string>(),
    );
  // Anonymous visitors share one user id and own no file by it; the check precedes an app's
  // accessGuard so a custom guard cannot reopen reads or deletes between visitors.
  const guard: FileAccessGuard = (args) =>
    isAnonymousSessionUser(args.user) ? "deny" : configuredGuard(args);
  const crossTenantFileReadQueries = options.registry
    ? collectCrossTenantFileReadQueries(options.registry)
    : new Map<string, string>();
  const canReadForeignTenantFile =
    crossTenantFileReadQueries.size > 0 ? options.canReadForeignTenantFile : undefined;
  const executor = getFileRefExecutor();
  const piiSubjectFields = collectPiiSubjectFields(fileRefEntity);
  const api = new Hono();
  // These routes read the file table on the root connection, outside the dispatcher, so the caller's tenant scope is opened here.
  api.use("*", async (c, next) => {
    const user: SessionUser | undefined = getUser(c);
    if (user === undefined) return next();
    return runInRowLevelSecurityScope(tenantRowLevelSecurityScope(user.tenantId), next);
  });
  const tenantDbFor = (tenantId: TenantId): TenantDb =>
    createProjectingTenantDb(db, tenantId, options.registry);

  const fileNameIsPersonal = piiSubjectFields.includes("fileName");

  function kmsContextFor(): KmsContext {
    return { requestId: requestContext.get()?.requestId ?? "file-routes" };
  }

  // loadFileForTenant is a raw selectMany — unlike executor.detail() (used by
  // /meta), it never decrypts. Decrypting via detail() here would add its
  // getStreamVersion overhead to these binary-serving hot
  // paths, so this calls the same PII cipher directly on the already-
  // fetched row: one KMS key fetch instead of detail()'s full read path.
  async function resolveFileName(fileRef: FileRef): Promise<string> {
    if (!isPiiCiphertext(fileRef.fileName)) return fileRef.fileName;
    const kms = configuredPiiSubjectKms();
    // skip: the framework has no logger at this route layer and the file bytes are
    // still served; the "download" fallback only hides the stored ciphertext name.
    if (!kms) {
      return "download";
    }
    try {
      const decrypted = await decryptPiiFieldValues(
        { fileName: fileRef.fileName },
        piiSubjectFields,
        kms,
        kmsContextFor(),
      );
      const name = decrypted["fileName"];
      // decryptPiiFieldValues returns the row untouched when fileName isn't
      // annotated as PII (annotation drift), so ciphertext/erased sentinel
      // can still be here and must never reach a header.
      if (typeof name !== "string" || isPiiCiphertext(name) || name === PII_ERASED_SENTINEL) {
        return "download";
      }
      return name;
    } catch {
      // skip: broken crypto metadata (malformed ciphertext, auth failure, missing key)
      // must not make intact bytes unreachable; the route layer has no logger.
      return "download";
    }
  }

  // Runs before parseBody buffers the request below: checks Content-Length
  // upfront, counts chunked bodies while streaming.
  const requestTooLarge = (c: Context) =>
    c.json(
      { error: "request_too_large: request body exceeds the maximum allowed upload size" },
      413,
    );
  const uploadBodyLimit = bodyLimit({
    maxSize: resolveMaxUploadBodyBytes(options),
    onError: requestTooLarge,
  });
  // Anonymous callers are capped by the opted-in fields alone, not by the largest field of the app.
  const anonymousUploadBodyLimit = bodyLimit({
    maxSize:
      resolveMaxAnonymousUploadBytes(
        options.registry,
        options.maxUploadSize ?? DEFAULT_MAX_UPLOAD_SIZE,
      ) + MULTIPART_OVERHEAD_MARGIN_BYTES,
    onError: requestTooLarge,
  });

  // Without an opted-in field the handler answers 401 before reading any body, so an anonymous
  // caller must get that 401 and not the 413 of a cap that only exists for opted-in uploads.
  const anonymousUploadAllowed = registryHasAnonymousUploadField(options.registry);
  const bodyLimitForCaller: MiddlewareHandler = (c, next) => {
    if (!isAnonymousSessionUser(getUser(c))) return uploadBodyLimit(c, next);
    return anonymousUploadAllowed ? anonymousUploadBodyLimit(c, next) : next();
  };

  async function chargeAnonymousUpload(c: Context): Promise<Response | undefined> {
    if (!rateLimitResolver || !clientIpResolver) return undefined;
    const ip = clientIpResolver.resolve(clientIpSourceFromHonoContext(c));
    if (!ip) return undefined;
    const bucket = `files-upload-anon:${rateLimitKeyOfClientIp(ip)}`;
    try {
      const decision = await rateLimitResolver.check(bucket, {
        limit: ANONYMOUS_UPLOADS_PER_WINDOW,
        windowSeconds: ANONYMOUS_UPLOAD_WINDOW_SECONDS,
      });
      if (!decision.allowed) return respondRateLimited(c, decision, bucket);
    } catch (e) {
      reportAnonymousUploadLimiterFailOpen(e);
    }
    return undefined;
  }

  const rejectLockedUpload: MiddlewareHandler = async (c, next) => {
    const user = getUser(c);
    if (options.uploadCheck === undefined || isAnonymousSessionUser(user)) return next();
    const failure = await options.uploadCheck({ user, db: tenantDbFor(user.tenantId) });
    if (failure === null) return next();
    const { status, code } = fileFailureResponseFor(failure.error);
    return c.json({ error: code, i18nKey: failure.error.i18nKey }, status);
  };

  // POST /files — multipart upload.
  api.post("/files", rejectLockedUpload, bodyLimitForCaller, async (c) => {
    const user = getUser(c);
    const isAnonymous = isAnonymousSessionUser(user);
    // 401 (not 403) lets the client tell an ended session apart. Without any opted-in field
    // no body is worth reading.
    if (isAnonymous && !registryHasAnonymousUploadField(options.registry)) {
      return unauthenticatedUploadResponse(c);
    }
    if (isAnonymous) {
      const limited = await chargeAnonymousUpload(c);
      if (limited) return limited;
    }
    const body = await c.req.parseBody();
    const file = body["file"];
    const entityType = uploadTextField(body, "entityType");
    // Post-ES migration entities use UUID ids; we accept the raw string and
    // store it in the text entityId column.
    const entityId = uploadTextField(body, "entityId");
    const fieldName = uploadTextField(body, "fieldName");
    const subField = uploadTextField(body, "subField");
    const actionForm = uploadTextField(body, "actionForm");
    // React Native percent-encodes the multipart filename itself; the native client sends the plain
    // name as a text field so spaces and umlauts survive.
    const fileNameField = uploadTextField(body, "fileName") || undefined;

    if (
      isAnonymous &&
      !isAnonymousPendingUploadAllowed(options.registry, {
        entityType,
        entityId,
        fieldName,
        actionForm,
      })
    ) {
      return unauthenticatedUploadResponse(c);
    }

    if (!file || !(file instanceof File)) {
      return c.json({ error: "missing_file: expected multipart field 'file'" }, 400);
    }

    // Ahead of the record check below, which would answer 404/403 for the entity half.
    if (actionForm !== undefined && (entityType !== undefined || entityId !== undefined)) {
      return c.json(
        {
          error: "invalid_action_form: actionForm cannot be combined with entityType or entityId",
        },
        400,
      );
    }

    // Before any bytes are written, like the record check below. An unresolvable screen falls
    // through to storeFileAsFileRef, which answers 400; a known one must be submittable by the
    // caller.
    if (
      actionForm !== undefined &&
      options.registry !== undefined &&
      (options.registry.getScreen(actionForm)?.type === "actionForm" ||
        options.registry.getScreen(actionForm)?.type === "configEdit") &&
      !mayUseActionForm(options.registry, actionForm, user, fieldName)
    ) {
      return c.json({ error: "forbidden: no access to this form" }, 403);
    }

    if (entityId !== undefined) {
      if (entityType === undefined) {
        return c.json({ error: "missing_entity_type: entityId requires entityType" }, 400);
      }
      // Before any bytes are written: a rejected attach must leave no file behind. An
      // unregistered entityType attaches to nothing; storeFileAsFileRef rejects it with 400.
      const decision =
        options.registry !== undefined && options.registry.getEntity(entityType) === undefined
          ? RecordWriteDecisions.writable
          : options.canWriteRecord
            ? await options.canWriteRecord({ entityType, entityId, fieldName, subField, user })
            : RecordWriteDecisions.forbidden;
      switch (decision) {
        case RecordWriteDecisions.writable:
          break;
        case RecordWriteDecisions.notFound:
          return c.json({ error: "not_found" }, 404);
        case RecordWriteDecisions.forbidden:
          return c.json({ error: "forbidden: no write access to this record" }, 403);
        case RecordWriteDecisions.locked:
          return c.json({ error: "record_locked: the record is locked" }, 409);
        default: {
          const exhaustiveCheck: never = decision;
          return exhaustiveCheck;
        }
      }
    }

    const data = new Uint8Array(await file.arrayBuffer());
    const files = createTenantFileContext(resolveProvider, user.tenantId);
    const { registry } = options;
    const isAttachTargetLocked =
      registry !== undefined && entityType !== undefined && entityId !== undefined
        ? (rowDb: TenantDb) => isStoredRecordLocked({ registry, db: rowDb, entityType, entityId })
        : undefined;
    const outcome = await storeFileAsFileRef(
      {
        user,
        tenantDb: tenantDbFor(user.tenantId),
        rowInOwnTransaction: true,
        registry: options.registry,
        defaultMaxUploadSize: options.maxUploadSize ?? DEFAULT_MAX_UPLOAD_SIZE,
        writeBytes: (key, bytes, mimeType) => files.writeUploadBytes(key, bytes, mimeType),
        deleteBytes: async (key) => {
          await files.ref(key).delete();
          await files.forgetUploadBytes(key);
        },
        ...(isAttachTargetLocked ? { isAttachTargetLocked } : {}),
      },
      {
        fileName: fileNameField ?? file.name,
        declaredMimeType: file.type,
        data,
        entityType,
        entityId,
        fieldName,
        subField,
        actionForm,
      },
    );
    if (outcome.kind === "rejected") return c.json({ error: outcome.error }, 400);
    if (outcome.kind === "target-locked") {
      return c.json({ error: "record_locked: the record is locked" }, 409);
    }
    if (outcome.kind === "failed") return c.json({ error: "upload_failed" }, 500);
    return c.json(
      outcome.handle === undefined
        ? outcome.fileRef
        : { ...outcome.fileRef, handle: outcome.handle },
      201,
    );
  });

  // GET /files/meta?ids=a,b,c — meta of many files in one request (list/card
  // cells otherwise fire one request per row). Unreadable and unknown ids are
  // left out of the answer, same as /files/:id/meta answering 404 for them.
  // Registered before /files/:id so "meta" is never taken for an id.
  api.get("/files/meta", async (c) => {
    const user = getUser(c);
    if (isAnonymousSessionUser(user)) return c.json({ error: "not_found" }, 404);
    const ids = [...new Set((c.req.query("ids") ?? "").split(",").filter((id) => isUuid(id)))];
    if (ids.length > MAX_BATCH_META_IDS) return c.json({ error: "too_many_ids" }, 400);
    if (rateLimitResolver && ids.length > 0) {
      const bucket = `files-meta:${user.tenantId}:${user.id}`;
      try {
        const decision = await rateLimitResolver.check(bucket, {
          limit: META_BATCH_IDS_PER_WINDOW,
          windowSeconds: META_BATCH_WINDOW_SECONDS,
          cost: ids.length,
        });
        if (!decision.allowed) return respondRateLimited(c, decision, bucket);
      } catch (e) {
        reportMetaBatchLimiterFailOpen(e);
      }
    }
    const files: FileMeta[] = [];
    for (let start = 0; start < ids.length; start += BATCH_META_CONCURRENCY) {
      const chunk = ids.slice(start, start + BATCH_META_CONCURRENCY);
      const metas = await Promise.all(chunk.map((id) => loadReadableFileMeta(id, user)));
      for (const meta of metas) if (meta) files.push(meta);
    }
    return c.json({ files });
  });

  async function streamFileRef(
    fileRef: FileRef,
    rangeHeader: string | undefined,
    extraHeaders: Readonly<Record<string, string>> = {},
  ): Promise<Response> {
    const storageProvider = await options.resolveProvider(fileRef.tenantId);
    const range = parseByteRange(rangeHeader, fileRef.size);
    if (range.kind === "unsatisfiable") {
      return new Response(null, {
        status: 416,
        headers: {
          ...extraHeaders,
          "Accept-Ranges": "bytes",
          "Content-Range": `bytes */${fileRef.size}`,
        },
      });
    }
    // Ranged requests sniff from a separate prefix read so the provider never streams the bytes
    // before `range.start`; an empty object has no valid range to ask for.
    const sniffRange =
      range.kind === "full" || fileRef.size === 0 || storageProvider.readsByteRanges !== true
        ? undefined
        : { start: 0, end: Math.min(SNIFF_PREFIX_BYTE_COUNT, fileRef.size) - 1 };
    const { prefix, body } = await readStreamWithPrefix(
      storageProvider.readStream(fileRef.storageKey, sniffRange),
      SNIFF_PREFIX_BYTE_COUNT,
    );
    // The stored mimeType is client-declared (file.type off the upload) and
    // never verified against the bytes — serving it as-is would let a
    // client label real HTML/SVG as e.g. image/png to slip active content
    // out under a trusted-looking Content-Type. Sniff the leading bytes
    // instead; anything that isn't a known-safe binary signature
    // (including svg/html, which have none) goes out as application/octet-stream.
    const contentType = resolveServedContentType(prefix, fileRef.mimeType);
    const baseHeaders = {
      "Content-Type": contentType,
      "Content-Disposition": buildContentDispositionHeader(await resolveFileName(fileRef)),
      "Accept-Ranges": "bytes",
      "X-Content-Type-Options": "nosniff",
      ...extraHeaders,
    };
    if (range.kind === "partial") {
      let rangeBody: ReadableStream<Uint8Array>;
      if (storageProvider.readsByteRanges === true) {
        await body.cancel();
        const ranged = await readStreamWithPrefix(
          storageProvider.readStream(fileRef.storageKey, { start: range.start, end: range.end }),
          0,
        );
        rangeBody = ranged.body;
      } else {
        rangeBody = sliceByteStream(body, range.start, range.end);
      }
      return new Response(rangeBody, {
        status: 206,
        headers: {
          ...baseHeaders,
          "Content-Range": `bytes ${range.start}-${range.end}/${fileRef.size}`,
          "Content-Length": String(range.end - range.start + 1),
        },
      });
    }
    return new Response(body, {
      headers: { ...baseHeaders, "Content-Length": String(fileRef.size) },
    });
  }

  if (options.downloadLinkSigner) {
    const downloadLinkSigner = options.downloadLinkSigner;
    // The issuing handler checked access; the signed, tenant-bound token is the only credential here.
    api.get("/files/link/:token", async (c) => {
      const link = downloadLinkSigner.verify(
        c.req.param("token"),
        options.clock?.now() ?? Temporal.Now.instant(),
      );
      if (link === undefined) return c.json({ error: "not_found" }, 404);
      return runInRowLevelSecurityScope(tenantRowLevelSecurityScope(link.tenantId), async () => {
        const fileRef = await loadFileForTenant(link.fileRefId, link.tenantId);
        if (!fileRef) return c.json({ error: "not_found" }, 404);
        return streamFileRef(fileRef, c.req.header("Range"), {
          "Cache-Control": "private, no-store",
          "Referrer-Policy": "no-referrer",
        });
      });
    });
  }

  // GET /files/:id — download.
  //
  // Authorization stack:
  //   1. tenantId must match (hard isolation); the one crossing is a SystemAdmin reading a SYSTEM_TENANT_ID file.
  //   2. The configured FileAccessGuard decides read access. Default:
  //      unattached → allow; attached → uploader, privileged role or a
  //      reader of the record.
  //      Apps override via options.accessGuard to layer entity-level rules.
  api.get("/files/:id", async (c) => {
    const user = getUser(c);
    const id = c.req.param("id");
    const readable = await loadReadableFile(id, user);
    if (!readable) return c.json({ error: "not_found" }, 404);
    const { fileRef } = readable;

    const decision = await readDecisionFor(readable, user);
    if (decision === "deny") {
      // 404 rather than 403 so the existence of the file isn't confirmed to
      // an unauthorised caller — matches the tenant-miss response.
      return c.json({ error: "not_found" }, 404);
    }

    return streamFileRef(fileRef, c.req.header("Range"));
  });

  // GET /files/:id/variant/:name — a named derived version of the file.
  // Same tenant + guard gate as the download above; the original stays
  // reachable only through that route. The public, anonymous counterpart is
  // a separate cut and does not go through createFileRoutes.
  api.get("/files/:id/variant/:name", async (c) => {
    const user = getUser(c);
    const id = c.req.param("id");
    const name = c.req.param("name");
    const readable = await loadOwnOrForeignFile(id, user);
    if (!readable) return c.json({ error: "not_found" }, 404);
    const { fileRef } = readable;

    const decision = await readDecisionFor(readable, user);
    if (decision === "deny") return c.json({ error: "not_found" }, 404);

    // An unknown name and a denied file answer alike, so the route never
    // confirms what exists.
    const registry = options.registry;
    const spec = registry
      ? resolveFieldVariant(registry, fileRef.entityType, fileRef.fieldName, name)
      : undefined;
    if (!registry || !spec) return c.json({ error: "not_found" }, 404);

    // The file's mimeType comes from the upload (`file.type`) — validateFile
    // only checks it against the field's `accept` when the field declares
    // one, so a field without `accept` lets a client upload anything and
    // then request /variant/*. Without this check, derivatives.variant()
    // throws for an unsupported source mimeType — an uncaught 500 whose
    // message lists every registered renderer's extension name.
    if (!resolveRenderer(registry, fileRef.mimeType)) {
      return c.json({ error: "unsupported_media_type" }, 415);
    }

    // Built per request: createFileContext caches the resolved provider, so
    // one shared across requests would serve tenant A's store to tenant B.
    let tenantProvider: Promise<FileStorageProvider> | undefined;
    const resolveTenantProvider = () => {
      tenantProvider ??= options.resolveProvider(fileRef.tenantId);
      return tenantProvider;
    };
    const files = createFileContext(resolveTenantProvider, fileRef.tenantId);
    const derivatives = createDerivativesContext({
      files,
      registry,
      db: readable.foreign ? foreignTenantFileReadDb(db) : db,
      tenantId: fileRef.tenantId,
    });
    const result = await derivatives.variant(id, spec, name);
    const { body } = await readStreamWithPrefix(
      (await resolveTenantProvider()).readStream(result.storageKey),
      1,
    );
    // No Content-Length/Content-Disposition: fileRef.size is the ORIGINAL's
    // size, and a variant is rendered for display, not for download.
    // storageKey embeds specHash(spec), so the URL is content-stable until
    // the spec changes — safe to cache. "private" because the response sits
    // behind the tenant + guard gate above, not a shared CDN-cacheable asset.
    return new Response(body, {
      headers: {
        "Content-Type": result.mimeType,
        "Cache-Control": "private, max-age=31536000, immutable",
        // Explicit here, not left to the app-wide security-headers default, so the route stays safe standalone.
        "X-Content-Type-Options": "nosniff",
      },
    });
  });

  // DELETE /files/:id — same guard, "delete" operation. Apps can differentiate
  // read vs delete in their custom guard (e.g. only uploaders delete).
  api.delete("/files/:id", async (c) => {
    const user = getUser(c);
    const id = c.req.param("id");
    const fileRef = await loadFileForTenant(id, user.tenantId);
    if (!fileRef) return c.json({ error: "not_found" }, 404);

    const decision = await guard({ fileRef, user, operation: "delete" });
    if (decision === "deny") return c.json({ error: "not_found" }, 404);

    // Delete via the standard entity executor: emits fileRef.deleted and
    // applies it in one tx. fileRef is softDelete → the row is flagged
    // isDeleted=true (reads filter it out) and stays recoverable; the binary
    // is intentionally KEPT so a restore can bring the file back. Hard
    // erasure of row + binary is the job of the forget-flow (Art. 17) and the
    // generic data-retention cleanup — same lifecycle as any soft-delete
    // entity, not a files-specific path.
    const result = await executor.delete({ id }, user, tenantDbFor(user.tenantId));
    if (!result.isSuccess) {
      // NotFound (race between guard and executor) reuses the 404-masking
      // pattern from the access-deny path above. Everything else (version
      // conflict 409, ownership 403, validation 422, internal 500) gets the
      // real status off the error so callers can distinguish recoverable
      // from terminal — a blanket 404 here had obscured exactly that.
      const { status, code } = fileFailureResponseFor(result.error);
      return c.json({ error: code }, status);
    }
    return c.json({ ok: true });
  });

  // GET /files/:id/download-url — returns a short-lived provider URL so the
  // client can download directly (offloads bandwidth from the API, enables
  // browser caching). Same auth + tenant + guard as GET /files/:id; the
  // signed URL is only handed out after access is approved.
  //
  // Shape: JSON { url, expiresAt } rather than a 302 redirect. Redirects
  // break browser `fetch()` on cross-origin URLs (CORS preflight semantics)
  // and hide the expiry from the caller — JSON lets SPAs cache the URL
  // until `expiresAt` without re-hitting the API.
  //
  // 501 when the wired provider doesn't support signed URLs (filesystem
  // dev providers). Clients should fall back to the streaming endpoint.
  api.get("/files/:id/download-url", async (c) => {
    const user = getUser(c);
    const id = c.req.param("id");
    const readable = await loadReadableFile(id, user);
    if (!readable) return c.json({ error: "not_found" }, 404);
    const { fileRef } = readable;

    const decision = await readDecisionFor(readable, user);
    if (decision === "deny") return c.json({ error: "not_found" }, 404);

    // Resolve after access-check: tenant-scoped provider, and capability
    // disclosure (501) stays behind the auth+guard gate.
    const storageProvider = await options.resolveProvider(fileRef.tenantId);
    if (!storageProvider.getSignedUrl) {
      return c.json(
        {
          error:
            "signed_urls_not_supported: this provider does not support signed URLs — use GET /files/:id to stream",
        },
        501,
      );
    }

    const expiresInSeconds = SIGNED_URL_DEFAULT_EXPIRY_SECONDS;
    const url = await storageProvider.getSignedUrl(fileRef.storageKey, expiresInSeconds, {
      // Hint the provider to set Content-Disposition so the browser prompts
      // with a readable filename instead of the UUID-based storage key.
      // Sanitised via buildContentDispositionHeader — the same attacker-
      // controlled fileName reaches the provider's presigned response.
      // A personal fileName never goes into the URL: the signed query string
      // lands in storage access logs and proxies and outlives a crypto-shred.
      // The streaming route keeps the real name in a response header only.
      contentDisposition: buildContentDispositionHeader(
        fileNameIsPersonal
          ? neutralFileNameForMimeType(fileRef.mimeType)
          : await resolveFileName(fileRef),
      ),
    });
    const expiresAt = new Date(Date.now() + expiresInSeconds * 1000).toISOString();
    return c.json({ url, expiresAt });
  });

  // Metadata without the bytes. Unlike the byte-serving routes, this returns
  // fileName as JSON — and fileName is `personal: "self"`, so it must
  // go through the entity executor's detail() to decrypt instead of
  // loadFileForTenant's raw, still-encrypted read.
  async function loadReadableFileMeta(id: string, user: SessionUser): Promise<FileMeta | null> {
    // Same 22P02-avoidance as loadFileForTenant — detail() doesn't validate
    // id shape before it hits the UUID column.
    if (!isUuid(id)) return null;
    // file_refs has no system read policy: the system tenant's rows are read in the system tenant's own scope.
    const row =
      (await executor.detail({ id }, user, tenantDbFor(user.tenantId))) ??
      (canReadSystemTenantFile(user, SYSTEM_TENANT_ID)
        ? await executor.detail({ id }, user, tenantDbFor(SYSTEM_TENANT_ID))
        : null);
    if (!row) return loadForeignFileMeta(id, user);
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
  async function loadForeignFileMeta(id: string, user: SessionUser): Promise<FileMeta | null> {
    const readable = await loadForeignFile(id, user);
    if (!readable || (await readDecisionFor(readable, user)) === "deny") return null;
    const row = await executor.detail({ id }, user, tenantDbFor(readable.fileRef.tenantId));
    return row ? metaOf(fileRefOfRow(row)) : null;
  }

  function fileRefOfRow(row: Record<string, unknown>): FileRef {
    return row as FileRef; // @cast-boundary db-row (file_refs rows, decrypted where read via executor.detail)
  }

  function metaOf(fileRef: FileRef): FileMeta {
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

  api.get("/files/:id/meta", async (c) => {
    const meta = await loadReadableFileMeta(c.req.param("id"), getUser(c));
    return meta ? c.json(meta) : c.json({ error: "not_found" }, 404);
  });

  type ReadableFile = { readonly fileRef: FileRef; readonly foreign: boolean };

  // Read-only crossings: SYSTEM_TENANT_ID files (e.g. helpdesk attachments) are visible to a
  // SystemAdmin whose session sits in another tenant, and files of entities that declare
  // crossTenantFileRead to users their query admits. Delete and upload keep using
  // loadFileForTenant and stay tenant-equal.
  async function loadReadableFile(id: string, user: SessionUser): Promise<ReadableFile | null> {
    const own = await loadFileForTenant(id, user.tenantId);
    if (own) return { fileRef: own, foreign: false };
    if (canReadSystemTenantFile(user, SYSTEM_TENANT_ID)) {
      const system = await loadFileForTenant(id, SYSTEM_TENANT_ID, systemTenantReadDb(db));
      if (system) return { fileRef: system, foreign: false };
    }
    return loadForeignFile(id, user);
  }

  async function loadOwnOrForeignFile(id: string, user: SessionUser): Promise<ReadableFile | null> {
    const own = await loadFileForTenant(id, user.tenantId);
    return own ? { fileRef: own, foreign: false } : loadForeignFile(id, user);
  }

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
    if (
      fileRef === undefined ||
      fileRef.tenantId === user.tenantId ||
      fileRef.entityType === null ||
      fileRef.entityId === null ||
      !crossTenantFileReadQueries.has(fileRef.entityType)
    ) {
      return null;
    }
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

  async function loadFileForTenant(
    id: string,
    tenantId: TenantId,
    readDb: DbConnection | TenantDb = db,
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

  return api;
}
