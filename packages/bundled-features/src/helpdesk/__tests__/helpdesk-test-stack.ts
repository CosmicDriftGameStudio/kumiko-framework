import { afterAll, afterEach, beforeAll, beforeEach, expect } from "bun:test";
import { randomBytes } from "node:crypto";
import { createAuthFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import {
  configureBlindIndexKey,
  configurePiiSubjectKms,
  InMemoryKmsAdapter,
} from "@cosmicdrift/kumiko-framework/crypto";
import { createEventStoreExecutor, fetchOne, selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  type FeatureDefinition,
  type SessionUser,
  SYSTEM_TENANT_ID,
  SYSTEM_USER_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import {
  createFilesFeature,
  fileRefsTable,
  fileUploadLedgerTable,
} from "@cosmicdrift/kumiko-framework/files";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import {
  buildMultipartBody,
  createTestEnvelopeCipher,
  type ManualClock,
  outcomeOf,
  patchFileInstanceofForBunTest,
  resetBlindIndexKeyForTests,
  resetPiiSubjectKmsForTests,
  resetTestTables,
  runJob,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { storedAccount, storedTenant } from "../../__tests__/account-stage.ts";
import { identityFeatures } from "../../__tests__/feature-bundles.ts";
import {
  authMailRendererFeatures,
  seedAuthMailTemplates,
} from "../../auth-email-password/__tests__/auth-mail-stack.ts";
import { createAuthEmailPasswordFeature } from "../../auth-email-password/feature.ts";
import { AuthHandlers } from "../../auth-email-password/web/constants.ts";
import { createChannelEmailFeature, createInMemoryTransport } from "../../channel-email/index.ts";
import { createChannelInAppFeature, inAppMessagesTable } from "../../channel-in-app/index.ts";
import { createChannelTelegramFeature } from "../../channel-telegram/index.ts";
import { createComplianceProfilesFeature } from "../../compliance-profiles/index.ts";
import { createConfigAccessorFactory } from "../../config/feature.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { configValuesTable } from "../../config/table.ts";
import { createDataRetentionFeature } from "../../data-retention/index.ts";
import { startProviderStub } from "../../delivery/__tests__/chat-channel-harness.ts";
import { createDeliveryFeature, createDeliveryTestContext } from "../../delivery/index.ts";
import { deliveryAttemptsTable, notificationPreferencesTable } from "../../delivery/tables.ts";
import {
  createFileFoundationFeature,
  makeTenantStorageProviderResolver,
} from "../../file-foundation/index.ts";
import { clearStorage, listKeys } from "../../file-provider-inmemory/feature.ts";
import { createFileProviderInMemoryFeature } from "../../file-provider-inmemory/index.ts";
import { createNotesHistoryFeature } from "../../notes-history/feature.ts";
import { NotesHistoryHandlers, NotesHistoryQueries } from "../../notes-history/web/constants.ts";
import { createSecretsFeature } from "../../secrets/feature.ts";
import { createSecretsContext } from "../../secrets/secrets-context.ts";
import { tenantSecretsTable } from "../../secrets/table.ts";
import { createSessionsFeature } from "../../sessions/index.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantTable } from "../../tenant/schema/tenant.ts";
import { createTierEngineFeature } from "../../tier-engine/index.ts";
import { USER_STATUS, userEntity, userTable } from "../../user/index.ts";
import { createUserDataRightsFeature } from "../../user-data-rights/feature.ts";
import { runForgetCleanup } from "../../user-data-rights/run-forget-cleanup.ts";
import { runUserExport } from "../../user-data-rights/run-user-export.ts";
import { helpdeskReplyTable, helpdeskRequestTable } from "../entity.ts";
import { createHelpdeskFeature } from "../feature.ts";
import type { HelpdeskOptions } from "../options.ts";
import { verifyProofOfWork } from "../pow.ts";
import {
  HELPDESK_REQUEST_ENTITY,
  HELPDESK_UPLOAD_FIELD,
  HelpdeskConfigKeys,
  HelpdeskHandlers,
  HelpdeskQueries,
} from "../web/constants.ts";

const emailTransport = createInMemoryTransport();
const userExecutor = createEventStoreExecutor(userTable, userEntity, { entityName: "user" });

export const TELEGRAM_TOKEN = "123456:ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghi";
export const PDF_BYTES = new TextEncoder().encode("%PDF-1.4 helpdesk attachment");
export const PHONE = "+49 30 1234567";

type Fields = Record<string, unknown>;
type Challenge = { readonly challenge: string; readonly bits: number };

function findNonce({ challenge, bits }: Challenge, solves: boolean): string {
  for (let nonce = 0; ; nonce += 1) {
    if (verifyProofOfWork({ challenge, nonce: String(nonce), bits }) === solves) {
      return String(nonce);
    }
  }
}

export const solved = (issued: Challenge) => ({
  challenge: issued.challenge,
  nonce: findNonce(issued, true),
});

// Searched, not guessed: a guessed nonce solves the challenge with probability 2^-bits.
export const unsolved = (issued: Challenge) => ({
  challenge: issued.challenge,
  nonce: findNonce(issued, false),
});

/** Subject keys and blind index for the rest of the test; the stage switches them off after it. */
export function encryptPersonalData(): void {
  configurePiiSubjectKms(new InMemoryKmsAdapter());
  configureBlindIndexKey(Buffer.alloc(32, 7).toString("base64"));
}

export function helpdeskStackFeatures(args: {
  readonly helpdeskOptions?: Partial<HelpdeskOptions>;
  readonly tierEngine: boolean;
  readonly telegramOrigin: string;
}): FeatureDefinition[] {
  const { helpdeskOptions = {}, tierEngine, telegramOrigin } = args;
  return [
    ...identityFeatures(),
    createSecretsFeature({ roles: ["TenantAdmin", "SystemAdmin"] }),
    ...(tierEngine ? [createTierEngineFeature()] : []),
    ...authMailRendererFeatures(),
    createDeliveryFeature(),
    createChannelEmailFeature({
      transport: emailTransport,
      resolveEmail: async (userId, ctx) => {
        const row = await fetchOne<{ email: string }>(ctx.db, userTable, { id: userId });
        return row?.email ?? null;
      },
    }),
    createChannelInAppFeature(),
    createChannelTelegramFeature({
      apiBaseUrl: telegramOrigin,
      allowedHosts: ["127.0.0.1"],
      requireHttps: false,
      timeoutMs: 2000,
    }),
    createFilesFeature(),
    createFileFoundationFeature(),
    createFileProviderInMemoryFeature(),
    createDataRetentionFeature(),
    createComplianceProfilesFeature(),
    createAuthFoundationFeature(),
    createSessionsFeature(),
    createAuthEmailPasswordFeature({
      invite: { tokenTtlMinutes: 60, appUrl: "https://app.example.com/invite/accept" },
      signup: { tokenTtlMinutes: 60, appUrl: "https://app.example.com/signup/activate" },
    }),
    createUserDataRightsFeature({ mailDefaults: { appName: "Acme" } }),
    createNotesHistoryFeature({ parents: ["helpdesk-request"] }),
    createHelpdeskFeature({
      appName: "Acme",
      telegram: true,
      spamProtection: { minSubmitSeconds: 0, proofOfWorkBits: 8 },
      ...helpdeskOptions,
    }),
  ];
}

const EMPTIED_TABLES = [
  userTable,
  tenantMembershipsTable,
  tenantTable,
  helpdeskRequestTable,
  helpdeskReplyTable,
  deliveryAttemptsTable,
  notificationPreferencesTable,
  inAppMessagesTable,
  configValuesTable,
  tenantSecretsTable,
  fileRefsTable,
  fileUploadLedgerTable,
  eventsTable,
];

type StageOptions = {
  readonly tierEngine?: boolean;
  readonly clock?: ManualClock;
  readonly jobConsumer?: boolean;
  /** Mail goes through the delivery.send job (as in prod) instead of being sent inline. */
  readonly queuedMail?: boolean;
  /** Personal data is encrypted from the first seeded user on. */
  readonly encrypted?: boolean;
  /** The app boots on this database after `seed` filled it, and no test empties it. */
  readonly existingDatabase?: { readonly dbName: string; readonly seed: () => Promise<void> };
};

/** The helpdesk app with one SystemAdmin, emptied before each test, and the steps tests share. */
export function helpdeskStage(
  helpdeskOptions: Partial<HelpdeskOptions> = {},
  options: StageOptions = {},
) {
  const { clock, existingDatabase } = options;
  const now = () => clock?.now() ?? getTemporal().Now.instant();
  const telegram = startProviderStub();
  const masterKeyProvider = createEnvMasterKeyProvider({
    env: {
      KUMIKO_SECRETS_MASTER_KEY_V1: randomBytes(32).toString("base64"),
      KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
    },
  });
  const configResolver = createConfigResolver();
  let admin: SessionUser | undefined;
  let callers = 0;

  const stack = setupTestStackForSuite(async () => {
    patchFileInstanceofForBunTest();
    resetPiiSubjectKmsForTests();
    await existingDatabase?.seed();
    return {
      features: helpdeskStackFeatures({
        helpdeskOptions,
        tierEngine: options.tierEngine === true,
        telegramOrigin: telegram.origin,
      }),
      masterKeyProvider,
      ...(existingDatabase && { dbName: existingDatabase.dbName, persistentDb: true }),
      ...(options.encrypted && { systemHooks: ["sse", "search", "forgotten-keys"] as const }),
      ...(options.jobConsumer && { jobs: { consumerLane: "worker" as const } }),
      extraContext: (deps) => {
        const { db, registry, redis } = deps;
        const secrets = createSecretsContext({ db, masterKeyProvider, registry });
        return {
          ...createDeliveryTestContext(deps, {
            idempotencyRedis: redis,
            secrets,
            ...(options.queuedMail && { addressCipher: createTestEnvelopeCipher() }),
          }),
          configResolver,
          configAccessorFactory: createConfigAccessorFactory(registry, configResolver),
          secrets,
          ...(clock && { clock }),
        };
      },
      authConfig: {
        membershipQuery: "tenant:query:memberships",
        loginHandler: AuthHandlers.login,
      },
      anonymousAccess: { defaultTenantId: SYSTEM_TENANT_ID },
      trustedProxyHops: 1,
    };
  });
  beforeAll(() => seedAuthMailTemplates(stack));
  afterAll(() => telegram.stop());

  beforeEach(async () => {
    if (!existingDatabase) await resetTestTables(stack.db, EMPTIED_TABLES);
    clearStorage(SYSTEM_TENANT_ID);
    emailTransport.sent.length = 0;
    telegram.requests.length = 0;
    await stack.redis.flushNamespace();
    if (options.encrypted) encryptPersonalData();
    admin = await seedAdmin("admin1@example.com");
    await setConfig("file-foundation:config:provider", "inmemory");
  });
  afterEach(() => {
    resetPiiSubjectKmsForTests();
    resetBlindIndexKeyForTests();
  });

  function currentAdmin(): SessionUser {
    if (!admin) throw new Error("helpdeskStage: the admin is read before the first test");
    return admin;
  }

  const systemDb = () =>
    createTenantDb({
      db: stack.db,
      tenantId: SYSTEM_TENANT_ID,
      mode: "system",
      reason: "test reads and writes platform-wide helpdesk rows",
    });

  const operator = (email: string) => ({
    email,
    displayName: `Admin ${email}`,
    globalRoles: ["SystemAdmin"],
  });
  const seedAdmin = (email: string): Promise<SessionUser> =>
    storedAccount(stack, { ...operator(email), roles: ["SystemAdmin"], tenants: [] });

  const seedReporter = async (email: string, tenantName = "Reporter GmbH"): Promise<SessionUser> =>
    storedAccount(stack, {
      email,
      displayName: "Rita Reporter",
      roles: ["TenantAdmin"],
      tenants: [await storedTenant(stack, tenantName)],
    });

  /** A SystemAdmin whose session is in a customer tenant instead of the system tenant. */
  async function seedRoamingAdmin(email: string): Promise<SessionUser> {
    const tenants = [await storedTenant(stack, "Roaming GmbH")];
    const member = { ...operator(email), roles: ["TenantAdmin"], tenants };
    return { ...(await storedAccount(stack, member)), roles: ["SystemAdmin"] };
  }

  async function setConfig(key: string, value: string): Promise<void> {
    const payload = { key, value, scope: "system" };
    await stack.http.writeOk("config:write:set", payload, currentAdmin());
  }

  async function configureTelegram(token = TELEGRAM_TOKEN): Promise<void> {
    const secret = { key: "channel-telegram:secret:bot-token", value: token };
    await stack.http.writeOk("secrets:write:set", secret, currentAdmin());
    await setConfig(HelpdeskConfigKeys.telegramChat, "-100123");
  }

  /** "200", or the status with the refusal: "422 telegram_chat_missing". */
  const writeOutcome = async (type: string, payload: unknown, as = currentAdmin()) =>
    outcomeOf(await stack.http.write(type, payload, as));

  const requests = () => selectMany(systemDb(), helpdeskRequestTable, {});
  const replies = () => selectMany(stack.db, helpdeskReplyTable, {});

  function newCaller() {
    callers += 1;
    return { ip: { "x-forwarded-for": `198.51.100.${callers % 250}` }, number: callers };
  }

  async function fetchChallenge(): Promise<Challenge> {
    const query = { type: HelpdeskQueries.challenge, payload: {} };
    const res = await stack.http.raw("POST", "/api/query", query, newCaller().ip);
    expect(res.status).toBe(200);
    const body: { data: Challenge } = await res.json();
    return body.data;
  }

  const formFields = async (fields: Fields = {}): Promise<Fields> => ({
    kind: "question",
    name: "Ada Lovelace",
    email: `sender${newCaller().number}@example.com`,
    message: "How do I export my data?\nSecond line.",
    locale: "en",
    ...solved(await fetchChallenge()),
    ...fields,
  });

  /** Sends the public contact form with a solved challenge, from a new IP unless one is given. */
  async function submit(fields: Fields = {}, from = newCaller().ip): Promise<Response> {
    const write = { type: HelpdeskHandlers.submit, payload: await formFields(fields) };
    return stack.http.raw("POST", "/api/write", write, from);
  }

  async function submitTimes(
    times: number,
    fields: Fields = {},
    from?: { "x-forwarded-for": string },
  ) {
    const statuses: number[] = [];
    for (let sent = 0; sent < times; sent += 1) {
      statuses.push((await submit(fields, from)).status);
    }
    return statuses;
  }

  /** The id of the one request this submit stored. */
  async function submitted(fields: Fields = {}): Promise<string> {
    const known = (await requests()).map((row) => row["id"]);
    expect((await submit(fields)).status).toBe(200);
    const added = (await requests()).filter((row) => !known.includes(row["id"]));
    expect(added).toHaveLength(1);
    return String(added[0]?.["id"]);
  }

  /** The id of the request a signed-in user reported. */
  async function report(as: SessionUser, fields: Fields = {}): Promise<string> {
    const payload = { kind: "bug", subject: "Crash", message: "It crashes.", ...fields };
    const data = await stack.http.writeOk<{ kind: string; id: string }>(
      HelpdeskHandlers.report,
      payload,
      as,
    );
    expect(data.kind).toBe("reported");
    return data.id;
  }

  const reply = (requestId: string, message: string, fields: Fields = {}, as = currentAdmin()) =>
    stack.http.writeOk<{ status: string }>(
      HelpdeskHandlers.reply,
      { requestId, message, ...fields },
      as,
    );

  async function requestDetail(id: string, as = currentAdmin()) {
    return stack.http.queryOk<Fields & { fileIds: string[] }>(
      HelpdeskQueries.requestDetail,
      { id },
      as,
    );
  }

  /** Uploads a PDF into the files field of a form; it stays pending until a handler takes it. */
  async function upload(as: SessionUser, screen: string, fileName: string): Promise<string> {
    const form = new FormData();
    form.append("actionForm", screen);
    form.append("fieldName", HELPDESK_UPLOAD_FIELD);
    form.append("file", new File([PDF_BYTES], fileName, { type: "application/pdf" }));
    const { body, contentType } = await buildMultipartBody(form);
    const res = await fileRequest(as, "", {
      method: "POST",
      headers: { "Content-Type": contentType },
      body,
    });
    expect(res.status).toBe(201);
    const stored: { id: string } = await res.json();
    return stored.id;
  }

  async function fileRequest(
    as: SessionUser,
    path: string,
    { headers, ...init }: Omit<RequestInit, "headers"> & { headers?: Record<string, string> } = {},
  ): Promise<Response> {
    const authorization = `Bearer ${await stack.jwt.sign(as)}`;
    return stack.app.request(`/api/files${path}`, {
      ...init,
      headers: { ...headers, Authorization: authorization },
    });
  }

  /** File refs and stored files of the system tenant. */
  const storedFiles = async () => ({
    refs: (await selectMany(stack.db, fileRefsTable, { tenantId: SYSTEM_TENANT_ID })).length,
    keys: listKeys(SYSTEM_TENANT_ID).length,
  });

  const buildStorageProvider = (tenantId: TenantId) =>
    makeTenantStorageProviderResolver({
      registry: stack.registry,
      configResolver,
      secrets: createSecretsContext({ db: stack.db, masterKeyProvider, registry: stack.registry }),
      db: stack.db,
      userId: SYSTEM_USER_ID,
      handlerName: "helpdesk-test-storage",
    })(tenantId);

  const addNote = (requestId: string, body: string, as: SessionUser) =>
    stack.http.writeOk(
      NotesHistoryHandlers.addNote,
      { entityType: HELPDESK_REQUEST_ENTITY, entityId: requestId, body },
      as,
    );

  async function noteBodies(requestId: string, as: SessionUser): Promise<readonly string[]> {
    const filters = [
      { field: "entityType", op: "eq", value: HELPDESK_REQUEST_ENTITY },
      { field: "entityId", op: "eq", value: requestId },
    ];
    const { rows } = await stack.http.queryOk<{ rows: readonly { body: string }[] }>(
      NotesHistoryQueries.noteList,
      { filters },
      as,
    );
    return rows.map((row) => row.body);
  }

  async function exportedRows(userId: string, entity: string = HELPDESK_REQUEST_ENTITY) {
    const { db, registry } = stack;
    const bundle = await runUserExport({ db, registry, userId, now: now() });
    const entities = bundle.tenants.flatMap((section) => section.entities);
    return entities.find((exported) => exported.entity === entity)?.rows ?? [];
  }

  /** Lets the deletion grace period of the user end and runs the forget job's cleanup. */
  async function forgetUser(
    userId: string,
    storage: { readonly buildStorageProvider?: typeof buildStorageProvider } = {},
  ): Promise<void> {
    const row = await fetchOne(stack.db, userTable, { id: userId });
    if (!row) throw new Error("user missing");
    const changes = {
      status: USER_STATUS.DeletionRequested,
      gracePeriodEnd: now().subtract({ minutes: 1 }),
    };
    const marked = await userExecutor.update(
      { id: userId, version: Number(row["version"]), changes },
      TestUsers.systemAdmin,
      systemDb(),
    );
    expect(marked.isSuccess).toBe(true);
    const { db, registry } = stack;
    const result = await runForgetCleanup({ db, registry, now: now(), ...storage });
    expect(result.errors).toEqual([]);
  }

  return {
    stack,
    telegram,
    get admin() {
      return currentAdmin();
    },
    sentMails: emailTransport.sent,
    mailsTo: (email: string) => emailTransport.sent.filter((mail) => mail.to === email),
    telegramMessages: () => telegram.hitsOn(`/bot${TELEGRAM_TOKEN}/sendMessage`),
    systemDb,
    seedAdmin,
    seedReporter,
    seedRoamingAdmin,
    setConfig,
    configureTelegram,
    writeOutcome,
    requests,
    replies,
    fetchChallenge,
    formFields,
    submit,
    submitTimes,
    submitted,
    report,
    reply,
    requestDetail,
    upload,
    fileRequest,
    storedFiles,
    buildStorageProvider,
    addNote,
    noteBodies,
    exportedRows,
    forgetUser,
    runJob: (job: string) => runJob(stack, job),
  };
}
