// Shared stack and helpers of the letter integration tests: real HTTP over `setupTestStack`, a
// probe feature that stands in for the app calling `sendLetter`, and the inmemory provider steered
// through `letterSimulator`. A test reads what became of a letter with `outcome` and compares it
// as a whole.

import { afterAll, afterEach, beforeAll, beforeEach, expect } from "bun:test";
import { randomBytes } from "node:crypto";
import { configurePiiSubjectKms, InMemoryKmsAdapter } from "@cosmicdrift/kumiko-framework/crypto";
import {
  createEventStoreExecutor,
  selectMany,
  type WhereObject,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createEntityExecutor,
  defineFeature,
  type FeatureDefinition,
  type SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import {
  createFilesFeature,
  createInMemoryFileProvider,
  fileRefEntity,
  fileRefsTable,
} from "@cosmicdrift/kumiko-framework/files";
import type { JobLogEntry } from "@cosmicdrift/kumiko-framework/jobs";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  createTenantDb,
  resetPiiSubjectKmsForTests,
  resetTestTables,
  runJob as runStackJob,
  storedEvents,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
} from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { PDFDocument } from "pdf-lib";
import {
  CapCounterQueries,
  capCounterEntity,
  capReservationsTable,
  capReservationsTableMeta,
  createCapCounterFeature,
  currentCalendarMonthStartIso,
} from "../../cap-counter/index.ts";
import {
  createComplianceProfilesFeature,
  tenantComplianceProfileTable,
} from "../../compliance-profiles/index.ts";
import {
  ConfigHandlers,
  type ConfigResolver,
  configValuesTable,
  createConfigAccessor,
  createConfigAccessorFactory,
  createConfigFeature,
  createConfigResolver,
} from "../../config/index.ts";
import { tenantRetentionOverrideEntity } from "../../data-retention/schema/tenant-retention-override.ts";
import { createLetterProviderInMemoryFeature } from "../../letter-provider-inmemory/index.ts";
import { letterSimulator } from "../../letter-provider-inmemory/simulator.ts";
import {
  createSecretsContext,
  createSecretsFeature,
  type SecretsContext,
  tenantSecretsTable,
} from "../../secrets/index.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantTable } from "../../tenant/schema/tenant.ts";
import { createTenantLifecycleFeature } from "../../tenant-lifecycle/index.ts";
import {
  LETTER_CAP,
  LETTER_LIVE_CONFIG,
  LETTER_MONTHLY_COST_LIMIT_CONFIG,
  type LetterApprovalMode,
  LetterHandlers,
  LetterJobs,
  LetterQueries,
  type LetterShippingMode,
} from "../constants.ts";
import { letterSubmissionTable, letterTable } from "../entity.ts";
import { createLetterFoundationFeature, type LetterFoundationOptions } from "../feature.ts";
import type { LetterPreview } from "../handlers/preview.query.ts";
import { type SendLetterInput, SendLetterInputSchema } from "../payloads.ts";
import type { LetterProviderSelectionContext } from "../provider-resolver.ts";
import { sendLetter } from "../send-letter.ts";

export const TENANT = testTenantId(11);
export const APPROVER = createTestUser({ id: 1, tenantId: TENANT, roles: ["LetterApprover"] });
export const CLERK = createTestUser({ id: 2, tenantId: TENANT, roles: ["TenantAdmin"] });
export const SYSTEM_ADMIN = createTestUser({ id: 3, tenantId: TENANT, roles: ["SystemAdmin"] });
export const SEND = "letter-probe:write:send";
const SEND_AUTO = "letter-probe:write:send-auto";
export const LIMIT_KEY = LETTER_MONTHLY_COST_LIMIT_CONFIG;
const A4: [number, number] = [595.28, 841.89];
export const LETTER_SIZE: [number, number] = [612, 792];
const START_INSTANT = "2026-06-10T10:00:00Z";

const { table: capCounterTable } = createEntityExecutor(capCounterEntity);
const fileRefExecutor = createEventStoreExecutor(fileRefsTable, fileRefEntity, {
  entityName: "fileRef",
});

/** What a letter costs its tenant: counters (open reservations included), reservations, claims. */
export const NOTHING = { cost: 0, count: 0, sheets: 0, pages: 0, reserved: 0, claims: [] };
const NOT_SUBMITTED = { submits: 0, cancels: 0, order: null, ...NOTHING };

