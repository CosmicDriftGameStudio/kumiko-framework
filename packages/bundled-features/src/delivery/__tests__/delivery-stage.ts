import { afterAll, afterEach, beforeAll, setSystemTime } from "bun:test";
import { configureBlindIndexKey } from "@cosmicdrift/kumiko-framework/crypto";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  defineFeature,
  type FeatureDefinition,
  type JobContext,
  type NotificationCatalogEntry,
  type NotifyJobDispatcher,
  SYSTEM_TENANT_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import type { EnvelopeCipher } from "@cosmicdrift/kumiko-framework/secrets";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { createTzContext } from "@cosmicdrift/kumiko-framework/time/tz-context";
import {
  colleagueOf,
  createTestEnvelopeCipher,
  deleteRows,
  resetBlindIndexKeyForTests,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { type TestStack, testRunQueueNamePrefix } from "@cosmicdrift/kumiko-testing/stack";
import type { ConfigAccessor } from "@cosmicdrift/kumiko-types/config";
import type { DeliveryMode } from "@cosmicdrift/kumiko-types/notification-settings";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import {
  type Account,
  type AccountOptions,
  storedAccount,
  storedTenant,
} from "../../__tests__/account-stage.ts";
import {
  authMailRendererFeatures,
  seedAuthMailTemplates,
} from "../../auth-email-password/__tests__/auth-mail-stack.ts";
import { createInMemoryTransport } from "../../channel-email/types.ts";
import { InAppHandlers } from "../../channel-in-app/constants.ts";
import { createChannelInAppFeature } from "../../channel-in-app/feature.ts";
import { inAppMessagesTable } from "../../channel-in-app/tables.ts";
import { createConfigAccessorFactory, createConfigFeature } from "../../config/feature.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { createJobsFeature } from "../../jobs/feature.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { createUserFeature } from "../../user/feature.ts";
import { collectedMailJob } from "../collected-mail.ts";
import {
  DEFAULT_COLLECTED_MAIL_HOURS,
  DELIVERY_KILL_SWITCH_EXTENSION_KEY,
  DeliveryHandlers,
  DeliveryJobs,
} from "../constants.ts";
import { createDeliveryFeature } from "../feature.ts";
import { deliverySendJob } from "../jobs.ts";
import type { NotificationLinkFor } from "../notification-link.ts";
import {
  deliveryAbsencesTable,
  deliveryAttemptsTable,
  deliveryCollectedItemsTable,
} from "../tables.ts";
import { type CreateDeliveryTestContextOptions, createDeliveryTestContext } from "../testing.ts";
import type { DeliveryService } from "../types.ts";
import { createUnsubscribeRoutes } from "../unsubscribe.ts";
import {
  createDeliveryJobContext,
  createRecordingJobRunner,
  type DispatchedJob,
} from "./delivery-job-context.ts";
import { createPlainFallbackEmailFeature } from "./plain-email-channel.ts";
import { scopedForTest } from "./scoped-delivery-service.ts";

type Row = Record<string, unknown>;
type Person = { readonly id: string; readonly tenantId: TenantId };

export const DEADLINE = "stage:notify:deadline";
export const REPORT = "stage:notify:report";
export const LOGIN = "stage:notify:login";
export const FIRE = "stage:notify:fire";
export const PROMO = "stage:notify:promo";

// 06:00 in Berlin (summer time); the first collection time after it is 09:00 = 07:00Z.
export const QUEUED_AT = new Date("2026-06-10T04:00:00Z");
export const AFTER_NINE = new Date("2026-06-10T07:30:00Z");
export const LATER_THAT_MORNING = new Date("2026-06-10T07:45:00Z");
export const NEXT_COLLECTION = new Date("2026-06-10T13:30:00Z");

export const SETTINGS_URL = "https://app.test/settings/notifications";

/** Label and hint of notification categories, as an app has to declare them. */
export const categoryTexts = (categories: Readonly<Record<string, readonly [string, string]>>) => ({
  keys: Object.fromEntries(
    Object.entries(categories).flatMap(([category, [label, hint]]) => [
      [`delivery.category.${category}.label`, { en: label }],
      [`delivery.category.${category}.hint`, { en: hint }],
    ]),
  ),
});

/** The catalog entry of a notice that lives `hours`. */
export const notice = (
  category: string,
  hours: number,
  changes: Partial<NotificationCatalogEntry> = {},
): NotificationCatalogEntry => ({
  kind: "notice",
  category,
  channels: { inApp: "on", email: "on" },
  timeToLiveMinutes: hours * 60,
  ...changes,
});

/** One notification of each catalog kind; a test file adds its special ones as `features`. */
const kinds = defineFeature("stage", (r) => {
  r.systemScope();
  r.requires({ features: ["delivery"] });
  r.translations(
    categoryTexts({
      deadlines: ["Deadlines", "Deadlines and approvals."],
      reports: ["Reports", "Finished reports."],
      logins: ["Sign-ins", "New sign-ins."],
      fires: ["Fires", "Fires."],
      promos: ["Offers", "Offers."],
    }),
  );
  r.notification({ name: "deadline", catalog: notice("deadlines", 24, { substitute: true }) });
  r.notification({ name: "report", catalog: notice("reports", 7 * 24) });
  const byMail = { channels: { email: "on" } } as const;
  r.notification({ name: "login", catalog: notice("logins", 24, { ...byMail, kind: "security" }) });
  r.notification({ name: "fire", catalog: notice("fires", 24, { ...byMail, kind: "alarm" }) });
  r.notification({
    name: "promo",
    requiresOptIn: true,
    unsubscribe: true,
    catalog: notice("promos", 7 * 24, {
      kind: "marketing",
      channels: { inApp: "off", email: "off" },
    }),
  });
});

export const operator = createTestUser({ roles: ["SystemAdmin"], tenantId: SYSTEM_TENANT_ID });

/** An admin of the tenant of `person`. */
export const adminOf = (person: { readonly tenantId: TenantId }) =>
  colleagueOf({ ...operator, tenantId: person.tenantId }, ["TenantAdmin"]);

export const chooseMode = (
  stack: TestStack,
  person: Account,
  notificationType: string,
  mode: DeliveryMode,
) =>
  stack.http.write(
    DeliveryHandlers.setPreference,
    { notificationType, channel: "email", mode },
    person,
  );

export const setTeamDefault = (
  stack: TestStack,
  person: Person,
  policy: Row,
  setter = adminOf(person),
) =>
  stack.http.write(
    DeliveryHandlers.setPolicy,
    { channel: "email", locked: false, ...policy },
    setter,
  );

export const holdDelivery = (stack: TestStack, scope: Row, setter = operator) =>
  stack.http.writeOk<{ id: string }>(
    DeliveryHandlers.holdDelivery,
    { reason: "Provider incident", ...scope },
    setter,
  );
export const releaseHold = (
  stack: TestStack,
  id: string,
  mode: "send" | "discard",
  releaser = operator,
) => stack.http.writeOk(DeliveryHandlers.releaseHold, { id, mode }, releaser);

export const enterAbsence = (
  stack: TestStack,
  absent: Person,
  substitute: Person,
  startsOn: string,
  endsOn: string,
  at?: Date,
) => {
  if (at) setSystemTime(at);
  return stack.http.writeOk(
    DeliveryHandlers.createAbsence,
    { userId: absent.id, substituteUserId: substitute.id, startsOn, endsOn },
    adminOf(absent),
  );
};

/** Ends the running absence of the person, or the one that starts on `startsOn`. */
export async function endAbsence(
  stack: TestStack,
  { id: userId, tenantId }: Person,
  startsOn?: string,
): Promise<void> {
  const [absence] = await selectMany<{ id: string }>(stack.db, deliveryAbsencesTable, {
    tenantId,
    userId,
    cancelledAt: null,
    ...(startsOn !== undefined && { startsOn }),
  });
  await stack.http.writeOk(DeliveryHandlers.endAbsence, { id: absence?.id }, adminOf({ tenantId }));
}

/** Reads the in-app message of the person. */
export async function markRead(stack: TestStack, person: Account): Promise<void> {
  const [message] = await selectMany<{ id: number }>(stack.db, inAppMessagesTable, {
    userId: person.id,
  });
  await stack.http.writeOk(InAppHandlers.markRead, { id: message?.id }, person);
}

export const leaveTenant = (stack: TestStack, { id: userId, tenantId }: Person) =>
  deleteRows(
    stack.db,
    tenantMembershipsTable,
    { userId, tenantId },
    { projectionOnly: "test removes the membership while a message is on its way" },
  );

export type AttemptRow = {
  readonly id: string;
  readonly channel: string;
  readonly status: string;
  readonly error: string | null;
  readonly recipientAddress: string | null;
  readonly collectedIntoAttemptId: string | null;
  readonly idempotencyKey: string | null;
};
/** "sent", or the status with its reason: "skipped:expired". */
export const outcomeOfAttempt = ({ status, error }: Pick<AttemptRow, "status" | "error">) =>
  error === null ? status : `${status}:${error}`;

export const mailAddressOf = (userId: string) => `${userId}@mail.test`;

export const UNSUBSCRIBE_SECRET = "fake fake fake fake unsubscribe key";

export const configureStageBlindIndexKey = () =>
  configureBlindIndexKey(Buffer.alloc(32, 7).toString("base64"));

type StackDeps = Parameters<typeof createDeliveryTestContext>[0];

type SuiteOptions = {
  readonly features?: readonly FeatureDefinition[];
  /** Replaces the mail channel that writes to `transport`. */
  readonly mailChannel?: FeatureDefinition;
  /** Replaces both channels. */
  readonly channels?: readonly FeatureDefinition[];
  /** The address of a person, `<id>@mail.test` by default. */
  readonly resolveEmail?: (userId: string) => Promise<string>;
  readonly withUsers?: boolean;
  readonly collectedMailHours?: readonly number[];
  /** Further options of the delivery feature. */
  readonly delivery?: Parameters<typeof createDeliveryFeature>[0];
  readonly defaultLocale?: string;
  /** The name of the database, for a test that opens its own connection to it. */
  readonly dbName?: string;
  /** Connections in each database pool, for tests that use all of them up. */
  readonly poolMax?: number;
  /** Runs the jobs through the real job runner instead of recording them. */
  readonly realJobs?: boolean;
  /**
   * Which job runner `ctx.notify` finds on the stack instead of the recording one. With "none"
   * every channel sends while `notify` runs, with "enqueueOnly" the jobs stay in the queue.
   */
  readonly jobs?: "none" | "enqueueOnly" | "worker";
  /** Further options of the delivery service. */
  readonly service?: (deps: StackDeps) => CreateDeliveryTestContextOptions;
};

const DEFAULT_SETTINGS: {
  mailStopped: boolean;
  settingsUrl: string | undefined;
  tenantOrigin: string | null;
} = { mailStopped: false, settingsUrl: SETTINGS_URL, tenantOrigin: null };

/**
 * Delivery with mail and in-app channel. Its jobs are recorded, and the suite runs them at the time
 * it sets; clock and `settings` are reset after each test.
 */
export function deliverySuite(options: SuiteOptions = {}) {
  const { collectedMailHours, defaultLocale } = options;
  const locale = defaultLocale !== undefined && { defaultLocale };
  const worker = options.realJobs || options.jobs === "worker";
  const cipher = createTestEnvelopeCipher();
  const transport = createInMemoryTransport();
  const queued: DispatchedJob[] = [];
  const settings = { ...DEFAULT_SETTINGS };
  const isChannelKilled = async (_tenant: TenantId, channel: string) =>
    settings.mailStopped && channel === "email";
  let service: DeliveryService;
  let configFor: (tenantId: TenantId) => ConfigAccessor;

  const stack = setupTestStackForSuite(() => {
    configureStageBlindIndexKey();
    return {
      features: [
        createConfigFeature(),
        ...(options.withUsers === false ? [] : [createUserFeature()]),
        createTenantFeature(),
        ...(worker ? [createJobsFeature()] : []),
        createDeliveryFeature({
          ...options.delivery,
          ...(collectedMailHours !== undefined && { collectedMailHours }),
        }),
        ...(options.channels ?? [
          createChannelInAppFeature(),
          options.mailChannel ??
            createPlainFallbackEmailFeature({
              transport,
              resolveEmail: options.resolveEmail ?? (async (userId) => mailAddressOf(userId)),
            }),
        ]),
        ...authMailRendererFeatures(),
        kinds,
        ...(options.features ?? []),
      ],
      ...locale,
      ...(options.dbName !== undefined && { dbName: options.dbName }),
      ...(options.poolMax !== undefined && {
        dbPoolMax: options.poolMax,
        outsideTransactionPoolMax: options.poolMax,
      }),
      ...(options.jobs === "enqueueOnly" && { jobs: {} }),
      ...(worker && {
        jobs: { consumerLane: "worker", queueNamePrefix: testRunQueueNamePrefix("delivery") },
      }),
      extraRoutes: [...createUnsubscribeRoutes({ secret: UNSUBSCRIBE_SECRET })],
      extraContext: (deps) => {
        const configResolver = createConfigResolver();
        const configAccessorFactory = createConfigAccessorFactory(deps.registry, configResolver);
        configFor = (tenantId) =>
          configAccessorFactory({
            user: { id: createSystemUser(tenantId).id, tenantId },
            db: createTenantDb({ db: deps.db, tenantId }),
          });
        const throughRunner = {
          dispatch: async (name: string, payload: Row) =>
            (await stack.jobRunner?.dispatch(name, payload)) ?? "none",
        };
        const serviceOptions = options.service?.(deps);
        const context = createDeliveryTestContext(deps, {
          tenantConfigFor: configFor,
          ...(options.jobs === undefined && {
            jobRunner: (options.realJobs
              ? throughRunner
              : createRecordingJobRunner(queued)) as never, // @cast-boundary test-seam — the service only calls dispatch()
          }),
          idempotencyRedis: deps.redis,
          isChannelKilled,
          addressCipher: cipher,
          unsubscribeLinks: {
            secret: UNSUBSCRIBE_SECRET,
            baseUrl: "https://app.test",
            tenantOrigin: async () => settings.tenantOrigin,
            // A getter: a test may take the address away.
            get settingsUrl() {
              return settings.settingsUrl;
            },
          },
          ...locale,
          ...serviceOptions,
        });
        service = scopedForTest(context.deliveryService);
        return {
          ...context,
          configResolver,
          configAccessorFactory,
          ...(serviceOptions?.secrets && { secrets: serviceOptions.secrets }),
        };
      },
    };
  });

  beforeAll(() => seedAuthMailTemplates(stack));
  afterEach(() => {
    setSystemTime();
    Object.assign(settings, DEFAULT_SETTINGS);
    transport.failNext = null;
    queued.length = 0;
  });
  afterAll(resetBlindIndexKeyForTests);

  type JobOptions = {
    readonly cipher?: EnvelopeCipher;
    readonly zone?: string;
    readonly canDefer?: boolean;
    readonly onDefer?: (delayMs: number) => void;
  };

  function jobContext(
    tenantId: TenantId,
    { cipher: jobCipher = cipher, zone = "Europe/Berlin", ...deferral }: JobOptions = {},
  ): JobContext {
    const systemUser = createSystemUser(tenantId);
    return {
      ...createDeliveryJobContext({
        stack,
        tenantId,
        cipher: jobCipher,
        jobRunner: createRecordingJobRunner(queued),
        ...deferral,
        ...locale,
        extensions: { [DELIVERY_KILL_SWITCH_EXTENSION_KEY]: isChannelKilled },
      }),
      systemUser,
      config: configFor(tenantId),
      // Reads Date.now() so setSystemTime moves the tenant clock too.
      tz: createTzContext({
        tenant: zone,
        clock: { now: () => Temporal.Instant.fromEpochMilliseconds(Date.now()) },
      }),
      notify: (type: string, message: Parameters<DeliveryService["notify"]>[1]) =>
        service.notify(type, message, systemUser, tenantId),
    } as unknown as JobContext; // @cast-boundary test-seam — the job fields the collected mail reads
  }

  /** The send jobs queued since the last call. */
  const takeSendJobs = () =>
    queued
      .splice(0)
      .filter((job) => job.name === DeliveryJobs.send)
      .map((job) => job.payload);

  async function runSendJobs(tenantId: TenantId, jobs = takeSendJobs()): Promise<number> {
    for (const job of jobs) await deliverySendJob(job, jobContext(tenantId));
    return jobs.length;
  }

  /** What app code sends in the name of the tenant. */
  const send = (
    tenantId: TenantId,
    type: string,
    message: Parameters<DeliveryService["notify"]>[1],
    dispatcher?: NotifyJobDispatcher,
  ) => service.notify(type, message, createSystemUser(tenantId), tenantId, dispatcher);

  type Message = {
    readonly type?: string;
    readonly at?: Date;
    readonly priority?: "critical" | "normal" | "low";
    readonly subjectKey?: string;
  };

  /** A notification to the person at `at`; answers with the mail jobs it queued. */
  async function notify(
    { id: to, tenantId }: Person,
    data: Row = { title: "Approve the budget", body: "By Friday" },
    { type = DEADLINE, at = QUEUED_AT, ...message }: Message = {},
  ) {
    setSystemTime(at);
    queued.length = 0;
    await send(tenantId, type, { to, data, ...message });
    return takeSendJobs().filter((job) => job["channelName"] === "email");
  }

  /** `notify` with its mail jobs run right away, like the worker would. */
  async function queueItem(person: Person, data?: Row, message?: Message) {
    const jobs = await notify(person, data, message);
    await runSendJobs(person.tenantId, jobs);
    return jobs;
  }

  type MemberOptions = AccountOptions & {
    readonly tenantId?: TenantId;
    readonly types?: readonly string[];
  };

  /** A member of a new tenant "Acme" who chose `mode` for the mails of `types`. */
  async function member(
    mode?: DeliveryMode,
    { tenantId, types = [DEADLINE], ...account }: MemberOptions = {},
  ): Promise<Account> {
    const person = await storedAccount(stack, {
      roles: ["Member"],
      tenants: [tenantId ?? (await storedTenant(stack, "Acme"))],
      ...account,
    });
    if (mode !== undefined) {
      for (const type of types) {
        const saved = await chooseMode(stack, person, type, mode);
        if (!saved.ok) throw new Error(`${type} cannot be set to ${mode}: ${await saved.text()}`);
      }
    }
    return person;
  }

  type Collection = JobOptions & {
    readonly at?: Date;
    readonly linkFor?: NotificationLinkFor;
  };

  /** The collection run of the tenant; the mails it queues are not sent yet. */
  async function startCollection(
    { tenantId }: { readonly tenantId: TenantId },
    { at = AFTER_NINE, linkFor, ...job }: Collection = {},
  ): Promise<void> {
    setSystemTime(at);
    queued.length = 0;
    const hours = collectedMailHours ?? DEFAULT_COLLECTED_MAIL_HOURS;
    await collectedMailJob(jobContext(tenantId, job), hours, linkFor);
  }

  const mailsTo = ({ id }: { readonly id: string }) =>
    transport.sent.filter((mail) => mail.to === mailAddressOf(id));
  const waiting = ({ id }: { readonly id: string }) =>
    selectMany<{ content: string; deliveryAttemptId: string; mailKey: string | null }>(
      stack.db,
      deliveryCollectedItemsTable,
      { recipientId: id },
    );
  /** The mail rows of the log for one person and type, oldest first. */
  const attemptsOf = ({ id, tenantId }: Person, notificationType: string = DEADLINE) =>
    selectMany<AttemptRow>(
      stack.db,
      deliveryAttemptsTable,
      { recipientId: id, tenantId, notificationType, channel: "email" },
      { orderBy: { col: "createdAt", direction: "asc" } },
    );

  /** The log rows of the tenant as "email sent" or "email skipped:expired", sorted. */
  async function logOf(tenantId: TenantId, where: Row = {}): Promise<string[]> {
    const rows = await selectMany<AttemptRow>(stack.db, deliveryAttemptsTable, {
      tenantId,
      ...where,
    });
    return rows.map((row) => `${row.channel} ${outcomeOfAttempt(row)}`).sort();
  }

  const wakeJobs = () => queued.filter((job) => job.name === DeliveryJobs.collectedMailWake);

  return {
    stack,
    wakeJobs,
    send,
    logOf,
    cipher,
    transport,
    settings,
    jobContext,
    takeSendJobs,
    runSendJobs,
    notify,
    queueItem,
    member,
    startCollection,
    mailsTo,
    waiting,
    attemptsOf,

    async memberWithItem(data?: Row, message: Message = {}): Promise<Account> {
      const person = await member("collected", { types: [message.type ?? DEADLINE] });
      await queueItem(person, data, message);
      return person;
    },

    /** The collection run and the mails it queued; answers with their number. */
    async collect(tenant: { readonly tenantId: TenantId }, run?: Collection): Promise<number> {
      await startCollection(tenant, run);
      return runSendJobs(tenant.tenantId);
    },

    /** The subjects of all mails to the person, how many items wait, and the log of `type`. */
    async fateOf(person: Person, type?: string) {
      return {
        mails: mailsTo(person).map((mail) => mail.subject),
        waiting: (await waiting(person)).length,
        log: (await attemptsOf(person, type)).map(outcomeOfAttempt).sort(),
      };
    },
  };
}
