import { afterEach, beforeEach, expect } from "bun:test";
import {
  configureBlindIndexKey,
  configuredPiiSubjectKms,
  decryptPiiFieldValues,
  isPiiCiphertext,
  PII_ERASED_SENTINEL,
} from "@cosmicdrift/kumiko-framework/crypto";
import { createEventStoreExecutor, fetchOne, selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  bridgeStub,
  type FeatureDefinition,
  type JobContext,
  SYSTEM_TENANT_ID,
  SYSTEM_USER_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  createFilesFeature,
  type FileStorageProvider,
  fileRefEntity,
  fileRefsTable,
} from "@cosmicdrift/kumiko-framework/files";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import {
  emptyStackBeforeEachTest,
  outcomeOf,
  resetBlindIndexKeyForTests,
  seedRowViaEventStore,
  setupTestStackForSuite,
  storedEvents,
  subjectKeysForEachTest,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStackOptions } from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import { type Account, postAnonymously } from "../../__tests__/account-stage.ts";
import { identityFeatures, userDataRightsFeatures } from "../../__tests__/feature-bundles.ts";
import {
  authMailRendererFeatures,
  seedAuthMailTemplates,
} from "../../auth-email-password/__tests__/auth-mail-stack.ts";
import {
  createChannelEmailFeature,
  createInMemoryTransport,
  type EmailChannelOptions,
  type EmailMessage,
} from "../../channel-email/index.ts";
import { createConfigAccessorFactory } from "../../config/feature.ts";
import { createConfigResolver } from "../../config/index.ts";
import { tenantRetentionOverrideTable } from "../../data-retention/index.ts";
import { createDeliveryFeature, createDeliveryTestContext } from "../../delivery/index.ts";
import {
  createFileFoundationFeature,
  makeTenantStorageProviderResolver,
} from "../../file-foundation/index.ts";
import { seedTenantMembership } from "../../tenant/seeding.ts";
import { USER_STATUS, userTable } from "../../user/index.ts";
import { createUserDataRightsDefaultsFeature } from "../../user-data-rights-defaults/index.ts";
import { createUserDataRightsFeature } from "../feature.ts";
import type { UserDataRightsOptions } from "../options.ts";
import { runForgetCleanup } from "../run-forget-cleanup.ts";
import { UserDataRightsJobs } from "../web/constants.ts";
import { createTestFileProviderFeature } from "./forget-test-helpers.ts";

type ForgetArgs = Parameters<typeof runForgetCleanup>[0];
type CallbackArgs<Name extends keyof UserDataRightsOptions> = Parameters<
  Extract<UserDataRightsOptions[Name], (args: never) => unknown>
>[0];

export type MemberOptions = {
  readonly id?: string;
  readonly email?: string;
  readonly displayName?: string;
  readonly locale?: string | null;
  readonly status?: string;
  readonly gracePeriodEnd?: Temporal.Instant | null;
  /** The tenants the account is a member of; without any it is an orphan. */
  readonly tenants?: readonly TenantId[];
};

export type DataRightsSuiteOptions = Omit<TestStackOptions, "features"> & {
  readonly rights?: UserDataRightsOptions;
  /** Collects what the app callbacks get, instead of sending the default mails. */
  readonly collectCallbacks?: boolean;
  readonly features?: readonly FeatureDefinition[];
  /** App-wide config values by qualified key. */
  readonly config?: Readonly<Record<string, string>>;
  /** Mounts files with this store as the provider of every tenant, and the default hooks. */
  readonly fileStore?: FileStorageProvider;
  /** Mounts delivery and the email channel; `sent` has the mails. */
  readonly delivery?: boolean | Pick<EmailChannelOptions, "tenantTransport">;
};

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const BLIND_INDEX_KEY = Buffer.alloc(32, 7).toString("base64");
const FORGET_GRANT = {
  reason: "executes overdue Art.17 forget requests across every tenant",
  grants: ["unsafeRaw"],
} as const;

export const newTenantId = (): TenantId => userOfNewTenant().tenantId;
export const inDays = (days: number) =>
  Temporal.Instant.fromEpochMilliseconds(Date.now() + days * DAY_MS);
export const daysUntil = (instant: string) =>
  (Temporal.Instant.from(instant).epochMilliseconds - Date.now()) / DAY_MS;
export const aMinuteAgo = () => inDays(-MINUTE_MS / DAY_MS);

/** The token a mailed link carries in its fragment; the link has to lead to `page`. */
export function tokenOf(link: string | undefined, page: string): string {
  if (!link?.startsWith(`${page}#token=`)) throw new Error(`no link to ${page}: ${link}`);
  const token = new URLSearchParams(new URL(link).hash.slice(1)).get("token");
  if (!token) throw new Error(`the link to ${page} has no token`);
  return token;
}

const fileExecutor = createEventStoreExecutor(fileRefsTable, fileRefEntity, {
  entityName: "fileRef",
});