// 3 pages duplex are 2 sheets: 85 + 2 * 12 cents at the simulator.
export const LETTER_PRICE = 109;

/** What `outcome` answers for one letter in the usual states. */
export const WAITING = { state: "awaiting-approval", ...NOT_SUBMITTED };
export const APPROVED = { ...WAITING, state: "approved" };
export const CANCELED_IN_TIME = { ...WAITING, state: "canceled" };
export const ACCEPTED = {
  state: "accepted",
  submits: 1,
  cancels: 0,
  order: "sim-1",
  cost: LETTER_PRICE,
  count: 1,
  sheets: 2,
  pages: 3,
  reserved: 0,
  claims: ["submitted"],
};
/** The claim goes with the sending, the bookings stay. */
export const SENT = { ...ACCEPTED, state: "sent", claims: [] };
/**
 * The provider gave no answer: the estimate is a firm booking, no reservation is left to expire.
 */
export const UNKNOWN = {
  ...WAITING,
  state: "submission-unknown",
  submits: 1,
  cost: LETTER_PRICE,
  claims: ["estimate-booked"],
};

const probeFeature = defineFeature("letter-probe", (r) => {
  r.writeHandler({
    name: "send",
    schema: SendLetterInputSchema,
    access: { roles: ["TenantAdmin", "LetterApprover"] },
    handler: async (event, ctx) => sendLetter(ctx, event.payload),
  });
  // The app decides on automatic approval itself, from its own setting, never from the payload.
  r.writeHandler({
    name: "send-auto",
    schema: SendLetterInputSchema,
    access: { roles: ["TenantAdmin", "LetterApprover"] },
    handler: async (event, ctx) => sendLetter(ctx, event.payload, { approval: "auto" }),
  });
});

