import { beforeEach } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  access,
  type FeatureDefinition,
  type JobContext,
  SYSTEM_TENANT_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  emptyStackBeforeEachTest,
  outcomeOf,
  updateRows,
} from "@cosmicdrift/kumiko-testing/helpers";
import { parseTenantId } from "@cosmicdrift/kumiko-types/identifiers";
import { type Account, storedAccount } from "../../__tests__/account-stage.ts";
import { seedAuthMailTemplates } from "../../auth-email-password/__tests__/auth-mail-stack.ts";
import { inAppMessagesTable } from "../../channel-in-app/tables.ts";
import {
  createRecordingJobRunner,
  type DispatchedJob,
} from "../../delivery/__tests__/delivery-job-context.ts";
import {
  type AttemptRow,
  deliverySuite,
  mailAddressOf,
  operator,
  outcomeOfAttempt,
} from "../../delivery/__tests__/delivery-stage.ts";
import { deliverySendJob } from "../../delivery/jobs.ts";
import { deliveryAttemptsTable } from "../../delivery/tables.ts";
import { tenantTable } from "../../tenant/schema/tenant.ts";
import { seedTenant } from "../../tenant/seeding.ts";
import {
  BroadcastHandlers,
  BroadcastQueries,
  BroadcastReach,
  BroadcastScope,
  type BroadcastStateValue,
} from "../constants.ts";
import { createBroadcastsFeature } from "../feature.ts";
import type { BroadcastResults } from "../results.ts";
import { sendBroadcasts, startDueBroadcasts } from "../send-job.ts";
import { settleBroadcastResults } from "../settle-results.ts";
import { type BroadcastRecipientRow, broadcastRecipientsTable } from "../tables.ts";

export const BERGER = testTenantId(8101);
export const NORTH = testTenantId(8102);

/** A broadcast to every member of every tenant. */
export const sampleContent = {
  subject: "Wartung am Samstag",
  text: "Am Samstag ist der Dienst von 6 bis 7 Uhr nicht erreichbar.",
  scope: BroadcastScope.all,
  reach: BroadcastReach.allMembers,
} as const;

/** The sums of a broadcast: nobody but the people named. */
export const sums = (people: Partial<BroadcastResults["sums"]> = {}): BroadcastResults["sums"] => ({
  sent: 0,
  bounced: 0,
  "only-app": 0,
  "on-the-way": 0,
  waiting: 0,
  stopped: 0,
  "not-reached": 0,
  ...people,
});

/** What `received` says about a person who got everything exactly once. */
export const ONCE = { mails: 1, entries: 1 };
export const ONLY_IN_APP = { mails: 0, entries: 1 };
export const NOTHING = { mails: 0, entries: 0 };

export type Detail = {
  readonly version: number;
  readonly state: BroadcastStateValue;
  readonly countNow: number;
  readonly canApprove: boolean;
  readonly linkUrl: string;
  readonly linkLabel: string;
  readonly sendAt: string | null;
  readonly rejectionNote: string;
  readonly rejectedText: string;
  readonly notifiedText: string;
  readonly versionText: string;
  readonly resultText: string;
  readonly withdrawnText: string;
  readonly stoppedText: string;
  readonly stopReason: string;
  readonly nextStepText: string;
  readonly resumedText: string;
  readonly sums: BroadcastResults["sums"] | null;
};
type Handler = (typeof BroadcastHandlers)[keyof typeof BroadcastHandlers];
type Values = Readonly<Record<string, unknown>>;
type NotifyArgs = Parameters<NonNullable<JobContext["notify"]>>;

/**
 * Two tenants and the operators Anna, who writes, and Ben, who approves, new for each test. The
 * jobs run when the test says so.
 */
