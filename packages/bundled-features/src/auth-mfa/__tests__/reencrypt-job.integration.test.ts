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

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";

import {
  asRawClient,
  configureEntityFieldEncryption,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import type { JobContext } from "@cosmicdrift/kumiko-framework/engine";
import { rebuildProjection } from "@cosmicdrift/kumiko-framework/pipeline";
import {
  createEnvelopeCipher,
  createEnvMasterKeyProvider,
} from "@cosmicdrift/kumiko-framework/secrets";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { createMutableMasterKeyProvider } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { createConfigFeature } from "../../config/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { configValuesTable } from "../../config/table.ts";
import { createTenantFeature } from "../../tenant/index.ts";
import { createUserFeature } from "../../user/feature.ts";
import { userEntity } from "../../user/schema/user.ts";
import { base32Decode } from "../base32.ts";
import { createAuthMfaFeature } from "../feature.ts";
import { mfaReencryptJob } from "../handlers/reencrypt.job.ts";
import { userMfaEntity, userMfaTable } from "../schema/user-mfa.ts";
import { userMfaEmailEntity } from "../schema/user-mfa-email.ts";
import { currentTotpCode } from "../totp.ts";
import { AuthMfaHandlers } from "../web/constants.ts";

const SETUP_TOKEN_SECRET = "test-setup-token-secret-do-not-use-in-prod";
const CHALLENGE_TOKEN_SECRET = "test-mfa-challenge-secret-at-least-32-bytes!!";

let stack: TestStack;
const v1Key = randomBytes(32).toString("base64");
const v2Key = randomBytes(32).toString("base64");
const mutableProvider = createMutableMasterKeyProvider(
  createEnvMasterKeyProvider({
    env: {
      KUMIKO_SECRETS_MASTER_KEY_V1: v1Key,
      KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
    },
  }),
);

beforeAll(async () => {
  const cipher = createEnvelopeCipher(mutableProvider, {});
  configureEntityFieldEncryption(cipher);
  const resolver = createConfigResolver({ cipher });
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createAuthMfaFeature({
        setupTokenSecret: SETUP_TOKEN_SECRET,
        issuer: "Kumiko Test",
        challengeTokenSecret: CHALLENGE_TOKEN_SECRET,
      }),
    ],
    masterKeyProvider: mutableProvider,
    extraContext: { configResolver: resolver, configEncryption: cipher },
  });
  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafeCreateEntityTable(stack.db, userMfaEntity);
  await unsafeCreateEntityTable(stack.db, userMfaEmailEntity);
  await unsafePushTables(stack.db, { configValuesTable });
});