export function createLetterHarness(
  foundationOptions: LetterFoundationOptions = {},
  extraFeatures: readonly FeatureDefinition[] = [],
) {
  const storage = createInMemoryFileProvider();
  // What a test lets happen at the storage; a hook that throws is a storage that fails.
  const storageHooks: {
    beforeRead?: (() => Promise<void>) | undefined;
    afterWrite?: (() => Promise<void>) | undefined;
  } = {};
  const fileProvider: typeof storage = {
    ...storage,
    read: async (key) => {
      await storageHooks.beforeRead?.();
      return storage.read(key);
    },
    write: async (...args) => {
      await storage.write(...args);
      await storageHooks.afterWrite?.();
    },
  };
  let stack: TestStack | undefined;
  let keyCounter = 0;

  function current(): TestStack {
    if (stack === undefined) throw new Error("letter harness is not set up");
    return stack;
  }

  // Holds the next read of the monthly limit: the handover run has its claim but reserved nothing
  // yet.
  let holdLimitRead: (() => Promise<void>) | undefined;
  let completedJobLogs: { readonly jobName: string; readonly logs: readonly JobLogEntry[] }[] = [];
  let secretsContext: SecretsContext | undefined;

  const now = () => current().clock?.now() ?? Temporal.Now.instant();

  function withHeldLimitRead(resolver: ConfigResolver): ConfigResolver {
    return {
      ...resolver,
      async get(...args) {
        const hold = args[0] === LIMIT_KEY ? holdLimitRead : undefined;
        if (hold !== undefined) {
          holdLimitRead = undefined;
          await hold();
        }
        return resolver.get(...args);
      },
    };
  }

  /**
   * Runs a job and waits for the job queue to empty without delivering any event, so the submit
   * job  stays out of it and what the job did alone can be read.
   */
  async function runJobWithoutEventDelivery(
    jobName: string,
    payload: Record<string, unknown> = {},
  ): Promise<void> {
    const runner = current().jobRunner;
    if (runner === undefined) throw new Error("the stack has no job runner");
    await runner.dispatch(jobName, payload);
    const deadline = Date.now() + 10_000;
    for (let idlePasses = 0; idlePasses < 2; ) {
      if (Date.now() > deadline) throw new Error(`${jobName} did not finish within 10 s`);
      idlePasses = (await runner.countPendingJobs()) === 0 ? idlePasses + 1 : 0;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }

  async function setup(): Promise<TestStack> {
    resetPiiSubjectKmsForTests();
    configurePiiSubjectKms(new InMemoryKmsAdapter());
    const resolver = withHeldLimitRead(createConfigResolver());
    const masterKeyProvider = createEnvMasterKeyProvider({
      env: {
        KUMIKO_SECRETS_MASTER_KEY_V1: randomBytes(32).toString("base64"),
        KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
      },
    });
    stack = await setupTestStack({
      features: [
        createConfigFeature(),
        createSecretsFeature(),
        createTenantFeature(),
        createComplianceProfilesFeature(),
        createTenantLifecycleFeature(),
        createFilesFeature(),
        createCapCounterFeature(),
        createLetterFoundationFeature(foundationOptions),
        createLetterProviderInMemoryFeature(),
        probeFeature,
        ...extraFeatures,
      ],
      files: { storageProvider: fileProvider },
      masterKeyProvider,
      now: START_INSTANT,
      // The poll cron would fire on the wall clock and resolve unknown handovers mid-test.
      jobs: {
        consumerLane: "worker",
        getActiveTenantIds: async () => [TENANT],
        scheduleCronJobs: false,
        runLogger: () => ({
          onJobComplete: (jobName, _jobId, _durationMs, logs) => {
            completedJobLogs.push({ jobName, logs });
          },
        }),
      },
      extraContext: (deps) => {
        secretsContext = createSecretsContext({
          db: deps.db,
          masterKeyProvider,
          registry: deps.registry,
        });
        return {
          secrets: secretsContext,
          configResolver: resolver,
          configAccessorFactory: createConfigAccessorFactory(deps.registry, resolver),
        };
      },
    });
    await unsafeCreateEntityTable(stack.db, tenantRetentionOverrideEntity);
    return stack;
  }

  async function reset(): Promise<void> {
    const s = current();
    letterSimulator.reset();
    completedJobLogs = [];
    letterSimulator.setClock(now);
    s.clock?.set(Temporal.Instant.from(START_INSTANT));
    holdLimitRead = undefined;
    storageHooks.beforeRead = undefined;
    storageHooks.afterWrite = undefined;
    fileProvider.clear();
    await resetTestTables(s.db, [
      letterTable,
      letterSubmissionTable,
      fileRefsTable,
      eventsTable,
      capCounterTable,
      capReservationsTableMeta,
      tenantTable,
      tenantComplianceProfileTable,
      configValuesTable,
      tenantSecretsTable,
    ]);
    await s.redis.flushNamespace();
    await s.drainJobs();
  }

  async function cleanup(): Promise<void> {
    await current().cleanup();
    resetPiiSubjectKmsForTests();
  }

  async function pdfBytes(pages: number, size?: [number, number]): Promise<Uint8Array> {
    const pdf = await PDFDocument.create();
    for (let page = 0; page < pages; page += 1) pdf.addPage(size);
    return pdf.save();
  }

  async function seedDocument(bytes: Uint8Array): Promise<string> {
    const db = createTenantDb({
      db: current().db,
      tenantId: TENANT,
      mode: "system",
      reason: "test seeds the document a letter refers to",
    });
    const storageKey = `${TENANT}/letters/doc-${crypto.randomUUID()}.pdf`;
    await fileProvider.write(storageKey, bytes, "application/pdf");
    const created = await fileRefExecutor.create(
      { storageKey, fileName: "doc.pdf", mimeType: "application/pdf", size: bytes.length },
      APPROVER,
      db,
    );
    if (!created.isSuccess) throw new Error(`fileRef create failed: ${created.error.message}`);
    return String(created.data.id);
  }

  async function letterInput(overrides: Partial<SendLetterInput> = {}): Promise<SendLetterInput> {
    keyCounter += 1;
    return {
      fileRefIds: [await seedDocument(await pdfBytes(3, A4))],
      expectedRecipient: {
        name: "Erika Mustermann",
        street: "Musterstraße",
        houseNumber: "12",
        postalCode: "12345",
        city: "Musterstadt",
      },
      shippingMode: "standard",
      color: false,
      duplex: true,
      formRequirement: "textform",
      idempotencyKey: `key-${keyCounter}`,
      source: { entityType: "invoice", entityId: `inv-${keyCounter}` },
      ...overrides,
    };
  }

  function send(
    input: SendLetterInput,
    user: SessionUser = CLERK,
    approval: LetterApprovalMode = "manual",
  ) {
    return current().http.writeOk<{ letterId: string; created: boolean }>(
      approval === "auto" ? SEND_AUTO : SEND,
      input,
      user,
    );
  }

  async function letterRows(where: WhereObject) {
    const db = createTenantDb({
      db: current().db,
      tenantId: TENANT,
      mode: "system",
      reason: "test reads the letter rows",
    });
    return selectMany<Record<string, unknown>>(db, letterTable, where);
  }

  const letterRow = async (letterId: string) => (await letterRows({ id: letterId }))[0];

  async function setLimit(cents: number): Promise<void> {
    await current().http.writeOk(
      ConfigHandlers.set,
      { key: LIMIT_KEY, value: cents, scope: "tenant" },
      SYSTEM_ADMIN,
    );
  }

  async function setLive(on: boolean): Promise<void> {
    await current().http.writeOk(
      ConfigHandlers.set,
      { key: LETTER_LIVE_CONFIG.name, value: on, scope: "system" },
      SYSTEM_ADMIN,
    );
  }

  /**
   * What the provider choice reads in a handler or job: the registry and the config accessor with
   * the secrets store behind it.
   */
  function providerSelectionContext(): LetterProviderSelectionContext {
    const s = current();
    return {
      registry: s.registry,
      config: createConfigAccessor(
        s.registry,
        createConfigResolver(),
        TENANT,
        SYSTEM_ADMIN.id,
        s.db,
        secretsContext,
      ),
    };
  }

  /** What the completed runs of one job logged since the last reset. */
  function logsOfCompletedRuns(jobName: string): readonly JobLogEntry[] {
    return completedJobLogs.filter((run) => run.jobName === jobName).flatMap((run) => run.logs);
  }

  async function approve(letterId: string): Promise<void> {
    await current().http.writeOk(LetterHandlers.approve, { letterId }, APPROVER);
  }

  return {
    fileProvider,
    storageHooks,
    stack: current,
    now,
    setup,
    reset,
    cleanup,
    pdfBytes,
    seedDocument,
    letterInput,
    send,
    letterRows,
    letterRow,
    approve,
    setLimit,
    setLive,
    providerSelectionContext,
    runJobWithoutEventDelivery,
    logsOfCompletedRuns,
    holdNextLimitRead: (hold: () => Promise<void>) => {
      holdLimitRead = hold;
    },
  };
}

type LetterStageOptions = LetterFoundationOptions & {
  readonly features?: readonly FeatureDefinition[];
  /** The tenant's monthly limit before each test; without it the tenant has none. */
  readonly limitCents?: number;
};

/** A letter world of its own for the enclosing file or describe block, emptied before each test. */
export function letterStage(options: LetterStageOptions = {}) {
  const { features, limitCents, ...foundationOptions } = options;
  const harness = createLetterHarness(foundationOptions, features);
  const { approve, letterInput, letterRow, now, send, stack, storageHooks } = harness;

  beforeAll(harness.setup);
  afterAll(harness.cleanup);
  beforeEach(async () => {
    await harness.reset();
    if (limitCents !== undefined) await harness.setLimit(limitCents);
  });
  let releaseHeldRun: (() => void) | undefined;
  afterEach(() => {
    // A test that failed half way must not leave its run parked: the next reset waits for the job
    // queue.
    releaseHeldRun?.();
  });

  function clock() {
    const { clock } = stack();
    if (clock === undefined) throw new Error("the stack has no manual clock");
    return clock;
  }
  const advance = (duration: Parameters<ReturnType<typeof clock>["advance"]>[0]) =>
    clock().advance(duration);
  const drain = () => stack().drainJobs();

  const runJob = (jobName: string, payload?: Record<string, unknown>) =>
    runStackJob(stack(), jobName, payload);

  async function letter(
    overrides: Partial<SendLetterInput> = {},
    user = CLERK,
    approval: LetterApprovalMode = "manual",
  ): Promise<string> {
    return (await send(await letterInput(overrides), user, approval)).letterId;
  }

  async function approvedLetter(overrides: Partial<SendLetterInput> = {}): Promise<string> {
    const letterId = await letter(overrides);
    await approve(letterId);
    return letterId;
  }

  /** The state, with the reason once there is one: "accepted", "failed monthly-limit". */
  async function stateOf(letterId: string): Promise<string> {
    const row = await letterRow(letterId);
    return [row?.["status"] ?? "no such letter", row?.["failureReason"] ?? []].flat().join(" ");
  }

  async function booked(capName: string): Promise<number> {
    const row = await stack().http.queryOk<{ value?: number } | null>(
      CapCounterQueries.getCounter,
      { capName, periodStartIso: currentCalendarMonthStartIso(now()) },
      CLERK,
    );
    return row?.value ?? 0;
  }

  async function claims(): Promise<readonly string[]> {
    const ofTenant = { tenantId: TENANT };
    const rows = await selectMany<{ status: string }>(stack().db, letterSubmissionTable, ofTenant);
    return rows.map((claim) => claim.status).sort();
  }

  async function books(mode: LetterShippingMode = "standard") {
    const ofTenant = { tenantId: TENANT };
    return {
      cost: await booked(LETTER_CAP.costNetCents),
      count: await booked(LETTER_CAP.count(mode)),
      sheets: await booked(LETTER_CAP.sheets(mode)),
      pages: await booked(LETTER_CAP.pages),
      reserved: (await selectMany(stack().db, capReservationsTable, ofTenant)).length,
      claims: await claims(),
    };
  }

  return {
    ...harness,
    clock,
    advance,
    drain,
    runJob,
    letter,
    approvedLetter,
    stateOf,
    books,
    claims,
    poll: () => runJob(LetterJobs.poll),

    /** Approves a new letter and lets the handover job run once the hold time has passed. */
    async handOver(overrides: Partial<SendLetterInput> = {}): Promise<string> {
      const letterId = await approvedLetter(overrides);
      advance({ seconds: 1 });
      await drain();
      return letterId;
    },

    /** Where the letter stands, what its provider was asked and what the tenant's letters cost. */
    async outcome(letterId: string, mode?: LetterShippingMode) {
      const { submit, cancel } = letterSimulator.calls;
      return {
        state: await stateOf(letterId),
        submits: submit,
        cancels: cancel,
        order: (await letterRow(letterId))?.["providerJobId"] ?? null,
        ...(await books(mode)),
      };
    },

    /**
     * The handover run of a new letter, held at one read: at the limit read it has its claim, at
     * the document read its reservation too. `goOn` lets the read answer, `crash` lets it throw.
     */
    async heldRun(at: "limit read" | "document read") {
      const letterId = await approvedLetter();
      const reached = Promise.withResolvers<void>();
      const answer = Promise.withResolvers<void>();
      releaseHeldRun = answer.resolve;
      const hold = () => {
        reached.resolve();
        return answer.promise;
      };
      // Armed after the approval, which reads the document and the limit itself.
      if (at === "limit read") harness.holdNextLimitRead(hold);
      else {
        storageHooks.beforeRead = () => {
          storageHooks.beforeRead = undefined;
          return hold();
        };
      }
      advance({ seconds: 1 });
      const drained = drain();
      await reached.promise;
      return {
        letterId,
        goOn: () => {
          answer.resolve();
          return drained;
        },
        crash: () => {
          answer.reject(new Error("storage unavailable"));
          return drained;
        },
      };
    },

    /** "422 letter-foundation.errors.tooManySheets": how a write or a query is refused. */
    async refusal(type: string, payload: object, user: SessionUser): Promise<string> {
      const { http } = stack();
      const ask = type.includes(":query:") ? http.queryErr : http.writeErr;
      const { httpStatus, i18nKey } = await ask(type, payload, user);
      return `${httpStatus} ${i18nKey}`;
    },
    cancel: (letterId: string) => stack().http.writeOk(LetterHandlers.cancel, { letterId }, CLERK),
    preview: (letterId: string) =>
      stack().http.queryOk<LetterPreview>(LetterQueries.preview, { letterId }, APPROVER),

    /** Storage keys of the files bound to one field of the letter. */
    async boundFiles(letterId: string, fieldName: string): Promise<readonly string[]> {
      const bound = { tenantId: TENANT, entityId: letterId, fieldName };
      const refs = await selectMany<{ storageKey: string }>(stack().db, fileRefsTable, bound);
      return refs.map((ref) => ref.storageKey);
    },
    eventCount: async (type: string) => (await storedEvents(stack().db, { type })).length,
    /** Which of the texts any stored event carries in plaintext. */
    async plaintextInEvents(texts: readonly string[]): Promise<readonly string[]> {
      const events = await storedEvents(stack().db, {});
      expect(events.length).toBeGreaterThan(0);
      const dump = JSON.stringify(events, (_key, value) =>
        typeof value === "bigint" ? String(value) : value,
      );
      return texts.filter((text) => dump.includes(text));
    },
  };
}
