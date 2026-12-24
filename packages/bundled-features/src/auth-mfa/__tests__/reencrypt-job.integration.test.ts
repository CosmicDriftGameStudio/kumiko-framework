import { beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import {
  asRawClient,
  createEventStoreExecutor,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  type JobContext,
  type SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { rebuildProjection } from "@cosmicdrift/kumiko-framework/pipeline";
import {
  createEnvelopeCipher,
  createEnvMasterKeyProvider,
} from "@cosmicdrift/kumiko-framework/secrets";
import {
  createMutableMasterKeyProvider,
  emptyStackBeforeEachTest,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import { mfaReencryptJob } from "../handlers/reencrypt.job.ts";
import { userMfaEntity, userMfaTable } from "../schema/user-mfa.ts";
import { currentTotpCode } from "../totp.ts";
import { mfaStackForSuite } from "./mfa-stage.ts";

const masterKeys = {
  KUMIKO_SECRETS_MASTER_KEY_V1: randomBytes(32).toString("base64"),
  KUMIKO_SECRETS_MASTER_KEY_V2: randomBytes(32).toString("base64"),
};
const providerOn = (version: "1" | "2") =>
  createEnvMasterKeyProvider({
    env: { ...masterKeys, KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: version },
  });
const masterKeyProvider = createMutableMasterKeyProvider(providerOn("1"));

const { stack, enrollTotp, disable } = mfaStackForSuite({
  masterKeyProvider,
  cipher: createEnvelopeCipher(masterKeyProvider, {}),
});
emptyStackBeforeEachTest(stack);
beforeEach(() => masterKeyProvider.replace(providerOn("1")));

type StoredFactor = { id: string; totpSecret: string; recoveryCodes: string };

async function storedFactor({ id: userId }: SessionUser): Promise<StoredFactor> {
  const [row] = await selectMany<StoredFactor>(stack.db, userMfaTable, { userId });
  if (!row) throw new Error(`no user-mfa row for ${userId}`);
  return row;
}
const kekVersion = async (user: SessionUser): Promise<unknown> =>
  JSON.parse((await storedFactor(user)).totpSecret).kekVersion;

/** Runs the job and returns what it logged. */
async function runJob(payload: Parameters<typeof mfaReencryptJob>[0] = {}) {
  const info: string[] = [];
  const warn: string[] = [];
  const log = {
    info: (message: string) => void info.push(message),
    warn: (message: string) => void warn.push(message),
    error: () => {},
    debug: () => {},
    child: () => log,
  };
  const context = {
    db: stack.db,
    registry: stack.registry,
    services: { masterKeyProvider, extensions: {} },
    lifecycle: {},
    obs: { log },
  } as unknown as JobContext; // @cast-boundary test-seam — job only reads db/registry/masterKeyProvider/log
  await mfaReencryptJob(payload, context, stack.db);
  const summary = info.find((line) => line.includes("[auth-mfa:reencrypt] complete:")) ?? "";
  return { warn, result: JSON.parse(summary.slice(summary.indexOf("{"))) };
}

describe("auth-mfa key rotation job", () => {
  // The events hold ciphertext: a rotation that only touched the row would be undone by a rebuild.
  test("rewraps the secret onto the current key and survives a full rebuild", async () => {
    const user = userOfNewTenant();
    const { secret } = await enrollTotp(user);
    expect(await kekVersion(user)).toBe(1);

    masterKeyProvider.replace(providerOn("2"));
    await runJob();
    expect(await kekVersion(user)).toBe(2);

    const { db, registry } = stack;
    await rebuildProjection("auth-mfa:projection:user-mfa-entity", { db, registry });
    expect(await kekVersion(user)).toBe(2);

    // Checking the code decrypts the secret, so a wrong key would surface here.
    expect(await disable(user, currentTotpCode(secret))).not.toBeString();
  });

  test.each([
    ["totp_secret", "totpSecret"],
    ["recovery_codes", "recoveryCodes"],
  ] as const)("a %s that is no envelope counts as failed and stays", async (column, field) => {
    const user = userOfNewTenant();
    await enrollTotp(user);
    const { id } = await storedFactor(user);
    const garbage = "not-a-stored-envelope";
    await asRawClient(stack.db).unsafe(`UPDATE read_user_mfa SET ${column} = $1 WHERE id = $2`, [
      garbage,
      id,
    ]);

    const { result, warn } = await runJob();
    expect(result).toMatchObject({ migrated: 0, failed: 1, alreadyCurrent: 0 });
    expect(warn.join("\n")).toContain("not a current-cipher envelope");
    expect((await storedFactor(user))[field]).toBe(garbage);
  });

  test("a batch size smaller than the row count still rotates every enrollment", async () => {
    const users = [userOfNewTenant(), userOfNewTenant()];
    for (const user of users) await enrollTotp(user);
    masterKeyProvider.replace(providerOn("2"));
    await runJob({ batchSize: 1 });
    expect(await Promise.all(users.map(kekVersion))).toEqual([2, 2]);
  });
});

describe("a write that lands while the job runs", () => {
  const executor = createEventStoreExecutor(userMfaTable, userMfaEntity, {
    entityName: "user-mfa",
  });

  // Lands when the job wraps the first new envelope, so after it read the row.
  async function rotateWhileWriting(user: SessionUser, changes?: Record<string, string>) {
    await enrollTotp(user);
    const { id } = await storedFactor(user);
    const provider = providerOn("2");
    let interrupted = false;
    masterKeyProvider.replace({
      ...provider,
      wrapDek: async (dek, scope) => {
        if (!interrupted) {
          interrupted = true;
          const actor = createSystemUser(user.tenantId);
          const db = createTenantDb({
            db: stack.db,
            tenantId: user.tenantId,
            mode: "system",
            reason: "test writes an enrollment while the rotation runs",
          });
          const written = changes
            ? await executor.update({ id, changes }, actor, db, { skipOptimisticLock: true })
            : await executor.delete({ id }, actor, db);
          if (!written.isSuccess) throw new Error(`parallel write failed: ${written.error.code}`);
        }
        return provider.wrapDek(dek, scope);
      },
    });
    const run = await runJob();
    expect(interrupted).toBe(true);
    return { id, ...run };
  }

  test("is no failure when it deletes the enrollment", async () => {
    const { result, warn } = await rotateWhileWriting(userOfNewTenant());
    expect(result).toMatchObject({ migrated: 0, failed: 0, stoppedReason: "done" });
    expect(warn).toEqual([]);
  });

  test("is no failure when it moves the whole enrollment to the current key", async () => {
    const user = userOfNewTenant();
    const fresh = { totpSecret: "fresh-secret", recoveryCodes: "fresh-codes" };
    const { result, warn } = await rotateWhileWriting(user, fresh);
    expect(result).toMatchObject({ migrated: 0, failed: 0, alreadyCurrent: 1 });
    expect(warn).toEqual([]);
    const { totpSecret, recoveryCodes } = await storedFactor(user);
    expect([totpSecret, recoveryCodes].map((value) => JSON.parse(value).kekVersion)).toEqual([
      2, 2,
    ]);
  });

  test("counts as failed when only the recovery codes left the old key", async () => {
    const user = userOfNewTenant();
    const { id, result, warn } = await rotateWhileWriting(user, { recoveryCodes: "fresh-codes" });
    expect(result).toMatchObject({ migrated: 0, failed: 1, alreadyCurrent: 0 });
    expect(warn).toEqual([`[auth-mfa:reencrypt] executor rejected row ${id}`]);
    expect(await kekVersion(user)).toBe(1);
  });
});
