// KEK-rotation job. Proves two things:
//
//   1. The job actually rewraps totpSecret onto the current KEK version.
//   2. Advisor-flagged trap: rotation must not just touch the live
//      projection — a FULL PROJECTION REBUILD after rotation must still
//      decrypt correctly. Events store CIPHERTEXT ("the immutable log
//      never sees plaintext, replay reproduces the row byte-identically"),
//      so a rebuild replays events in order and lands on the LATEST event's
//      ciphertext. That's only true if the rotation job goes through
//      executor.update() (which appends a real event) instead of a raw
//      UPDATE on the projection table — this test is the regression guard
//      for that specific design choice.

import { describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import {
  asRawClient,
  configureEntityFieldEncryption,
  createEventStoreExecutor,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser, type JobContext } from "@cosmicdrift/kumiko-framework/engine";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { rebuildProjection } from "@cosmicdrift/kumiko-framework/pipeline";
import {
  createEnvelopeCipher,
  createEnvMasterKeyProvider,
} from "@cosmicdrift/kumiko-framework/secrets";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import {
  createMutableMasterKeyProvider,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { identityFeatures } from "../../__tests__/feature-bundles.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { base32Decode } from "../base32.ts";
import { createAuthMfaFeature } from "../feature.ts";
import { mfaReencryptJob } from "../handlers/reencrypt.job.ts";
import { userMfaEntity, userMfaTable } from "../schema/user-mfa.ts";
import { currentTotpCode } from "../totp.ts";
import { AuthMfaHandlers } from "../web/constants.ts";

const SETUP_TOKEN_SECRET = "test-setup-token-secret-do-not-use-in-prod";
const CHALLENGE_TOKEN_SECRET = "test-mfa-challenge-secret-at-least-32-bytes!!";

const v1Key = randomBytes(32).toString("base64");
const v2Key = randomBytes(32).toString("base64");
const v1Provider = () =>
  createEnvMasterKeyProvider({
    env: {
      KUMIKO_SECRETS_MASTER_KEY_V1: v1Key,
      KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
    },
  });
const v2Provider = () =>
  createEnvMasterKeyProvider({
    env: {
      KUMIKO_SECRETS_MASTER_KEY_V1: v1Key,
      KUMIKO_SECRETS_MASTER_KEY_V2: v2Key,
      KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "2",
    },
  });
const mutableProvider = createMutableMasterKeyProvider(v1Provider());

const stack = setupTestStackForSuite(() => {
  const cipher = createEnvelopeCipher(mutableProvider, {});
  configureEntityFieldEncryption(cipher);
  const resolver = createConfigResolver({ cipher });

  return {
    features: [
      ...identityFeatures(),
      createAuthMfaFeature({
        setupTokenSecret: SETUP_TOKEN_SECRET,
        issuer: "Kumiko Test",
        challengeTokenSecret: CHALLENGE_TOKEN_SECRET,
      }),
    ],
    masterKeyProvider: mutableProvider,
    extraContext: { configResolver: resolver, configEncryption: cipher },
  };
});

type RawUserMfaRow = {
  id: string;
  userId: string;
  totpSecret: string;
  recoveryCodes: string;
  version: number;
};

async function readRawRow(userId: string): Promise<RawUserMfaRow> {
  const rows = await selectMany<RawUserMfaRow>(stack.db, userMfaTable, { userId });
  const row = rows[0];
  if (!row) throw new Error(`no user-mfa row for ${userId}`);
  return row;
}

const noopLog = {
  info: (_msg: string) => {},
  warn: (_msg: string) => {},
  error: () => {},
  debug: () => {},
  child: () => noopLog,
};

function jobCtx(log: typeof noopLog = noopLog): JobContext {
  return {
    db: stack.db,
    registry: stack.registry,
    services: { masterKeyProvider: mutableProvider, extensions: {} },
    lifecycle: {},
    obs: { log },
  } as unknown as JobContext; // @cast-boundary test-seam — job only reads db/registry/masterKeyProvider/log
}

async function enableMfaFor(idSeed: number) {
  const user = createTestUser({ id: idSeed, roles: ["User"] });
  const start = await stack.http.writeOk<{ setupToken: string; otpauthUri: string }>(
    AuthMfaHandlers.enableStart,
    { accountLabel: `user-${idSeed}@example.com` },
    user,
  );
  const secretParam = new URLSearchParams(start.otpauthUri.split("?")[1]).get("secret") ?? "";
  const secret = base32Decode(secretParam);
  await stack.http.writeOk(
    AuthMfaHandlers.enableConfirm,
    { setupToken: start.setupToken, code: currentTotpCode(secret) },
    user,
  );
  return { user, secret };
}

async function totpKekVersion(userId: string): Promise<unknown> {
  return JSON.parse((await readRawRow(userId)).totpSecret).kekVersion;
}

describe("auth-mfa KEK-rotation job", () => {
  test("rotation rewraps totpSecret onto the current KEK and survives a full rebuild", async () => {
    const { user, secret } = await enableMfaFor(1);
    expect(await totpKekVersion(user.id)).toBe(1);

    // Ops added master key version 2 and flipped CURRENT, without a restart.
    mutableProvider.replace(v2Provider());
    await mfaReencryptJob({}, jobCtx(), stack.db);
    expect(await totpKekVersion(user.id)).toBe(2);

    // A rebuild replays every event and must not resurrect the V1 wrap of enable-confirm.
    await rebuildProjection("auth-mfa:projection:user-mfa-entity", {
      db: stack.db,
      registry: stack.registry,
    });
    expect(await totpKekVersion(user.id)).toBe(2);

    // Decrypt-level proof: disable() decrypts totpSecret to check the code, so a wrong key
    // would surface here instead of passing silently.
    await stack.http.writeOk(AuthMfaHandlers.disable, { code: currentTotpCode(secret) }, user);
  });
});

const GARBAGE = "not-a-stored-envelope";

// Enrols under V1 (the row is "current", nothing to rotate), overwrites one column with garbage
// and runs the job with a capturing log.
async function runJobOnCorruptedRow(idSeed: number, column: "totp_secret" | "recovery_codes") {
  mutableProvider.replace(v1Provider());
  const { user } = await enableMfaFor(idSeed);
  const beforeRow = await readRawRow(user.id);
  await asRawClient(stack.db).unsafe(`UPDATE read_user_mfa SET ${column} = $1 WHERE id = $2`, [
    GARBAGE,
    beforeRow.id,
  ]);

  const info: string[] = [];
  const warn: string[] = [];
  const capturingLog = {
    ...noopLog,
    info: (msg: string) => {
      info.push(msg);
    },
    warn: (msg: string) => {
      warn.push(msg);
    },
    child: () => capturingLog,
  };
  await mfaReencryptJob({}, jobCtx(capturingLog), stack.db);

  const completeLine = info.find((line) => line.includes("[auth-mfa:reencrypt] complete:"));
  if (!completeLine) throw new Error("job did not log a completion summary");
  const result = JSON.parse(completeLine.slice(completeLine.indexOf("{"))) as {
    migrated: number;
    failed: number;
    alreadyCurrent: number;
  };
  return { result, warn, afterRow: await readRawRow(user.id) };
}

describe("auth-mfa KEK-rotation job — unrecognized values are not silently skipped", () => {
  test("a non-envelope totpSecret is counted failed and left untouched", async () => {
    const { result, warn, afterRow } = await runJobOnCorruptedRow(2, "totp_secret");

    expect(result.migrated).toBe(0);
    expect(result.failed).toBe(1);
    expect(result.alreadyCurrent).toBe(0);
    expect(warn.find((line) => line.includes("not a current-cipher envelope"))).toBeDefined();
    expect(afterRow.totpSecret).toBe(GARBAGE);
  });

  test("a non-envelope recoveryCodes is counted failed and left untouched", async () => {
    const { result, afterRow } = await runJobOnCorruptedRow(3, "recovery_codes");

    expect(result.migrated).toBe(0);
    expect(result.failed).toBeGreaterThanOrEqual(1);
    expect(result.alreadyCurrent).toBe(0);
    expect(afterRow.recoveryCodes).toBe(GARBAGE);
  });
});

describe("auth-mfa KEK-rotation job — keyset paging", () => {
  test("a batch size smaller than the row count still rotates every enrollment", async () => {
    mutableProvider.replace(v1Provider());
    const first = await enableMfaFor(4);
    const second = await enableMfaFor(5);

    mutableProvider.replace(v2Provider());
    // maxFailures is generous: the shared stack still holds the garbage rows of the tests above.
    await mfaReencryptJob({ batchSize: 1, maxFailures: 100 }, jobCtx(), stack.db);

    for (const { user } of [first, second]) {
      expect(await totpKekVersion(user.id)).toBe(2);
    }
  });
});

describe("auth-mfa KEK-rotation job meets a write in flight", () => {
  const executor = createEventStoreExecutor(userMfaTable, userMfaEntity, {
    entityName: "user-mfa",
  });

  // The parallel write lands when the job wraps the first new envelope, so after it read the row.
  async function rotateWhileWriting(idSeed: number, changes: Record<string, string>) {
    mutableProvider.replace(v1Provider());
    const { user } = await enableMfaFor(idSeed);
    const before = await readRawRow(user.id);
    const provider = v2Provider();
    let interrupted = false;
    mutableProvider.replace({
      unwrapDek: provider.unwrapDek.bind(provider),
      currentVersion: provider.currentVersion.bind(provider),
      isAvailable: provider.isAvailable.bind(provider),
      wrapDek: async (dek, scope) => {
        if (!interrupted) {
          interrupted = true;
          const written = await executor.update(
            { id: before.id, changes },
            createSystemUser(user.tenantId),
            createTenantDb({
              db: stack.db,
              tenantId: user.tenantId,
              mode: "system",
              reason: "test writes an enrollment while the rotation runs",
            }),
            { skipOptimisticLock: true },
          );
          if (!written.isSuccess) throw new Error(`parallel write failed: ${written.error.code}`);
        }
        return provider.wrapDek(dek, scope);
      },
    });
    const warnings: string[] = [];
    const log = {
      ...noopLog,
      warn: (msg: string) => {
        warnings.push(msg);
      },
    };
    // maxFailures is generous: the shared stack still holds the garbage rows of the tests above.
    await mfaReencryptJob({ maxFailures: 100 }, jobCtx(log), stack.db);
    expect(interrupted).toBe(true);
    return {
      rowWarnings: warnings.filter((line) => line.includes(before.id)),
      after: await readRawRow(user.id),
      rowId: before.id,
    };
  }

  test("an enrollment the parallel write moved completely is no failure", async () => {
    const { rowWarnings, after } = await rotateWhileWriting(6, {
      totpSecret: "fresh-secret",
      recoveryCodes: "fresh-codes",
    });

    expect(JSON.parse(after.totpSecret).kekVersion).toBe(2);
    expect(JSON.parse(after.recoveryCodes).kekVersion).toBe(2);
    expect(rowWarnings).toEqual([]);
  });

  test("new recovery codes do not hide a TOTP secret that is still under the old key", async () => {
    const { rowWarnings, after, rowId } = await rotateWhileWriting(7, {
      recoveryCodes: "fresh-codes",
    });

    expect(JSON.parse(after.totpSecret).kekVersion).toBe(1);
    expect(rowWarnings).toEqual([`[auth-mfa:reencrypt] executor rejected row ${rowId}`]);
  });
});
