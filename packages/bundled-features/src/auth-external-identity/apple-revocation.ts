import { configuredPiiSubjectKms, PII_ERASED_SENTINEL } from "@cosmicdrift/kumiko-framework/crypto";
import {
  buildEntityTable,
  createEventStoreExecutor,
  type TenantDb,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createSystemUser,
  createTextField,
  type HandlerContext,
  type JobContext,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { InternalError, reraiseAsKumikoError } from "@cosmicdrift/kumiko-framework/errors";
import { decryptStoredPii } from "../shared/index.ts";
import type { AppleClient, AppleGrant } from "./apple-client.ts";
import { EXTERNAL_IDENTITY_GLOBAL_ROWS_REASON } from "./constants.ts";
import { withFeatureRights } from "./handlers/server-step.write.ts";
import { identityDb } from "./identities.ts";

const ENTITY = "external-identity-apple-revocation";
const OVERDUE_AFTER_MS = 3 * 24 * 60 * 60_000;

// Its token is under the row's own key: the user's key is gone by the time Apple is asked.
export const appleRevocationEntity = createEntity({
  name: ENTITY,
  description:
    "A Sign in with Apple token of a removed sign-in that Apple still has to revoke; nothing names the person.",
  table: "read_external_identity_apple_revocations",
  systemStream: true,
  tenancy: "global",
  fields: {
    refreshToken: createTextField({ required: true, personal: { of: "id" }, find: "secret" }),
    clientId: createTextField({ required: true, personal: false, reason: "technical_reference" }),
  },
});

export const appleRevocationTable = buildEntityTable(appleRevocationEntity);

const revocations = createEventStoreExecutor(appleRevocationTable, appleRevocationEntity, {
  entityName: ENTITY,
});

const readToken = (stored: string) =>
  decryptStoredPii(stored, "refreshToken", "external-identity:apple-revocation");

/** Call before identity rows are removed: afterwards their tokens cannot be read. */
export async function queueAppleRevocations(
  db: TenantDb,
  identities: readonly {
    readonly appleRefreshToken: string | null;
    readonly appleClientId: string | null;
  }[],
): Promise<void> {
  for (const { appleRefreshToken, appleClientId } of identities) {
    if (!appleRefreshToken || !appleClientId) continue;
    const refreshToken = await decryptStoredPii(
      appleRefreshToken,
      "appleRefreshToken",
      "external-identity:apple-revocation",
    );
    // The user's key is already destroyed, so there is nothing left to revoke with.
    if (refreshToken === PII_ERASED_SENTINEL) continue;
    await queueGrant(db, { refreshToken, clientId: appleClientId });
  }
}

async function queueGrant(db: TenantDb, grant: AppleGrant): Promise<void> {
  const queued = await revocations.create(
    { refreshToken: grant.refreshToken, clientId: grant.clientId },
    createSystemUser(SYSTEM_TENANT_ID),
    db,
  );
  if (!queued.isSuccess) {
    throw new InternalError({
      message: `[auth-external-identity] could not queue an Apple revocation: ${queued.error.code}`,
    });
  }
}

/**
 * Hands the block a token your own code holds for a sign-in that is already gone, e.g. a queue of
 * your own; the job revokes it.
 */
export async function queueAppleRevocation(ctx: HandlerContext, grant: AppleGrant): Promise<void> {
  const queued = await queueAsFeature(ctx, grant);
  if (!queued.isSuccess) throw reraiseAsKumikoError(queued.error);
}

const queueAsFeature = withFeatureRights(async (ctx, grant: AppleGrant) => {
  await queueGrant(identityDb(ctx), grant);
  return { isSuccess: true, data: undefined };
});

export async function revokeQueuedAppleSignIns(
  ctx: JobContext,
  client: AppleClient,
): Promise<void> {
  if (!ctx.systemDb) {
    throw new InternalError({ message: "[auth-external-identity] the job needs ctx.systemDb" });
  }
  const db = ctx.systemDb.acknowledgeCrossTenant(EXTERNAL_IDENTITY_GLOBAL_ROWS_REASON);
  const rows = await db
    .global(appleRevocationTable)
    .selectMany<{ id: string; refreshToken: string; clientId: string; insertedAt: unknown }>({});
  let overdue = 0;
  for (const { id, refreshToken: stored, clientId, insertedAt } of rows) {
    const refreshToken = await readToken(stored);
    // An erased key means an earlier run got through and only the row was left.
    if (refreshToken !== PII_ERASED_SENTINEL) {
      if (!(await client.revoke({ refreshToken, clientId }))) {
        const age = ctx.tz.now().epochMilliseconds - Date.parse(String(insertedAt));
        if (age > OVERDUE_AFTER_MS) overdue += 1;
        continue;
      }
      await configuredPiiSubjectKms()?.eraseKey(
        { kind: "record", entity: ENTITY, id },
        { requestId: ENTITY, eraseReason: "apple_sign_in_revoked" },
      );
    }
    const forgotten = await revocations.forget({ id }, createSystemUser(SYSTEM_TENANT_ID), db);
    if (!forgotten.isSuccess) {
      throw new InternalError({
        message: `[auth-external-identity] could not drop a finished Apple revocation: ${forgotten.error.code}`,
      });
    }
  }
  if (overdue > 0) {
    ctx.obs.log.error(
      `[auth-external-identity] ${overdue} Sign in with Apple revocations are refused for more than three days; check apple.revocation`,
    );
  }
}
