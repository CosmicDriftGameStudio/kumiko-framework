import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { configureBlindIndexKey } from "@cosmicdrift/kumiko-framework/crypto";
import {
  createEventStoreExecutor,
  selectMany,
  WritePurposes,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  SYSTEM_TENANT_ID,
  type UserDataHookCtx,
} from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import {
  createFilesFeature,
  createInMemoryFileProvider,
  fileRefEntity,
  fileRefsTable,
} from "@cosmicdrift/kumiko-framework/files";
import { FORGOTTEN_KEYS_CONSUMER_NAME } from "@cosmicdrift/kumiko-framework/pipeline";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  createTenantDb,
  resetBlindIndexKeyForTests,
  resetTestTables,
  runJob,
  setupTestStackForSuite,
  subjectKeysForEachTest,
} from "@cosmicdrift/kumiko-testing/helpers";
import { drainEventConsumers } from "@cosmicdrift/kumiko-testing/stack";
import { PDFDocument } from "pdf-lib";
import { identityFeatures, userDataRightsFeatures } from "../../__tests__/feature-bundles.ts";
import { createConfigAccessorFactory, createConfigResolver } from "../../config/index.ts";
import { createRendererFoundationFeature } from "../../renderer-foundation/index.ts";
import { createRendererPuppeteerClientFeature } from "../../renderer-puppeteer-client/feature.ts";
import {
  eraseOnlyRecordKey,
  eraseUserKey,
  readableEventsOf,
  snapshotCountOf,
  snapshotFeature,
  storeSnapshot,
} from "../../shared/__tests__/readable-events.ts";
import { createTemplateResolverFeature } from "../../template-resolver/index.ts";
import { userTable } from "../../user/index.ts";
import { seedUser } from "../../user/seeding.ts";
import { signatureRequestTable, signatureSignerTable, signerExecutor } from "../entity.ts";
import { createSignatureFeature } from "../feature.ts";
import { ANONYMIZED_SIGNER_NAME, signatureDeleteHook } from "../user-data.ts";
import {
  SIGNATURE_SIGNER_ENTITY,
  SignatureHandlers,
  SignatureJobs,
  SignatureQueries,
} from "../web/constants.ts";
import { makePng, toBase64 } from "./png-fixture.ts";
import { leaseFeature, signaturesOf } from "./signature-stage.ts";

const JOB = "signature:job:erase-keys-of-forgotten-signers";
const TENANT = testTenantId(7);
const USER = createTestUser({ id: 1, tenantId: TENANT, roles: ["TenantAdmin"] });

const provider = createInMemoryFileProvider();
const fileRefExecutor = createEventStoreExecutor(fileRefsTable, fileRefEntity, {
  entityName: "fileRef",
});

const stack = setupTestStackForSuite(() => {
  const resolver = createConfigResolver();
  return {
    features: [
      ...identityFeatures(),
      ...userDataRightsFeatures(),
      createFilesFeature(),
      leaseFeature,
      snapshotFeature,
      createTemplateResolverFeature(),
      createRendererFoundationFeature(),
      createRendererPuppeteerClientFeature(),
      createSignatureFeature({
        hostEntities: ["lease"],
        retention: { keepFor: "10y", unfinishedKeepFor: "0h" },
        linkSecret: "test-link-secret-with-enough-length-0123456789",
        signaturePageUrl: "https://app.example/sign",
        deliverLink: async () => {},
      }),
    ],
    systemHooks: ["sse", "search", "forgotten-keys"],
    files: { storageProvider: provider },
    extraContext: (deps) => ({
      configResolver: resolver,
      configAccessorFactory: createConfigAccessorFactory(deps.registry, resolver),
    }),
    jobs: {
      scheduleCronJobs: false,
      consumerLane: "worker",
      getActiveTenantIds: async () => [TENANT],
    },
    anonymousAccess: { defaultTenantId: SYSTEM_TENANT_ID },
  };
});
const keys = subjectKeysForEachTest();
const destroyForgottenKeys = () => drainEventConsumers(stack, [FORGOTTEN_KEYS_CONSUMER_NAME]);

beforeAll(() => configureBlindIndexKey(Buffer.alloc(32, 7).toString("base64")));
afterAll(() => resetBlindIndexKeyForTests());
beforeEach(() =>
  resetTestTables(stack.db, [
    userTable,
    signatureRequestTable,
    signatureSignerTable,
    fileRefsTable,
    eventsTable,
  ]),
);

function tenantDb() {
  return createTenantDb({
    db: stack.db,
    tenantId: TENANT,
    mode: "system",
    reason: "test seeds and erases signature data of its tenant",
  });
}