afterAll(async () => {
  await stack.cleanup();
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
  info: () => {},
  warn: () => {},
  error: () => {},
  debug: () => {},
  child: () => noopLog,
};

function jobCtx(): JobContext {
  return {
    db: stack.db,
    registry: stack.registry,
    services: { masterKeyProvider: mutableProvider, extensions: {} },
    lifecycle: {},
    obs: { log: noopLog },
  } as unknown as JobContext; // @cast-boundary test-seam — job only reads db/registry/masterKeyProvider/log
}

describe("auth-mfa KEK-rotation job", () => {
  test("rotation rewraps totpSecret onto the current KEK, and a full projection rebuild still decrypts correctly", async () => {
    const user = createTestUser({ id: 1, roles: ["User"] });
    const start = await stack.http.writeOk<{ setupToken: string; otpauthUri: string }>(
      AuthMfaHandlers.enableStart,
      { accountLabel: "user-1@example.com" },
      user,
    );
    const secretParam = new URLSearchParams(start.otpauthUri.split("?")[1]).get("secret") ?? "";
    const secret = base32Decode(secretParam);
    await stack.http.writeOk(
      AuthMfaHandlers.enableConfirm,
      { setupToken: start.setupToken, code: currentTotpCode(secret) },
      user,
    );

    const beforeRow = await readRawRow(user.id);
    expect(JSON.parse(beforeRow.totpSecret).kekVersion).toBe(1);

    // Simulate "ops added a new master key version and flipped CURRENT=2" —
    // same simulate-rotation-without-restart helper secrets/rotate uses.
    mutableProvider.replace(
      createEnvMasterKeyProvider({
        env: {
          KUMIKO_SECRETS_MASTER_KEY_V1: v1Key,
          KUMIKO_SECRETS_MASTER_KEY_V2: v2Key,
          KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "2",
        },
      }),
    );

    await mfaReencryptJob({}, jobCtx(), stack.db);

    const afterJobRow = await readRawRow(user.id);
    expect(JSON.parse(afterJobRow.totpSecret).kekVersion).toBe(2);

    // The regression guard: rebuild the projection from scratch (replays
    // every event for this aggregate) and confirm it still lands on the
    // V2 envelope — NOT a resurrected V1 wrap from the original
    // enable-confirm event.
    await rebuildProjection("auth-mfa:projection:user-mfa-entity", {
      db: stack.db,
      registry: stack.registry,
    });

    const afterRebuildRow = await readRawRow(user.id);
    expect(JSON.parse(afterRebuildRow.totpSecret).kekVersion).toBe(2);

    // Decrypt-level proof, not just the version tag: a valid TOTP code
    // against the post-rebuild secret still verifies — the plaintext
    // survived rotation + rebuild byte-identically. disable() decrypts
    // totpSecret to check the code, so a decrypt failure (wrong key)
    // would surface here as invalid_totp_code or a hard error, not a
    // silent pass.
    await stack.http.writeOk(AuthMfaHandlers.disable, { code: currentTotpCode(secret) }, user);
  });
});

describe("auth-mfa KEK-rotation job — unrecognized values are not silently skipped", () => {
  test("a non-envelope totpSecret is counted failed, never alreadyCurrent, and is left untouched", async () => {
    // Reset provider to V1 so a freshly-enabled row is "current" (nothing to
    // rotate) — the garbage field is the only failure we expect.
    mutableProvider.replace(
      createEnvMasterKeyProvider({
        env: {
          KUMIKO_SECRETS_MASTER_KEY_V1: v1Key,
          KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
        },
      }),
    );

    const user = createTestUser({ id: 2, roles: ["User"] });
    const start = await stack.http.writeOk<{ setupToken: string; otpauthUri: string }>(
      AuthMfaHandlers.enableStart,
      { accountLabel: "user-2@example.com" },
      user,
    );
    const secretParam = new URLSearchParams(start.otpauthUri.split("?")[1]).get("secret") ?? "";
    const secret = base32Decode(secretParam);
    await stack.http.writeOk(
      AuthMfaHandlers.enableConfirm,
      { setupToken: start.setupToken, code: currentTotpCode(secret) },
      user,
    );

    const beforeRow = await readRawRow(user.id);
    const garbage = "not-a-stored-envelope";
    await asRawClient(stack.db).unsafe(`UPDATE read_user_mfa SET totp_secret = $1 WHERE id = $2`, [
      garbage,
      beforeRow.id,
    ]);

    type CapturedLog = { info: string[]; warn: string[] };
    const captured: CapturedLog = { info: [], warn: [] };
    const capturingLog = {
      info: (msg: string) => {
        captured.info.push(msg);
      },
      warn: (msg: string) => {
        captured.warn.push(msg);
      },
      error: () => {},
      debug: () => {},
      child: () => capturingLog,
    };

    await mfaReencryptJob(
      {},
      {
        db: stack.db,
        registry: stack.registry,
        services: { masterKeyProvider: mutableProvider, extensions: {} },
        lifecycle: {},
        obs: { log: capturingLog },
      } as unknown as JobContext,
      stack.db,
    );

    const completeLine = captured.info.find((line) =>
      line.includes("[auth-mfa:reencrypt] complete:"),
    );
    if (!completeLine) throw new Error("job did not log a completion summary");
    const result = JSON.parse(completeLine.slice(completeLine.indexOf("{"))) as {
      migrated: number;
      failed: number;
      alreadyCurrent: number;
    };
    expect(result.migrated).toBe(0);
    expect(result.failed).toBe(1);
    expect(result.alreadyCurrent).toBe(0);

    const rejectedWarning = captured.warn.find((line) =>
      line.includes("not a current-cipher envelope"),
    );
    expect(rejectedWarning).toBeDefined();

    const afterRow = await readRawRow(user.id);
    expect(afterRow.totpSecret).toBe(garbage);
  });

  test("a non-envelope recoveryCodes is counted failed, never alreadyCurrent, and is left untouched", async () => {
    mutableProvider.replace(
      createEnvMasterKeyProvider({
        env: {
          KUMIKO_SECRETS_MASTER_KEY_V1: v1Key,
          KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
        },
      }),
    );

    const user = createTestUser({ id: 3, roles: ["User"] });
    const start = await stack.http.writeOk<{ setupToken: string; otpauthUri: string }>(
      AuthMfaHandlers.enableStart,
      { accountLabel: "user-3@example.com" },
      user,
    );
    const secretParam = new URLSearchParams(start.otpauthUri.split("?")[1]).get("secret") ?? "";
    const secret = base32Decode(secretParam);
    await stack.http.writeOk(
      AuthMfaHandlers.enableConfirm,
      { setupToken: start.setupToken, code: currentTotpCode(secret) },
      user,
    );

    const beforeRow = await readRawRow(user.id);
    const garbage = "not-a-stored-envelope";
    await asRawClient(stack.db).unsafe(
      `UPDATE read_user_mfa SET recovery_codes = $1 WHERE id = $2`,
      [garbage, beforeRow.id],
    );

    type CapturedLog = { info: string[]; warn: string[] };
    const captured: CapturedLog = { info: [], warn: [] };
    const capturingLog = {
      info: (msg: string) => {
        captured.info.push(msg);
      },
      warn: (msg: string) => {
        captured.warn.push(msg);
      },
      error: () => {},
      debug: () => {},
      child: () => capturingLog,
    };

    await mfaReencryptJob(
      {},
      {
        db: stack.db,
        registry: stack.registry,
        services: { masterKeyProvider: mutableProvider, extensions: {} },
        lifecycle: {},
        obs: { log: capturingLog },
      } as unknown as JobContext,
      stack.db,
    );

    const completeLine = captured.info.find((line) =>
      line.includes("[auth-mfa:reencrypt] complete:"),
    );
    if (!completeLine) throw new Error("job did not log a completion summary");
    const result = JSON.parse(completeLine.slice(completeLine.indexOf("{"))) as {
      migrated: number;
      failed: number;
      alreadyCurrent: number;
    };
    expect(result.migrated).toBe(0);
    expect(result.failed).toBeGreaterThanOrEqual(1);
    expect(result.alreadyCurrent).toBe(0);

    const afterRow = await readRawRow(user.id);
    expect(afterRow.recoveryCodes).toBe(garbage);
  });
});

describe("auth-mfa KEK-rotation job — keyset paging", () => {
  test("a batch size smaller than the row count still rotates every enrollment", async () => {
    mutableProvider.replace(
      createEnvMasterKeyProvider({
        env: {
          KUMIKO_SECRETS_MASTER_KEY_V1: v1Key,
          KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
        },
      }),
    );

    async function enableMfaFor(user: ReturnType<typeof createTestUser>): Promise<void> {
      const start = await stack.http.writeOk<{ setupToken: string; otpauthUri: string }>(
        AuthMfaHandlers.enableStart,
        { accountLabel: `user-${user.id}@example.com` },
        user,
      );
      const secretParam = new URLSearchParams(start.otpauthUri.split("?")[1]).get("secret") ?? "";
      await stack.http.writeOk(
        AuthMfaHandlers.enableConfirm,
        { setupToken: start.setupToken, code: currentTotpCode(base32Decode(secretParam)) },
        user,
      );
    }

    const first = createTestUser({ id: 4, roles: ["User"] });
    const second = createTestUser({ id: 5, roles: ["User"] });
    await enableMfaFor(first);
    await enableMfaFor(second);

    mutableProvider.replace(
      createEnvMasterKeyProvider({
        env: {
          KUMIKO_SECRETS_MASTER_KEY_V1: v1Key,
          KUMIKO_SECRETS_MASTER_KEY_V2: v2Key,
          KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "2",
        },
      }),
    );

    // maxFailures is generous: the shared stack still holds the garbage rows of the tests above.
    await mfaReencryptJob({ batchSize: 1, maxFailures: 100 }, jobCtx(), stack.db);

    for (const user of [first, second]) {
      expect(JSON.parse((await readRawRow(user.id)).totpSecret).kekVersion).toBe(2);
    }
  });
});
