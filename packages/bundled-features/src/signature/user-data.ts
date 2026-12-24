import { PII_ERASED_SENTINEL } from "@cosmicdrift/kumiko-framework/crypto";
import { type TenantDb, WritePurposes } from "@cosmicdrift/kumiko-framework/db";
import { deleteStoredFileAndDerivatives } from "@cosmicdrift/kumiko-framework/derivatives";
import {
  createSystemUser,
  type SessionUser,
  type UserDataDeleteHook,
  type UserDataDeleteStrategy,
  type UserDataExportHook,
  type UserDataHookCtx,
} from "@cosmicdrift/kumiko-framework/engine";
import { InternalError } from "@cosmicdrift/kumiko-framework/errors";
import { fileRefsTable } from "@cosmicdrift/kumiko-framework/files";
import { createFallbackLogger } from "@cosmicdrift/kumiko-framework/logging";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { deleteFileRef, type GeneratedFileContext } from "../file-foundation/index.ts";
import {
  collectErasureFailure,
  decryptStoredPii,
  eraseLeftoverOwnKeys,
  eraseOwnKeysOfRows,
  throwIfErasureFailed,
} from "../shared/index.ts";
import { resolveVerifiedUserEmail } from "../user/index.ts";
import {
  signatureSignerEntity,
  signatureSignerTable,
  signerExecutor,
  ungatedRequestExecutor,
} from "./entity.ts";
import { setRequestStatus } from "./lib.ts";
import { SIGNATURE_REQUEST_STATUS, SIGNATURE_SIGNER_ENTITY } from "./web/constants.ts";

const log = createFallbackLogger("signature");

const PII_DECRYPT_REASON = "signature:user-data";
export const ANONYMIZED_SIGNER_NAME = "anonymized";
const ERASE_REASON = "signature:subject-forget";
const LEFTOVER_REASON = "signature:erase-leftover-keys";

export type SignerRecord = Record<string, unknown>;