async function seedDocument(): Promise<string> {
  const pdf = await PDFDocument.create();
  pdf.addPage();
  const content = await pdf.save();
  const storageKey = `${TENANT}/signature/contract-${crypto.randomUUID()}.pdf`;
  await provider.write(storageKey, content, "application/pdf");
  const created = await fileRefExecutor.create(
    {
      storageKey,
      fileName: "contract.pdf",
      mimeType: "application/pdf",
      size: content.length,
    },
    USER,
    tenantDb(),
  );
  if (!created.isSuccess) throw new Error(`fileRef create failed: ${created.error.message}`);
  return String(created.data.id);
}

async function requestWithAdaAndGrace() {
  const { requestId, signerIds } = await stack.http.writeOk<{
    requestId: string;
    signerIds: [string, string];
  }>(
    SignatureHandlers.request,
    {
      documentFileId: await seedDocument(),
      title: "Rental agreement",
      subjectType: "lease",
      subjectId: "lease-1",
      hostType: "lease",
      hostId: await signaturesOf(stack, USER).lease(),
      signers: [
        { name: "Ada", email: "ada@example.test" },
        { name: "Grace", email: "grace@example.test" },
      ],
    },
    USER,
  );
  const [ada, grace] = signerIds;
  return { requestId, ada, grace };
}

const liveFiles = () =>
  selectMany<{ id: string; storageKey: string }>(stack.db, fileRefsTable, { isDeleted: false });
const liveFileIds = async () => (await liveFiles()).map((file) => file.id);

/** Signs in person and returns the stored image. */
async function sign(signerId: string) {
  const before = await liveFileIds();
  await stack.http.writeOk(
    SignatureHandlers.signInPerson,
    { signerId, imagePngBase64: toBase64(makePng()) },
    USER,
  );
  const image = (await liveFiles()).find((file) => !before.includes(file.id));
  if (image === undefined) throw new Error("signing stored no image");
  return image;
}

async function accountOfAda(): Promise<UserDataHookCtx> {
  const user = await seedUser(stack.db, {
    email: "ada@example.test",
    displayName: "Account",
    passwordHash: "hashed",
    emailVerified: true,
  });
  return {
    db: tenantDb(),
    registry: stack.registry,
    tenantId: TENANT,
    userId: user.id,
    buildStorageProvider: async () => provider,
  };
}

async function anonymizeTheOldWay(id: string): Promise<void> {
  const anonymized = await signerExecutor.update(
    { id, changes: { name: ANONYMIZED_SIGNER_NAME, email: null } },
    createSystemUser(TENANT),
    tenantDb(),
    { skipOptimisticLock: true, writePurpose: WritePurposes.erasure },
  );
  expect(anonymized.isSuccess).toBe(true);
  await eraseOnlyRecordKey(SIGNATURE_SIGNER_ENTITY, id);
}

async function signersShownFor(requestId: string) {
  const shown = await stack.http.queryOk<{ rows: { id: string; name: string; email: unknown }[] }>(
    SignatureQueries.signerList,
    { filter: { field: "requestId", op: "eq", value: requestId } },
    USER,
  );
  return new Map(shown.rows.map((row) => [row.id, { name: row.name, email: row.email }]));
}

const snapshotOfSigner = (id: string) => storeSnapshot(stack, USER, SIGNATURE_SIGNER_ENTITY, id);

const readable = (id: string) => readableEventsOf(stack.db, id);