export function broadcastStage(features: readonly FeatureDefinition[] = []) {
  const crew: { anna: Account; ben: Account } = {
    anna: { ...operator, email: "" },
    ben: { ...operator, email: "" },
  };
  const peopleWithoutAddress = new Set<string>();
  // A new window starts with fresh counters.
  const mailLimit = { perHour: 1_000_000, window: 0 };
  /** Runs when the job has read the state and is about to hand the person over. */
  const handOver: { before?: (userId: unknown) => Promise<void> } = {};

  const suite = deliverySuite({
    features: [createBroadcastsFeature(), ...features],
    resolveEmail: async (userId) =>
      peopleWithoutAddress.has(userId) ? "nobody@placeholder.invalid" : mailAddressOf(userId),
    service: ({ redis }) => ({
      rateLimit: {
        redis,
        get maxPerHour() {
          return mailLimit.perHour;
        },
        get keyPrefix() {
          return `broadcasts:rate:${mailLimit.window}`;
        },
      },
    }),
  });
  const { stack } = suite;

  /** An operator of the platform, a member only of `tenants`. */
  const newOperator = (displayName: string, tenants: readonly TenantId[] = []) =>
    storedAccount(stack, { displayName, globalRoles: access.systemAdmin, tenants }).then(
      (account): Account => ({
        ...account,
        tenantId: SYSTEM_TENANT_ID,
        roles: [...access.systemAdmin],
      }),
    );

  emptyStackBeforeEachTest(stack);
  beforeEach(async () => {
    peopleWithoutAddress.clear();
    mailLimit.perHour = 1_000_000;
    mailLimit.window += 1;
    delete handOver.before;
    await seedAuthMailTemplates(stack);
    await seedTenant(stack.db, { id: BERGER, key: "berger", name: "Hausverwaltung Berger" });
    await seedTenant(stack.db, { id: NORTH, key: "north", name: "Verwaltung Nord" });
    crew.anna = await newOperator("Anna Betrieb");
    crew.ben = await newOperator("Ben Betrieb");
  });

  const detail = (id: string, as = crew.ben) =>
    stack.http.queryOk<Detail>(BroadcastQueries.detail, { id }, as);

  /** Calls the handler with the version and the count the person sees. */
  async function attempt(handler: Handler, id: string, as: Account, values: Values = {}) {
    const { version, countNow } = await detail(id, as);
    const seen = { id, version, expectedCount: countNow, ...values };
    return stack.http.write(handler, seen, as);
  }

  /** "200", or why the call was refused: "422 broadcast_same_author". */
  const outcome = async (...call: Parameters<typeof attempt>) => outcomeOf(await attempt(...call));

  async function act(...call: Parameters<typeof attempt>): Promise<void> {
    const response = await attempt(...call);
    if (!response.ok) throw new Error(`${call[0]} was refused: ${await response.text()}`);
  }

  const draft = async (content: Values = {}, as = crew.anna) =>
    (
      await stack.http.writeOk<{ id: string }>(
        BroadcastHandlers.create,
        { ...sampleContent, ...content },
        as,
      )
    ).id;

  async function inReview(content?: Values): Promise<string> {
    const id = await draft(content);
    await act(BroadcastHandlers.submit, id, crew.anna);
    return id;
  }

  async function approved(content?: Values): Promise<string> {
    const id = await inReview(content);
    await act(BroadcastHandlers.approve, id, crew.ben);
    return id;
  }

  /** The hand-over of one tenant, without the run that ends a broadcast. */
  async function handOverIn(tenantId: TenantId): Promise<void> {
    const job = suite.jobContext(tenantId);
    const deliver = job.notify;
    const notify = async (...[type, message]: NotifyArgs) => {
      await handOver.before?.(message.to);
      return deliver?.(type, message);
    };
    await sendBroadcasts(Object.assign(job, { notify }));
  }

  /** The run the platform starts every minute; answers with the jobs it started. */
  async function platformRun(): Promise<readonly string[]> {
    const started: DispatchedJob[] = [];
    const jobRunner = { handleEvent: async () => {}, ...createRecordingJobRunner(started) };
    const job = suite.jobContext(SYSTEM_TENANT_ID);
    await startDueBroadcasts({ ...job, services: { ...job.services, jobRunner } });
    return started.map(({ name }) => name);
  }

  async function handOverAll(tenants: readonly TenantId[] = [BERGER, NORTH]): Promise<void> {
    for (const tenantId of tenants) {
      await handOverIn(tenantId);
      await platformRun();
    }
  }

  /** Sends the mails that wait in the queue; a mail that fails has no further try. */
  async function sendQueuedMails(): Promise<void> {
    for (const mail of suite.takeSendJobs()) {
      const job = suite.jobContext(parseTenantId(mail["tenantId"]) ?? SYSTEM_TENANT_ID);
      await deliverySendJob(mail, { ...job, finalAttempt: true });
    }
  }

  const entriesOf = ({ id: userId }: Pick<Account, "id">) =>
    selectMany<{ title: string }>(stack.db, inAppMessagesTable, { userId });

  return {
    stack,
    transport: suite.transport,
    settings: suite.settings,
    mailsTo: suite.mailsTo,
    crew,
    peopleWithoutAddress,
    mailLimit,
    handOver,
    newOperator,
    detail,
    outcome,
    act,
    draft,
    inReview,
    approved,
    handOverIn,
    handOverAll,
    platformRun,
    sendQueuedMails,
    entriesOf,

    member: (...tenants: readonly TenantId[]) =>
      storedAccount(stack, { roles: ["TenantMember"], tenants }),

    stop: (id: string) => act(BroadcastHandlers.stop, id, crew.ben, { reason: "Falscher Termin" }),
    resume: (id: string) => act(BroadcastHandlers.resume, id, crew.ben),

    /** Minutes of the whole platform: every hand-over, then the queued mails. */
    async minutes(count: number, tenants?: readonly TenantId[]): Promise<void> {
      for (let minute = 0; minute < count; minute += 1) {
        await handOverAll(tenants);
        await sendQueuedMails();
      }
    },

    settle: () => settleBroadcastResults(suite.jobContext(SYSTEM_TENANT_ID)),

    received: (...people: readonly Account[]) =>
      Promise.all(
        people.map(async (person) => ({
          mails: suite.mailsTo(person).length,
          entries: (await entriesOf(person)).length,
        })),
      ),

    /** The mails to the person in the delivery log: "queued", "skipped:withdrawn". */
    mailLogOf: async ({ id: recipientId }: Account) =>
      (
        await selectMany<AttemptRow>(
          stack.db,
          deliveryAttemptsTable,
          { recipientId, channel: "email" },
          { orderBy: { col: "createdAt", direction: "asc" } },
        )
      ).map(outcomeOfAttempt),

    recipientsOf: (where: Values) =>
      selectMany<BroadcastRecipientRow>(stack.db, broadcastRecipientsTable, where),

    closeTenant: (id: TenantId) =>
      updateRows(
        stack.db,
        tenantTable,
        { isEnabled: false },
        { id },
        { projectionOnly: "test closes the tenant after the approval" },
      ),
  };
}
