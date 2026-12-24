// Queued delivery jobs sit in Redis and in the job-run table. With a master key they carry neither
// the address nor the message in plaintext: both are sealed at dispatch, opened in the send job.

import { beforeEach, describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  defineFeature,
  type JobContext,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import type { Logger } from "@cosmicdrift/kumiko-framework/logging";
import { userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { DELIVERY_CHANNEL_EXTENSION, DeliveryJobs } from "../constants.ts";
import { collectChannels, createDeliveryService } from "../delivery-service.ts";
import { sealJobContent } from "../job-content-seal.ts";
import { deliveryRenderJob, deliverySendJob } from "../jobs.ts";
import { sealRecipientAddress } from "../recipient-address-seal.ts";
import { deliveryAttemptsTable } from "../tables.ts";
import type { ChannelResult } from "../types.ts";
import { createRecordingJobRunner, type DispatchedJob } from "./delivery-job-context.ts";
import { deliverySuite } from "./delivery-stage.ts";
import { scopedForTest } from "./scoped-delivery-service.ts";

const CHANNEL = "sealed-probe";
const TYPE = "app:notify:sealed";
const ADDRESS = "alice.sealed@example.com";
const DATA = { title: "Sealed-Title", body: "Sealed-Body", orderRef: "Sealed-Ref" };
const MESSAGE = { route: { [CHANNEL]: ADDRESS }, data: DATA };
const FOREIGN_IBAN = "iban-DE00-foreign-pii-field";
const FOREIGN_ADDRESS = "bob.other-tenant@example.com";

const sentTo: string[] = [];
const probeChannel = defineFeature("sealed-probe", (r) => {
  r.requires({ features: ["delivery"] });
  r.applyExtension({
    name: DELIVERY_CHANNEL_EXTENSION,
    entity: CHANNEL,
    mode: "queued",
    render: async () => ({ html: "<p>x</p>", subject: "x" }),
    send: async (address: string): Promise<ChannelResult> => {
      sentTo.push(address);
      return { status: "sent" };
    },
  });
});

const { stack, cipher, send, takeSendJobs, jobContext, logOf } = deliverySuite({
  features: [probeChannel],
});

beforeEach(() => {
  sentTo.length = 0;
});

type Payload = Record<string, unknown>;
type Key = "with the key" | "without the key";

/** The last attempt of a job, as the worker sees it, and what it writes to the error log. */
function lastAttempt(tenantId: TenantId, key: Key = "with the key") {
  const logged: string[] = [];
  const log: Logger = {
    info: () => {},
    warn: () => {},
    debug: () => {},
    error: (message, details) => {
      logged.push(`${message} ${JSON.stringify(details)}`);
    },
    child: () => log,
  };
  const base = jobContext(tenantId);
  const { configEncryption, ...withoutKey } = base.services;
  const services = key === "with the key" ? { ...withoutKey, configEncryption } : withoutKey;
  const ctx: JobContext = { ...base, finalAttempt: true, obs: { ...base.obs, log }, services };
  return { ctx, logged };
}

const newTenant = () => userOfNewTenant().tenantId;

/** The one send job of a notification to ADDRESS. */
async function queuedJob(tenantId: TenantId): Promise<Payload> {
  await send(tenantId, TYPE, MESSAGE);
  const [job, ...more] = takeSendJobs();
  if (job === undefined || more.length > 0) throw new Error("expected exactly one send job");
  return job;
}

const jobFields = (tenantId: TenantId) => ({
  channelName: CHANNEL,
  tenantId,
  recipientId: null,
  notificationType: TYPE,
  deliveryAttemptId: crypto.randomUUID(),
  priority: "normal",
});

describe("a queued send job", () => {
  test("carries neither address nor message; the channel still gets the address", async () => {
    const tenantId = newTenant();
    const job = await queuedJob(tenantId);
    const serialized = JSON.stringify(job);
    for (const secret of [ADDRESS, ...Object.values(DATA)]) {
      expect(serialized).not.toContain(secret);
    }
    for (const field of ["content", "address", "message"]) expect(job).not.toHaveProperty(field);
    expect(job["sealedContent"]).toBeString();

    await deliverySendJob(job, lastAttempt(tenantId).ctx);
    expect(sentTo).toEqual([ADDRESS]);
    expect(await logOf(tenantId)).toEqual([`${CHANNEL} sent`]);
  });

  test.each<
    [name: string, key: Key, change: (tenantId: TenantId) => Promise<Payload>, secret: string]
  >([
    ["the job has no key", "without the key", async () => ({}), ADDRESS],
    [
      "its content was sealed for another purpose",
      "with the key",
      async (tenantId) => ({ sealedContent: await cipher.encrypt(FOREIGN_IBAN, { tenantId }) }),
      FOREIGN_IBAN,
    ],
    [
      "its content was sealed for another tenant",
      "with the key",
      async () =>
        sealJobContent(
          { address: FOREIGN_ADDRESS, message: { notificationType: TYPE, title: "Other" } },
          newTenant(),
          cipher,
        ),
      FOREIGN_ADDRESS,
    ],
  ])("fails without sending or leaking when %s", async (_name, key, change, secret) => {
    const tenantId = newTenant();
    const job = { ...(await queuedJob(tenantId)), ...(await change(tenantId)) };
    const { ctx, logged } = lastAttempt(tenantId, key);

    const failure = await deliverySendJob(job, ctx).then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(failure).toEqual(new Error("send_failed"));
    expect(sentTo).toEqual([]);
    expect(await logOf(tenantId)).toEqual([`${CHANNEL} failed:send_failed`]);
    const rows = await selectMany(stack.db, deliveryAttemptsTable, { tenantId });
    expect(JSON.stringify([logged, rows])).not.toContain(secret);
  });

  test("is not queued at all by an app without a key: the channel sends at once", async () => {
    const dispatched: DispatchedJob[] = [];
    const tenantId = newTenant();
    const { db, registry } = stack;
    const jobRunner = createRecordingJobRunner(dispatched);
    const channels = collectChannels(registry);
    const service = scopedForTest(createDeliveryService({ db, registry, channels, jobRunner }));
    await service.notify(TYPE, MESSAGE, createSystemUser(tenantId), tenantId);
    expect(dispatched).toEqual([]);
    expect(sentTo).toEqual([ADDRESS]);
  });

  test("is rejected with both plain and sealed content, and with neither", async () => {
    const tenantId = newTenant();
    const job = jobFields(tenantId);
    const content = { address: ADDRESS, message: { notificationType: TYPE, title: "Invalid" } };
    const { ctx } = lastAttempt(tenantId);
    await expect(deliverySendJob({ ...job, content, sealedContent: "x" }, ctx)).rejects.toThrow();
    await expect(deliverySendJob(job, ctx)).rejects.toThrow();
    expect(sentTo).toEqual([]);
  });
});

// Jobs of earlier versions are still in Redis at deploy time and must not fail.
describe("a job queued by an earlier version", () => {
  const oldJob = (tenantId: TenantId) => ({
    ...jobFields(tenantId),
    message: { notificationType: TYPE, title: "Legacy" },
  });

  test.each<Key>(["with the key", "without the key"])(
    "sends to its plain address %s",
    async (key) => {
      const tenantId = newTenant();
      const job = { ...oldJob(tenantId), address: ADDRESS };
      await deliverySendJob(job, lastAttempt(tenantId, key).ctx);
      expect(sentTo).toEqual([ADDRESS]);
    },
  );

  test("sends to its sealed address", async () => {
    const tenantId = newTenant();
    const seal = await sealRecipientAddress(ADDRESS, tenantId, cipher);
    await deliverySendJob({ ...oldJob(tenantId), ...seal }, lastAttempt(tenantId).ctx);
    expect(sentTo).toEqual([ADDRESS]);
  });

  test("renders in its own job, which queues the send job without the address", async () => {
    const tenantId = newTenant();
    const seal = await sealRecipientAddress(ADDRESS, tenantId, cipher);
    const dispatched: DispatchedJob[] = [];
    const jobRunner = { ...createRecordingJobRunner(dispatched), handleEvent: async () => {} };
    const { ctx: withKey } = lastAttempt(tenantId);
    const ctx: JobContext = { ...withKey, services: { ...withKey.services, jobRunner } };
    await deliveryRenderJob({ ...oldJob(tenantId), ...seal }, ctx);

    const rendered = { html: "<p>x</p>", subject: "x" };
    expect(dispatched).toMatchObject([{ name: DeliveryJobs.send, payload: { rendered } }]);
    expect(JSON.stringify(dispatched)).not.toContain(ADDRESS);
    expect(sentTo).toEqual([]);
    await deliverySendJob(dispatched[0]?.payload ?? {}, ctx);
    expect(sentTo).toEqual([ADDRESS]);
  });

  test("is rejected with both a plain and a sealed address, and with neither", async () => {
    const tenantId = newTenant();
    const job = oldJob(tenantId);
    const { ctx } = lastAttempt(tenantId);
    const both = { address: ADDRESS, sealedAddress: "x" };
    await expect(deliverySendJob({ ...job, ...both }, ctx)).rejects.toThrow();
    await expect(deliverySendJob(job, ctx)).rejects.toThrow();
    expect(sentTo).toEqual([]);
  });
});