describe("an erased signer", () => {
  test("is unreadable in its events after the person's account was deleted", async () => {
    const { ada, grace } = await requestWithAdaAndGrace();
    expect(await readable(ada)).toContain("ada@example.test");

    await signatureDeleteHook(await accountOfAda(), "delete");
    await destroyForgottenKeys();

    expect(await readable(ada)).not.toMatch(/Ada|ada@/);
    expect(await readable(grace)).toContain("grace@example.test");
  });

  test("is unreadable after an admin forgot the signer", async () => {
    const { ada, grace } = await requestWithAdaAndGrace();

    await stack.http.writeOk(SignatureHandlers.forgetSigner, { signerId: ada }, USER);
    await destroyForgottenKeys();

    expect(await readable(ada)).not.toMatch(/Ada|ada@/);
    expect(await readable(grace)).toContain("grace@example.test");
  });

  test("shows as anonymized in a request that stays readable", async () => {
    const { requestId, ada, grace } = await requestWithAdaAndGrace();

    await signatureDeleteHook(await accountOfAda(), "anonymize");

    expect(await readable(ada)).not.toMatch(/Ada|ada@/);
    expect(await readable(grace)).toContain("grace@example.test");
    const shown = await signersShownFor(requestId);
    expect(shown.get(ada)).toEqual({ name: ANONYMIZED_SIGNER_NAME, email: null });
    expect(shown.get(grace)).toEqual({ name: "Grace", email: "grace@example.test" });
    const detail = await stack.http.queryOk<{ title: string }>(
      SignatureQueries.detail,
      { id: requestId },
      USER,
    );
    expect(detail.title).toBe("Rental agreement");
    const list = await stack.http.queryOk<{ rows: { id: string }[] }>(
      SignatureQueries.list,
      {},
      USER,
    );
    expect(list.rows.map((row) => row.id)).toEqual([requestId]);
  });

  test.each(["delete", "anonymize"] as const)(
    "loses the drawn signature under %s, another signer keeps theirs",
    async (strategy) => {
      const { ada, grace } = await requestWithAdaAndGrace();
      const imageOfAda = await sign(ada);
      const imageOfGrace = await sign(grace);
      const account = await accountOfAda();

      await signatureDeleteHook(account, strategy);

      expect(await provider.exists(imageOfAda.storageKey)).toBe(false);
      expect(await liveFileIds()).not.toContain(imageOfAda.id);
      expect(await provider.exists(imageOfGrace.storageKey)).toBe(true);
      expect(await liveFileIds()).toContain(imageOfGrace.id);
    },
  );

  test("leaves no snapshot behind, a kept signer keeps theirs", async () => {
    const { ada, grace } = await requestWithAdaAndGrace();
    await snapshotOfSigner(ada);
    await snapshotOfSigner(grace);

    await signatureDeleteHook(await accountOfAda(), "anonymize");

    expect(await snapshotCountOf(stack.db, ada)).toBe(0);
    expect(await snapshotCountOf(stack.db, grace)).toBe(1);
  });

  test("is anonymized by a second run after the first was rolled back with the key already gone", async () => {
    const { requestId, ada, grace } = await requestWithAdaAndGrace();
    await sign(ada);
    await eraseUserKey(ada);

    await signatureDeleteHook(await accountOfAda(), "anonymize");

    const shown = await signersShownFor(requestId);
    expect(shown.get(ada)).toEqual({ name: ANONYMIZED_SIGNER_NAME, email: null });
    expect(shown.get(grace)).toEqual({ name: "Grace", email: "grace@example.test" });
    expect(await readable(ada)).not.toMatch(/Ada|ada@/);
  });

  test("is unreadable after the daily job cleaned up a request that never completed", async () => {
    const { requestId, ada, grace } = await requestWithAdaAndGrace();
    await stack.http.writeOk(SignatureHandlers.cancel, { requestId }, USER);

    await runJob(stack, SignatureJobs.eraseUnfinishedSigners, { tenantId: TENANT });

    expect(await readable(ada)).not.toMatch(/Ada|ada@/);
    expect(await readable(grace)).not.toMatch(/grace/i);
    expect((await signersShownFor(requestId)).get(ada)?.name).toBe(ANONYMIZED_SIGNER_NAME);
  });

  test("is unreadable after the next daily job when an earlier one anonymized the signer but kept the key", async () => {
    const { requestId, ada } = await requestWithAdaAndGrace();
    await stack.http.writeOk(SignatureHandlers.cancel, { requestId }, USER);
    await anonymizeTheOldWay(ada);
    expect(await readable(ada)).toContain("ada@example.test");

    await runJob(stack, SignatureJobs.eraseUnfinishedSigners, { tenantId: TENANT });

    expect(await readable(ada)).not.toMatch(/Ada|ada@/);
    expect((await signersShownFor(requestId)).get(ada)?.name).toBe(ANONYMIZED_SIGNER_NAME);
  });
});

describe("the one-off job for signers anonymized earlier", () => {
  test("destroys their keys, only those, and changes nothing when it runs again", async () => {
    const { requestId, ada, grace } = await requestWithAdaAndGrace();
    await anonymizeTheOldWay(ada);
    expect(await readable(ada)).toContain("ada@example.test");

    const expectOnlyAdaUnreadable = async () => {
      expect(await readable(ada)).not.toMatch(/Ada|ada@/);
      expect(await readable(grace)).toContain("grace@example.test");
      expect(await keys.keyState({ kind: "user", userId: grace })).toBe("usable");
    };
    await runJob(stack, JOB, { tenantId: TENANT });
    await expectOnlyAdaUnreadable();
    await runJob(stack, JOB, { tenantId: TENANT });
    await expectOnlyAdaUnreadable();
    expect((await signersShownFor(requestId)).get(ada)?.name).toBe(ANONYMIZED_SIGNER_NAME);
  });

  test("removes their snapshots, only those", async () => {
    const { ada, grace } = await requestWithAdaAndGrace();
    await snapshotOfSigner(ada);
    await snapshotOfSigner(grace);
    await anonymizeTheOldWay(ada);

    await runJob(stack, JOB, { tenantId: TENANT });

    expect(await snapshotCountOf(stack.db, ada)).toBe(0);
    expect(await snapshotCountOf(stack.db, grace)).toBe(1);
  });

  test("keeps the key of a signer whose erasure was rolled back after its record key was gone", async () => {
    const { ada } = await requestWithAdaAndGrace();
    await eraseOnlyRecordKey(SIGNATURE_SIGNER_ENTITY, ada);

    await runJob(stack, JOB, { tenantId: TENANT });

    expect(await readable(ada)).toContain("ada@example.test");
  });
});
