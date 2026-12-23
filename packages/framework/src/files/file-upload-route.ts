import type { Context, Hono, MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { getStaleCredentialCode, getUser } from "../api/auth-middleware.ts";
import { clientIpSourceFromHonoContext, rateLimitKeyOfClientIp } from "../api/client-ip.ts";
import type { TenantDb } from "../db/tenant-db.ts";
import { isFileField } from "../engine/field-helpers.ts";
import { isAnonymousSessionUser } from "../engine/system-user.ts";
import type { FieldDefinition } from "../engine/types/fields.ts";
import type { Registry, SessionUser } from "../engine/types/index.ts";
import { createFailOpenReporter } from "../rate-limit/middleware.ts";
import { listActionFormFileFields, mayUseActionForm } from "./action-form-upload.ts";
import { DEFAULT_MAX_UPLOAD_SIZE, storeFileAsFileRef } from "./create-file-ref.ts";
import { isFileSubField } from "./file-field-slots.ts";
import { createTenantFileContext } from "./file-handle.ts";
import { chargeRouteLimit, type FileAccess } from "./file-route-access.ts";
import { type FileRoutesOptions, fileFailureResponseFor } from "./file-route-contract.ts";
import type { FileProviderResolver } from "./provider-resolver.ts";
import {
  isStoredRecordLocked,
  type RecordWriteDecision,
  RecordWriteDecisions,
} from "./record-write-check.ts";
import { parseMaxSize } from "./types.ts";
import {
  isAnonymousPendingUploadAllowed,
  registryHasAnonymousUploadField,
  resolveMaxAnonymousUploadBytes,
} from "./upload-field-resolution.ts";
import { withUploadLedger } from "./upload-ledger.ts";

export const ANONYMOUS_UPLOADS_PER_WINDOW = 20;
const ANONYMOUS_UPLOAD_WINDOW_SECONDS = 60;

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

// Runs before parseBody buffers the request: checks Content-Length upfront, counts chunked bodies
// while streaming.
function createBodyLimit(options: FileRoutesOptions): MiddlewareHandler {
  const onError = (c: Context) =>
    c.json(
      { error: "request_too_large: request body exceeds the maximum allowed upload size" },
      413,
    );
  const uploadBodyLimit = bodyLimit({ maxSize: resolveMaxUploadBodyBytes(options), onError });
  // Anonymous callers are capped by the opted-in fields alone, not by the largest field of the app.
  const anonymousUploadBodyLimit = bodyLimit({
    maxSize:
      resolveMaxAnonymousUploadBytes(
        options.registry,
        options.maxUploadSize ?? DEFAULT_MAX_UPLOAD_SIZE,
      ) + MULTIPART_OVERHEAD_MARGIN_BYTES,
    onError,
  });
  // Without an opted-in field the handler answers 401 before reading any body, so an anonymous
  // caller must get that 401 and not the 413 of a cap that only exists for opted-in uploads.
  const anonymousUploadAllowed = registryHasAnonymousUploadField(options.registry);
  return (c, next) => {
    if (!isAnonymousSessionUser(getUser(c))) return uploadBodyLimit(c, next);
    return anonymousUploadAllowed ? anonymousUploadBodyLimit(c, next) : next();
  };
}

function createAnonymousUploadCharge({ rateLimitResolver, clientIpResolver }: FileRoutesOptions) {
  const reportFailOpen = createFailOpenReporter("files-upload-anon");
  return async (c: Context): Promise<Response | undefined> => {
    if (!rateLimitResolver || !clientIpResolver) return undefined;
    const ip = clientIpResolver.resolve(clientIpSourceFromHonoContext(c));
    if (!ip) return undefined;
    const bucket = `files-upload-anon:${rateLimitKeyOfClientIp(ip)}`;
    const rule = {
      limit: ANONYMOUS_UPLOADS_PER_WINDOW,
      windowSeconds: ANONYMOUS_UPLOAD_WINDOW_SECONDS,
    };
    return chargeRouteLimit(c, rateLimitResolver, bucket, rule, reportFailOpen);
  };
}

async function readUploadForm(c: Context) {
  const body = await c.req.parseBody();
  return {
    file: body["file"],
    entityType: uploadTextField(body, "entityType"),
    // Post-ES migration entities use UUID ids; we accept the raw string and
    // store it in the text entityId column.
    entityId: uploadTextField(body, "entityId"),
    fieldName: uploadTextField(body, "fieldName"),
    subField: uploadTextField(body, "subField"),
    actionForm: uploadTextField(body, "actionForm"),
    // React Native percent-encodes the multipart filename itself; the native client sends the plain
    // name as a text field so spaces and umlauts survive.
    fileName: uploadTextField(body, "fileName") || undefined,
  };
}

type UploadForm = Awaited<ReturnType<typeof readUploadForm>>;

// An unresolvable screen falls through to storeFileAsFileRef, which answers 400; a known one must
// be submittable by the caller.
function isForbiddenActionForm(
  registry: Registry | undefined,
  { actionForm, fieldName }: UploadForm,
  user: SessionUser,
): boolean {
  if (actionForm === undefined || registry === undefined) return false;
  const screenType = registry.getScreen(actionForm)?.type;
  if (screenType !== "actionForm" && screenType !== "configEdit") return false;
  return !mayUseActionForm(registry, actionForm, user, fieldName);
}

type AttachForm = UploadForm & { readonly entityType: string; readonly entityId: string };

async function decideAttach(
  options: FileRoutesOptions,
  { entityType, entityId, fieldName, subField }: AttachForm,
  user: SessionUser,
) {
  // An unregistered entityType attaches to nothing; storeFileAsFileRef rejects it with 400.
  if (options.registry && options.registry.getEntity(entityType) === undefined) {
    return RecordWriteDecisions.writable;
  }
  if (!options.canWriteRecord) return RecordWriteDecisions.forbidden;
  return options.canWriteRecord({ entityType, entityId, fieldName, subField, user });
}

const ATTACH_REJECTIONS = {
  [RecordWriteDecisions.notFound]: { status: 404, error: "not_found" },
  [RecordWriteDecisions.forbidden]: {
    status: 403,
    error: "forbidden: no write access to this record",
  },
  [RecordWriteDecisions.locked]: { status: 409, error: "record_locked: the record is locked" },
} as const satisfies Record<Exclude<RecordWriteDecision, "writable">, object>;

// Before any bytes are written: a rejected attach must leave no file behind.
async function rejectAttach(
  c: Context,
  { options }: FileAccess,
  form: UploadForm,
  user: SessionUser,
): Promise<Response | undefined> {
  const { entityType, entityId } = form;
  if (entityId === undefined) return undefined;
  if (entityType === undefined) {
    return c.json({ error: "missing_entity_type: entityId requires entityType" }, 400);
  }
  const decision = await decideAttach(options, { ...form, entityType, entityId }, user);
  if (decision === RecordWriteDecisions.writable) return undefined;
  const { status, error } = ATTACH_REJECTIONS[decision];
  return c.json({ error }, status);
}

type Uploader = FileAccess & { readonly resolveProvider: FileProviderResolver };

async function storeUpload(
  c: Context,
  { options, tenantDbFor, resolveProvider }: Uploader,
  upload: UploadForm & { readonly file: File },
  user: SessionUser,
): Promise<Response> {
  const { file, fileName, entityType, entityId, fieldName, subField, actionForm } = upload;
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
      registry,
      defaultMaxUploadSize: options.maxUploadSize ?? DEFAULT_MAX_UPLOAD_SIZE,
      writeBytes: (key, bytes, mimeType) => files.writeUploadBytes(key, bytes, mimeType),
      deleteBytes: async (key) => {
        await files.ref(key).delete();
        await files.forgetUploadBytes(key);
      },
      ...(isAttachTargetLocked ? { isAttachTargetLocked } : {}),
    },
    {
      fileName: fileName ?? file.name,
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
  const { handle, fileRef } = outcome;
  return c.json(handle === undefined ? fileRef : { ...fileRef, handle }, 201);
}

// POST /files — multipart upload.
export function mountUploadRoute(api: Hono, access: FileAccess): void {
  const { options, tenantDbFor } = access;
  // Plain resolvers (not built via withFileProviderResolver) get the ledger on the route's own root connection.
  const resolveProvider = options.resolveProvider.uploadLedgerFor
    ? options.resolveProvider
    : withUploadLedger(options.resolveProvider, options.db);
  const uploader = { ...access, resolveProvider };
  const chargeAnonymousUpload = createAnonymousUploadCharge(options);

  const rejectLockedUpload: MiddlewareHandler = async (c, next) => {
    const user = getUser(c);
    if (options.uploadCheck === undefined || isAnonymousSessionUser(user)) return next();
    const failure = await options.uploadCheck({ user, db: tenantDbFor(user.tenantId) });
    if (failure === null) return next();
    const { status, code } = fileFailureResponseFor(failure.error);
    return c.json({ error: code, i18nKey: failure.error.i18nKey }, status);
  };

  api.post("/files", rejectLockedUpload, createBodyLimit(options), async (c) => {
    const user = getUser(c);
    const isAnonymous = isAnonymousSessionUser(user);
    // Without any opted-in field no body is worth reading.
    if (isAnonymous && !registryHasAnonymousUploadField(options.registry)) {
      return unauthenticatedUploadResponse(c);
    }
    if (isAnonymous) {
      const limited = await chargeAnonymousUpload(c);
      if (limited) return limited;
    }
    const form = await readUploadForm(c);
    if (isAnonymous && !isAnonymousPendingUploadAllowed(options.registry, form)) {
      return unauthenticatedUploadResponse(c);
    }
    const { file, actionForm, entityType, entityId } = form;
    if (!(file instanceof File)) {
      return c.json({ error: "missing_file: expected multipart field 'file'" }, 400);
    }
    // Ahead of the record check below, which would answer 404/403 for the entity half.
    if (actionForm !== undefined && (entityType !== undefined || entityId !== undefined)) {
      return c.json(
        { error: "invalid_action_form: actionForm cannot be combined with entityType or entityId" },
        400,
      );
    }
    // Before any bytes are written, like the record check below.
    if (isForbiddenActionForm(options.registry, form, user)) {
      return c.json({ error: "forbidden: no access to this form" }, 403);
    }
    const rejected = await rejectAttach(c, access, form, user);
    return rejected ?? storeUpload(c, uploader, { ...form, file }, user);
  });
}
