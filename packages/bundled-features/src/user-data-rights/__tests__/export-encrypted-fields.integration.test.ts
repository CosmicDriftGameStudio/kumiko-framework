// The export hooks read rows as they are stored; the person gets readable data nevertheless,
// or a marker where it cannot be decrypted, but never the ciphertext.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  configurePiiSubjectKms,
  InMemoryKmsAdapter,
  isPiiCiphertext,
} from "@cosmicdrift/kumiko-framework/crypto";
import {
  asRawClient,
  buildEntityTable,
  configureEntityFieldEncryption,
  createEventStoreExecutor,
  fetchOne,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createSystemUser,
  createTextField,
  defineFeature,
  EXT_USER_DATA,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { createInMemoryFileProvider, fileRefsTable } from "@cosmicdrift/kumiko-framework/files";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import {
  createTestEnvelopeCipher,
  expectSuccess,
  resetEntityFieldEncryptionCacheForTests,
  resetPiiSubjectKmsForTests,
  seedRowViaEventStore,
} from "@cosmicdrift/kumiko-testing/helpers";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import type { Account } from "../../__tests__/account-stage.ts";
import { tenantInvitationEntity, tenantInvitationsTable } from "../../tenant/index.ts";
import { fileRefExportHook } from "../../user-data-rights-defaults/hooks/file-ref.userdata-hook.ts";
import { tenantInvitationExportHook } from "../../user-data-rights-defaults/hooks/tenant-invitation.userdata-hook.ts";
import { runUserExport } from "../run-user-export.ts";
import { dataRightsSuite, encryptedAccounts, inDays, newTenantId } from "./data-rights-stage.ts";

const UNAVAILABLE = "[encrypted:unavailable]";
const NOTE = "my private vault note";
const API_KEY = "sk-live-export-secret-0001";
/** The connections of the KMS client pool. */
const KMS_POOL_SIZE = 4;

const vaultEntity = createEntity({
  name: "vault-note",
  table: "read_vault_notes",
  fields: {
    ownerId: createTextField({ required: true, personal: false, reason: "pseudonymous_fk" }),
    note: createTextField({ encrypted: true, personal: false, reason: "technical_reference" }),
    apiKey: createTextField({ personal: "tenant", find: "secret", writeOnly: true }),
  },
});
const vaultTable = buildEntityTable(vaultEntity);
const vault = defineFeature("vault", (r) => {
  r.applyExtension({
    name: EXT_USER_DATA,
    entity: r.entity(vaultEntity),
    export: async ({ db, userId: ownerId }) => ({
      entity: "vault-note",
      rows: await db.selectMany<Record<string, unknown>>(vaultTable, { ownerId }),
    }),
    delete: async () => undefined,
  });
});

const { stack, member, rowOf, storedFile } = dataRightsSuite({
  fileStore: createInMemoryFileProvider(),
  features: [vault],
});
encryptedAccounts();
beforeEach(() => configureEntityFieldEncryption(createTestEnvelopeCipher()));
afterEach(() => resetEntityFieldEncryptionCacheForTests());

const invitations = createEventStoreExecutor(tenantInvitationsTable, tenantInvitationEntity, {
  entityName: "tenant-invitation",
});
async function invite(email: string, tenantId: TenantId) {
  const db = createTenantDb({
    db: stack.db,
    tenantId,
    mode: "system",
    reason: "test invites into any tenant",
  });
  const invitation = { email, role: "Member", status: "pending", expiresAt: inDays(7) };
  const invitedBy = crypto.randomUUID();
  const created = await invitations.create(
    { ...invitation, invitedBy },
    createSystemUser(tenantId),
    db,
  );
  expectSuccess(created);
}

/** Alice in one tenant with a vault note, a file and invitations, all stored encrypted. */
async function aliceWithSecrets(): Promise<Account> {
  const tenantId = newTenantId();
  const alice = await member({ displayName: "Alice KMS", tenants: [tenantId] });
  const secrets = { ownerId: alice.id, note: NOTE, apiKey: API_KEY };
  await seedRowViaEventStore(stack.db, vaultTable, { tenantId, ...secrets });
  await storedFile(alice, tenantId, "alice-cv.pdf");
  await invite(alice.email, tenantId);
  await invite("bob.invite@example.com", tenantId);
  await invite(alice.email, newTenantId());
  return alice;
}

async function exportOf({ id: userId }: Account) {
  const { db, registry } = stack;
  const now = Temporal.Now.instant();
  const { tenants, fileRefs } = await runUserExport({ db, registry, userId, now });
  expect(tenants).toHaveLength(1);
  const rowsOf = (name: string) =>
    tenants.flatMap(({ entities }) => entities).find(({ entity }) => entity === name)?.rows;
  return {
    text: JSON.stringify({ tenants, fileRefs }),
    user: rowsOf("user"),
    vault: rowsOf("vault-note"),
    invitations: rowsOf("tenant-invitation"),
    files: fileRefs.map(({ fileName, zipPath }) => ({ fileName, zipPath })),
  };
}

test("the person gets plaintext, and of a write-only field only that it is set", async () => {
  const alice = await aliceWithSecrets();
  const { email, displayName } = await rowOf(alice);
  const invited = await asRawClient(stack.db).unsafe<{ email: string; email_bidx: string }>(
    "SELECT email, email_bidx FROM read_tenant_invitations",
  );
  expect(invited).toHaveLength(3);
  const file = await fetchOne<{ fileName: string }>(stack.db, fileRefsTable, {});
  const stored = [email, displayName, file?.fileName, ...invited.map((row) => row.email)];
  expect(stored.filter((value) => !isPiiCiphertext(value))).toStrictEqual([]);
  for (const row of invited) expect(row.email_bidx).toStartWith("kumiko-bidx:v1:");
  const secrets = JSON.stringify(await selectMany(stack.db, vaultTable));
  expect(secrets).not.toContain(NOTE);
  expect(secrets).not.toContain(API_KEY);

  const { text, ...exported } = await exportOf(alice);
  expect(exported).toMatchObject({
    user: [{ email: alice.email, displayName: "Alice KMS" }],
    vault: [{ note: NOTE, apiKey: true }],
    invitations: [{ email: alice.email }],
    files: [{ fileName: "alice-cv.pdf", zipPath: expect.stringContaining("alice-cv") }],
  });
  for (const hidden of ["kumiko-pii", API_KEY, "bob.invite@example.com"]) {
    expect(text).not.toContain(hidden);
  }
});

test("the file hook leaves the name encrypted in the export, the invitation hook does not", async () => {
  const { id: userId, tenantId, email } = await aliceWithSecrets();
  const db = createTenantDb({ db: stack.db, tenantId, mode: "tenant" });
  const context = { db, registry: stack.registry, tenantId, userId };
  const files = await fileRefExportHook(context);
  expect(isPiiCiphertext(files?.fileRefs?.[0]?.fileName)).toBe(true);
  expect((await tenantInvitationExportHook(context))?.rows).toMatchObject([{ email }]);
});

test("a marker stands where no key is configured", async () => {
  const alice = await aliceWithSecrets();
  resetPiiSubjectKmsForTests();
  resetEntityFieldEncryptionCacheForTests();
  const { text, user, vault: secrets } = await exportOf(alice);
  expect(user).toMatchObject([{ email: UNAVAILABLE }]);
  expect(secrets).toMatchObject([{ note: UNAVAILABLE }]);
  expect(text).not.toContain("kumiko-pii");
});

describe("many encrypted files", () => {
  class CountingKms extends InMemoryKmsAdapter {
    inFlight = 0;
    peak = 0;
    override async getKey(...args: Parameters<InMemoryKmsAdapter["getKey"]>) {
      this.inFlight += 1;
      this.peak = Math.max(this.peak, this.inFlight);
      try {
        await new Promise<void>((resolve) => setImmediate(resolve));
        return await super.getKey(...args);
      } finally {
        this.inFlight -= 1;
      }
    }
  }

  test("ask for no more keys at once than the KMS has connections", async () => {
    const kms = new CountingKms();
    configurePiiSubjectKms(kms);
    const alice = await member({ tenants: [newTenantId()] });
    const names = Array.from({ length: KMS_POOL_SIZE * 3 }, (_, index) => `pool-${index}.pdf`);
    for (const name of names) await storedFile(alice, alice.tenantId, name);
    kms.peak = 0;
    const { files } = await exportOf(alice);
    expect(files.map(({ fileName }) => fileName).sort()).toEqual([...names].sort());
    expect(kms.peak).toBeGreaterThan(0);
    expect(kms.peak).toBeLessThanOrEqual(KMS_POOL_SIZE);
  });
});