// A signer has no user account: the only link to a user is the signer's email, which is stored
// lowercase and findable by exact match. Without a verified email nothing matches.
async function findSignerRows(ctx: UserDataHookCtx): Promise<readonly SignerRecord[]> {
  const email = await resolveVerifiedUserEmail(ctx, PII_DECRYPT_REASON);
  if (email === null) return [];
  return ctx.db.selectMany<SignerRecord>(signatureSignerTable, {
    tenantId: ctx.tenantId,
    email: email.toLowerCase(),
  });
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

const SIGNER_KEYS = {
  entity: signatureSignerEntity,
  entityName: SIGNATURE_SIGNER_ENTITY,
} as const;

// Only an erasure ever changes a signer's name.
async function wasAnonymized(payload: Readonly<Record<string, unknown>>): Promise<boolean> {
  const name = propertyOf(payload["changes"], "name");
  return (
    typeof name === "string" &&
    (await decryptStoredPii(name, "name", LEFTOVER_REASON)) === ANONYMIZED_SIGNER_NAME
  );
}

export async function eraseLeftoverSignerKeys(db: TenantDb): Promise<number> {
  const scope = { ...SIGNER_KEYS, db, tenantId: db.tenantId, eraseReason: LEFTOVER_REASON };
  return eraseLeftoverOwnKeys(scope, async (events) => {
    const signerIds: string[] = [];
    for (const event of events) {
      if (await wasAnonymized(event.payload)) signerIds.push(event.aggregateId);
    }
    return signerIds;
  });
}

export const signatureExportHook: UserDataExportHook = async (ctx) => {
  const rows = await findSignerRows(ctx);
  if (rows.length === 0) return null;
  return {
    entity: SIGNATURE_SIGNER_ENTITY,
    rows: rows.map((row) => ({
      requestId: row["requestId"],
      name: row["name"],
      role: row["role"],
      status: row["status"],
      method: row["method"],
      signedAt: String(row["signedAt"] ?? ""),
      signedFromIp: row["signedFromIp"],
      signedUserAgent: row["signedUserAgent"],
      declineReason: row["declineReason"],
    })),
  };
};

// The delete hook hands over stored rows, the other callers decrypted ones.
async function readImageFileId(signerId: string, row: SignerRecord): Promise<string | null> {
  const stored = stringOrNull(row["imageFileId"]);
  if (stored === null) return null;
  const imageFileId = await decryptStoredPii(stored, "imageFileId", PII_DECRYPT_REASON);
  if (imageFileId !== PII_ERASED_SENTINEL) return imageFileId;
  log.warn(
    `signer ${signerId}: the key was destroyed by an earlier run, its signature image can no longer be found`,
  );
  return null;
}

async function purgeSignatureImage(
  ctx: UserDataHookCtx,
  systemUser: SessionUser,
  imageFileId: string,
): Promise<void> {
  const [ref] = await ctx.db.selectMany<{ id: string; storageKey: string }>(fileRefsTable, {
    id: imageFileId,
  });
  // skip: the image is already gone, nothing left to erase
  if (ref === undefined) return;
  const provider = await ctx.buildStorageProvider?.(ctx.tenantId);
  if (!provider) {
    throw new InternalError({
      message: `[signature:user-data] no file storage resolvable, signature image ${imageFileId} cannot be erased`,
    });
  }
  const failed = await deleteStoredFileAndDerivatives(ref.storageKey, provider, PII_DECRYPT_REASON);
  if (failed.length > 0) {
    throw new InternalError({
      message: `[signature:user-data] ${failed.length} byte delete(s) failed for signature image ${imageFileId}`,
    });
  }
  await deleteFileRef(ctx.db, systemUser, imageFileId);
}

async function cancelUnfinishedRequest(
  ctx: UserDataHookCtx,
  systemUser: SessionUser,
  requestId: string,
): Promise<void> {
  const request = await ungatedRequestExecutor.detail({ id: requestId }, systemUser, ctx.db);
  const status = request?.status;
  if (status !== SIGNATURE_REQUEST_STATUS.Open && status !== SIGNATURE_REQUEST_STATUS.AllSigned) {
    return;
  }
  await setRequestStatus(ungatedRequestExecutor, ctx, systemUser, requestId, status, {
    status: SIGNATURE_REQUEST_STATUS.Cancelled,
  });
}

// Erasure wins over retention for the person's own data: name, email, drawn image, IP address,
// user agent and refusal reason are removed (strategy delete: the whole row). What stays is the
// completed PDF with its signature page, which belongs to the request's owner as proof of the
// contract (Art. 17(3)(e) GDPR), and the row's status and timestamps under "anonymize". A forgotten
// signer would let the others complete the request without them (delete) or leave an all-signed
// request without the image it needs (anonymize), so an open or all-signed request is cancelled.
// The signer's fields belong to the row's own key, and the old events keep their ciphertext. A deleted
// row's key falls in the forgotten-keys consumer; an anonymized row stays, so its key is destroyed
// here. That also takes the anonymized name; the signer list puts it back.
export async function eraseSignerRows(
  ctx: UserDataHookCtx,
  rows: readonly SignerRecord[],
  strategy: UserDataDeleteStrategy,
): Promise<void> {
  const systemUser = createSystemUser(ctx.tenantId);
  const failures: string[] = [];
  const anonymizedIds: string[] = [];
  for (const row of rows) {
    const id = stringOrNull(row["id"]);
    if (id === null) continue;
    const imageFileId = await readImageFileId(id, row);
    if (imageFileId !== null) await purgeSignatureImage(ctx, systemUser, imageFileId);
    const requestId = stringOrNull(row["requestId"]);
    if (strategy === "delete") {
      const forgotten = await signerExecutor.forget({ id }, systemUser, ctx.db);
      collectErasureFailure(forgotten, SIGNATURE_SIGNER_ENTITY, id, failures);
      if (forgotten.isSuccess && requestId !== null) {
        await cancelUnfinishedRequest(ctx, systemUser, requestId);
      }
      continue;
    }
    const anonymized = await signerExecutor.update(
      {
        id,
        changes: {
          name: ANONYMIZED_SIGNER_NAME,
          email: null,
          imageFileId: null,
          signedFromIp: null,
          signedUserAgent: null,
          declineReason: null,
          linkAnchor: null,
        },
      },
      systemUser,
      ctx.db,
      { skipOptimisticLock: true, writePurpose: WritePurposes.erasure },
    );
    collectErasureFailure(anonymized, SIGNATURE_SIGNER_ENTITY, id, failures);
    if (!anonymized.isSuccess) continue;
    if (requestId !== null) await cancelUnfinishedRequest(ctx, systemUser, requestId);
    anonymizedIds.push(id);
  }
  throwIfErasureFailed(failures);
  await eraseOwnKeysOfRows(
    {
      ...SIGNER_KEYS,
      db: ctx.db,
      tenantId: ctx.tenantId,
      erasedBy: ctx.userId,
      eraseReason: ERASE_REASON,
    },
    anonymizedIds,
  );
}

export const signatureDeleteHook: UserDataDeleteHook = async (ctx, strategy) =>
  eraseSignerRows(ctx, await findSignerRows(ctx), strategy);

// Jobs and handlers erase through the same path as the user-data hooks; the storage comes from the file provider.
export function signerEraseContext(ctx: GeneratedFileContext, user: SessionUser): UserDataHookCtx {
  const resolver = ctx.services._fileProviderResolver;
  return {
    db: ctx.db,
    registry: ctx.registry,
    tenantId: user.tenantId,
    userId: user.id,
    ...(resolver !== undefined && { buildStorageProvider: resolver }),
  };
}