/** A stack with the data rights of a user, emptied before each test. */
export function dataRightsSuite(options: DataRightsSuiteOptions = {}) {
  const {
    rights,
    collectCallbacks,
    features = [],
    config = {},
    fileStore,
    delivery,
    extraContext,
    ...stackOptions
  } = options;
  const appOverrides = new Map(Object.entries(config));
  if (fileStore) appOverrides.set("file-foundation:config:provider", "test");
  const configResolver = createConfigResolver({ appOverrides });
  const transport = createInMemoryTransport();
  const deletionRequested: CallbackArgs<"sendDeletionRequestedEmail">[] = [];
  const exportReady: CallbackArgs<"sendExportReadyEmail">[] = [];
  const exportFailed: CallbackArgs<"sendExportFailedEmail">[] = [];
  const failing = new Set<"deletionRequested">();
  const callbacks: UserDataRightsOptions = {
    sendDeletionRequestedEmail: async (args) => {
      deletionRequested.push(args);
      if (failing.has("deletionRequested")) throw new Error("mail server down");
    },
    sendExportReadyEmail: async (args) => void exportReady.push(args),
    sendExportFailedEmail: async (args) => void exportFailed.push(args),
  };

  const stack = setupTestStackForSuite(() => ({
    ...stackOptions,
    features: [
      ...identityFeatures(),
      ...userDataRightsFeatures().filter(({ name }) => name !== "user-data-rights"),
      createUserDataRightsFeature({ ...(collectCallbacks && callbacks), ...rights }),
      ...(fileStore
        ? [
            createFilesFeature(),
            createFileFoundationFeature(),
            createTestFileProviderFeature(fileStore),
            createUserDataRightsDefaultsFeature(),
          ]
        : []),
      ...(delivery
        ? [
            createDeliveryFeature(),
            createChannelEmailFeature({
              transport,
              resolveEmail: async () => null,
              ...(delivery !== true && delivery),
            }),
            ...authMailRendererFeatures(),
          ]
        : []),
      ...features,
    ],
    extraContext: (deps) => ({
      configResolver,
      configAccessorFactory: createConfigAccessorFactory(deps.registry, configResolver),
      ...(delivery && createDeliveryTestContext(deps)),
      ...(typeof extraContext === "function" ? extraContext(deps) : extraContext),
    }),
  }));
  emptyStackBeforeEachTest(stack);
  beforeEach(async () => {
    if (delivery) await seedAuthMailTemplates(stack);
    for (const mails of [transport.sent, deletionRequested, exportReady, exportFailed]) {
      mails.length = 0;
    }
    failing.clear();
  });

  let members = 0;
  async function member(fields: MemberOptions = {}): Promise<Account> {
    members += 1;
    const { tenants = [], email = `member-${members}@example.com`, ...columns } = fields;
    const session = userOfNewTenant(["Member"]);
    const id = fields.id ?? session.id;
    await seedRowViaEventStore(stack.db, userTable, {
      displayName: `Member ${members}`,
      passwordHash: "hashed",
      locale: "de",
      emailVerified: true,
      roles: ["Member"],
      status: USER_STATUS.Active,
      gracePeriodEnd: null,
      ...columns,
      id,
      email,
    });
    for (const tenantId of tenants) {
      await seedTenantMembership(stack.db, { userId: id, tenantId, roles: ["Member"] });
    }
    return { ...session, id, tenantId: tenants[0] ?? session.tenantId, email };
  }

  async function rowOf({ id }: { readonly id: string }) {
    const row = await fetchOne<{
      email: string;
      displayName: string;
      passwordHash: string | null;
      status: string;
      gracePeriodEnd: Temporal.Instant | null;
    }>(stack.db, userTable, { id });
    if (!row) throw new Error(`no row of user ${id}`);
    const { email, displayName, passwordHash, status, gracePeriodEnd } = row;
    return {
      email,
      displayName,
      passwordHash,
      status,
      gracePeriodEnd: gracePeriodEnd?.toString() ?? null,
    };
  }

  return {
    stack,
    configResolver,
    /** Mails that went out through delivery. */
    sent: transport.sent as readonly EmailMessage[],
    transport,
    deletionRequested,
    exportReady,
    exportFailed,
    failing,
    member,
    /** A member whose grace period ended a minute ago. */
    dueMember: (fields: MemberOptions = {}) =>
      member({
        status: USER_STATUS.DeletionRequested,
        gracePeriodEnd: aMinuteAgo(),
        tenants: [newTenantId()],
        ...fields,
      }),
    rowOf,
    statusOf: async (user: { readonly id: string }) => (await rowOf(user)).status,

    anonymously: (type: string, payload: object) =>
      postAnonymously(stack, "/api/write", { type, payload }),
    outcome: async (type: string, payload: object, as: Account) =>
      outcomeOf(await stack.http.write(type, payload, as)),

    /** Without a run of its own for the binary: `store` keeps it, the row belongs to `owner`. */
    async storedFile(owner: Account, tenantId = owner.tenantId, fileName = "letter.pdf") {
      const id: string = crypto.randomUUID();
      const storageKey = `storage/${id}`;
      await fileStore?.write(storageKey, new Uint8Array([1, 2, 3, 4]), "application/pdf");
      const tenantDb = createTenantDb({
        db: stack.db,
        tenantId,
        mode: "system",
        reason: "test stores a file of any tenant",
      });
      const row = { id, storageKey, fileName, mimeType: "application/pdf", size: 4 };
      const stored = await fileExecutor.create(row, { ...owner, tenantId }, tenantDb);
      if (!stored.isSuccess) throw new Error(`file not stored: ${stored.error.code}`);
      return { id, storageKey };
    },
    /** The rows of all files with their owner. */
    storedFiles: async () =>
      (
        await selectMany<{ id: string; insertedById: string | null; isDeleted: boolean }>(
          stack.db,
          fileRefsTable,
        )
      ).map(({ id, insertedById: owner, isDeleted }) => ({ id, owner, isDeleted })),
    /** Rows of `entityName` stay in this tenant and only lose the person. */
    anonymizeOnForget: (tenantId: TenantId, entityName: string) =>
      seedRowViaEventStore(stack.db, tenantRetentionOverrideTable, {
        entityName,
        config: JSON.stringify({ keepFor: "30d", strategy: "anonymize" }),
        reason: "test",
        tenantId,
      }),
    storageOf: (handlerName = "test-forget") =>
      makeTenantStorageProviderResolver({
        registry: stack.registry,
        configResolver,
        secrets: undefined,
        db: stack.db,
        userId: SYSTEM_USER_ID,
        handlerName,
      }),

    runForget: (overrides: Partial<ForgetArgs> = {}) =>
      runForgetCleanup({
        db: stack.db,
        registry: stack.registry,
        now: Temporal.Now.instant(),
        ...overrides,
      }),

    /** The registered job with a context of its own; returns the warnings of its log. */
    async runForgetJob(resolver = configResolver): Promise<readonly string[]> {
      const warnings: string[] = [];
      const log: JobContext["obs"]["log"] = {
        info() {},
        warn: (message) => void warnings.push(message),
        error() {},
        debug() {},
        child: () => log,
      };
      const job = stack.registry.getJob(UserDataRightsJobs.runForgetCleanup);
      if (!job) throw new Error("the forget job is not registered");
      await job.handler(
        {},
        {
          db: createTenantDb({
            db: stack.db,
            tenantId: SYSTEM_TENANT_ID,
            mode: "tenant",
            grants: { unsafeRaw: FORGET_GRANT },
          }),
          registry: stack.registry,
          systemUser: { id: SYSTEM_USER_ID, tenantId: SYSTEM_TENANT_ID, roles: ["all"] },
          triggeredBy: null,
          attempt: 1,
          finalAttempt: true,
          defer: (delayMs) => ({ kind: "job-deferral", delayMs }),
          canDefer: false,
          ...bridgeStub({ services: { configResolver: resolver }, log }),
        },
      );
      return warnings;
    },

    /** Everything the event store holds, as text to search for plaintext. */
    async storedText(where = {}): Promise<string> {
      return JSON.stringify(await storedEvents(stack.db, where), (_key, value) =>
        typeof value === "bigint" ? value.toString() : value,
      );
    },
    /** The addresses the updates of `user` recorded, as stored. */
    async recordedEmails(user: { readonly id: string }) {
      const where = { aggregateId: user.id, type: "user.updated" };
      const updates = await storedEvents(stack.db, where);
      const emailsIn = (part: "changes" | "previous") =>
        updates.flatMap(({ payload }) => {
          const values = payload[part];
          const email = isPlainObject(values) ? values["email"] : undefined;
          return typeof email === "string" ? [email] : [];
        });
      return { changes: emailsIn("changes"), previous: emailsIn("previous") };
    },
  };
}

/** Encrypted accounts for each test of a suite; an address is found by its blind index. */
export function encryptedAccounts() {
  const { createKey, keyState } = subjectKeysForEachTest();
  beforeEach(() => configureBlindIndexKey(BLIND_INDEX_KEY));
  afterEach(() => resetBlindIndexKeyForTests());

  async function decrypted(email: string): Promise<unknown> {
    const kms = configuredPiiSubjectKms();
    if (!kms) throw new Error("no KMS configured");
    const plain = await decryptPiiFieldValues({ email }, ["email"], kms, { requestId: "test" });
    return plain["email"];
  }
  return {
    createKey,
    keyState,
    decrypted,
    async expectShredded(emails: readonly string[], userId: string): Promise<void> {
      expect(emails).not.toHaveLength(0);
      for (const email of emails) {
        expect(isPiiCiphertext(email) || email === PII_ERASED_SENTINEL).toBe(true);
        expect(await decrypted(email)).toBe(PII_ERASED_SENTINEL);
      }
      expect(await keyState({ kind: "user", userId })).toBe("erased");
    },
  };
}
