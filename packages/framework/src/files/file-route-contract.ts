import type { FileDownloadLinkSigner } from "@cosmicdrift/kumiko-types/file-handle-types";
import type { RateLimitResolver } from "@cosmicdrift/kumiko-types/rate-limit-types";
import { isOneOf } from "@cosmicdrift/kumiko-types/type-guards";
import type { Clock } from "@cosmicdrift/kumiko-types/tz-context";
import type {
  WriteErrorInfo,
  WriteFailure,
} from "@cosmicdrift/kumiko-types/write-error-info-types";
import type { ClientIpResolver } from "../api/client-ip.ts";
import type { DbConnection } from "../db/connection.ts";
import type { TenantDb } from "../db/tenant-db.ts";
import type { Registry, SessionUser, TenantId } from "../engine/types/index.ts";
import type { FileProviderResolver } from "./provider-resolver.ts";
import type { RecordReadCheck } from "./record-read-check.ts";
import type { RecordWriteCheck } from "./record-write-check.ts";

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
// executor (create-file-ref.ts, mountDeleteRoute in file-routes.ts), which emits
// `fileRef.created` / `fileRef.deleted` and materialises file_refs via applyEntityEvent in one tx.
// Downstream MSPs (e.g. storage-tracking) subscribe on those entity event types — there is no bespoke files:event:* anymore.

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

export type ForeignTenantFileReadCheck = (args: {
  readonly fileRef: FileRef;
  readonly user: SessionUser;
}) => Promise<boolean>;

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
  // Defaults to DEFAULT_PRIVILEGED_ROLES (default-file-guard.ts).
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
