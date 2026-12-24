// A queued channel hands its message to the delivery.send job: what the job carries, what it checks
// before sending, and which job runner a stack with the delivery test context uses.

import { beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import {
  defineFeature,
  type JobContext,
  type TenantId,
  templateVariable,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  createEnvMasterKeyProvider,
  type SecretsContext,
} from "@cosmicdrift/kumiko-framework/secrets";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { probeWriteHandler } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { storedTenant } from "../../__tests__/account-stage.ts";
import { createChannelPushFeature } from "../../channel-push/feature.ts";
import { createInMemoryPushTransport } from "../../channel-push/types.ts";
import { createSecretsContext } from "../../secrets/secrets-context.ts";
import { DELIVERY_CHANNEL_EXTENSION, DeliveryJobs } from "../constants.ts";
import { deliverySendJob } from "../jobs.ts";
import { createDeliveryNotifyFactory } from "../notify-factory.ts";
import type { ChannelContext, ChannelMessage, DeliveryService } from "../types.ts";
import { deliverySuite, REPORT } from "./delivery-stage.ts";

const WELCOME = "app:notify:welcome";

const appFeature = defineFeature("app", (r) => {
  r.requires({ features: ["delivery"] });
  const text = templateVariable.text({ required: true });
  r.notification({
    name: "welcome",
    variables: { title: text, body: text, subject: text },
    template: {
      en: {
        body:
          '<h1><span data-variable="title"></span></h1>' +
          '<p><span data-variable="body"></span></p>',
      },
    },
    meta: { en: { subject: "{{subject}}" } },
  });
  const message = z.object({
    to: z.string().optional(),
    route: z.object({ probe: z.string() }).optional(),
    immediate: z.boolean().optional(),
  });
  r.writeHandler(
    probeWriteHandler(
      "notify",
      message,
      async (ctx, target) => {
        const data = { title: "Hello", body: "sent by a job", subject: "Welcome aboard" };
        await ctx.notify?.(WELCOME, { ...target, data });
      },
      ["Member"],
    ),
  );
});

/** What each step of a queued channel gets to see. */
type Step = { step: string; locale: string | undefined; secrets: SecretsContext | undefined };
let steps: Step[] = [];
const record = (step: string, message: ChannelMessage, ctx: ChannelContext) =>
  steps.push({ step, locale: message.locale, secrets: ctx.secrets });
const probeChannel = defineFeature("probe-channel", (r) => {
  r.requires({ features: ["delivery"] });
  r.applyExtension({
    name: DELIVERY_CHANNEL_EXTENSION,
    entity: "probe",
    mode: "queued",
    render: async (message: ChannelMessage, ctx: ChannelContext) => {
      record("render", message, ctx);
      return { html: "<p>x</p>", subject: "x" };
    },
    send: async (_address: string, message: ChannelMessage, ctx: ChannelContext) => {
      record("send", message, ctx);
      return { status: "sent" as const };
    },
  });
});

const pushTransport = createInMemoryPushTransport();
let secrets: SecretsContext;
const options: Parameters<typeof deliverySuite>[0] = {
  features: [
    createChannelPushFeature({
      transport: pushTransport,
      resolveToken: async (userId) => `push-token-${userId}`,
    }),
    probeChannel,
    appFeature,
  ],
  service: ({ db, registry }) => {
    const masterKeyProvider = createEnvMasterKeyProvider({
      env: {
        KUMIKO_SECRETS_MASTER_KEY_V1: randomBytes(32).toString("base64"),
        KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
      },
    });
    secrets = createSecretsContext({ db, masterKeyProvider, registry });
    return { secrets };
  },
};

beforeEach(() => {
  steps = [];
});

const route = { probe: "ops" };
const data = { title: "T", body: "B", subject: "S" };

describe("queued jobs", () => {
  const { stack, send, member, logOf, mailsTo, takeSendJobs, settings, jobContext } =
    deliverySuite(options);

  test("mail and push wait for their jobs, the app gets its message at once", async () => {
    const { id: to, tenantId } = await member();
    await send(tenantId, WELCOME, { to, data });
    const jobs = takeSendJobs();
    expect(jobs.map((job) => job["channelName"]).sort()).toEqual(["email", "push"]);
    expect(jobs.map((job) => typeof job["deliveryAttemptId"])).toEqual(["string", "string"]);
    expect(mailsTo({ id: to })).toEqual([]);
    expect(await logOf(tenantId)).toEqual(["email queued", "inApp sent", "push queued"]);
  });

  test("a job that cannot be queued closes its attempt as failed", async () => {
    const { id: to, tenantId } = await member();
    const failing = {
      dispatch: async () => {
        throw new Error("queue unavailable");
      },
    };
    await send(tenantId, WELCOME, { to, data }, failing);
    expect(await logOf(tenantId)).toEqual([
      "email failed:channel_error",
      "inApp sent",
      "push failed:channel_error",
    ]);
  });

  // The lower number is the higher priority of the queue.
  test.each([
    ["critical", 1],
    ["normal", 2],
    ["low", 3],
  ] as const)("a %s message gets the job priority %i", async (priority, expected) => {
    const { id: to, tenantId } = await member();
    const queued: unknown[] = [];
    const recording = {
      dispatch: async (name: string, _payload: unknown, meta?: { readonly priority?: number }) => {
        queued.push([name, meta?.priority]);
      },
    };
    await send(tenantId, WELCOME, { to, data, priority }, recording);
    expect(queued).toEqual(Array(2).fill([DeliveryJobs.send, expected]));
  });

  test.each([
    ["is not sent when its channel is stopped meanwhile", true, 0, "skipped:channel_disabled"],
    ["goes out while no stop is set", false, 1, "sent"],
  ])("a waiting mail %s", async (_title, stopped, mails, outcome) => {
    const { id: to, tenantId } = await member();
    await send(tenantId, REPORT, { to, data });
    const [mail] = takeSendJobs();
    settings.mailStopped = stopped;
    await deliverySendJob(mail ?? {}, jobContext(tenantId));
    expect(mailsTo({ id: to })).toHaveLength(mails);
    expect(await logOf(tenantId, { channel: "email" })).toEqual([`email ${outcome}`]);
  });

  // Payloads queued before content was sealed carry it in the open, and possibly no locale.
  const unsealed = {
    sealedContent: undefined,
    content: { address: "ops", message: { notificationType: WELCOME, title: "T" } },
  };
  test.each([
    ["de-AT", {}],
    [undefined, unsealed],
  ])("render and send both see locale %p and the secrets", async (locale, changes) => {
    const tenantId = await storedTenant(stack);
    await send(tenantId, WELCOME, { route, data, locale: "de-AT" });
    const [job] = takeSendJobs();
    const context = jobContext(tenantId);
    const services = { ...context.services, secrets };
    await deliverySendJob({ ...job, ...changes }, { ...context, services });
    expect(steps.map(({ step, locale: seen }) => [step, seen])).toEqual([
      ["render", locale],
      ["send", locale],
    ]);
    expect(steps.every((step) => step.secrets === secrets)).toBe(true);
    expect(takeSendJobs()).toEqual([]);
  });

  const withoutSystemDb = (tenantId: TenantId): JobContext => {
    const { systemDb: _systemDb, ...context } = jobContext(tenantId);
    return context;
  };
  test.each([
    ["of another tenant", async () => jobContext(await storedTenant(stack)), "tenant self-check"],
    ["without ctx.systemDb", async (own: TenantId) => withoutSystemDb(own), "ctx.systemDb missing"],
  ])("a job in a context %s is refused, nothing is sent", async (_title, contextFor, refusal) => {
    const { id: to, tenantId } = await member();
    await send(tenantId, REPORT, { to, data });
    const [mail] = takeSendJobs();
    await expect(deliverySendJob(mail ?? {}, await contextFor(tenantId))).rejects.toThrow(refusal);
    expect(mailsTo({ id: to })).toEqual([]);
    expect(takeSendJobs()).toEqual([]);
    expect(await logOf(tenantId, { channel: "email" })).toEqual(["email queued"]);
  });
});

describe.each([
  ["without a job runner", "none", "sent", 1],
  ["with a runner nobody works for", "enqueueOnly", "queued", 0],
] as const)("ctx.notify on a stack %s", (_title, jobs, status, sends) => {
  const { stack, member, logOf } = deliverySuite({ ...options, jobs });
  const sentWith = () => steps.filter(({ step }) => step === "send").map((step) => step.secrets);

  test(`a queued channel is ${status}`, async () => {
    const person = await member();
    await stack.http.writeOk("app:write:notify", { route }, person);
    expect(await logOf(person.tenantId)).toEqual([`probe ${status}`]);
    expect(sentWith()).toEqual(Array(sends).fill(secrets));
  });

  test("an immediate message is sent with the given secrets", async () => {
    const person = await member();
    await stack.http.writeOk("app:write:notify", { route, immediate: true }, person);
    expect(await logOf(person.tenantId)).toEqual(["probe sent"]);
    expect(sentWith()).toStrictEqual([secrets]);
  });
});

describe("ctx.notify on a stack with a working job runner", () => {
  const { stack, member, logOf, mailsTo } = deliverySuite({ ...options, jobs: "worker" });

  test("every queued channel is rendered and sent once the jobs ran", async () => {
    const person = await member();
    await stack.http.writeOk("app:write:notify", { to: person.id }, person);
    await stack.http.writeOk("app:write:notify", { route }, person);
    await stack.drainJobs();
    expect(await logOf(person.tenantId)).toEqual([
      "email sent",
      "inApp sent",
      "probe sent",
      "push sent",
    ]);
    const [mail, ...others] = mailsTo(person);
    expect(others).toEqual([]);
    expect(mail?.subject).toBe("Welcome aboard");
    expect(mail?.html).toContain("sent by a job");
    expect(mail?.html).toContain("<!doctype html>");
    const pushes = pushTransport.sent.filter((push) => push.token === `push-token-${person.id}`);
    expect(pushes).toHaveLength(1);
    expect(steps.map(({ step }) => step)).toEqual(["render", "send"]);
  });
});

test("the notify factory hands the job dispatcher of its context to the service", async () => {
  const seen: unknown[] = [];
  const service: Pick<DeliveryService, "notify"> = {
    notify: async (_type, _message, _user, _tenantId, dispatcher) => {
      seen.push(dispatcher);
      return { kind: "dispatched", deliveries: [] };
    },
  };
  const user = createTestUser({ roles: ["TenantAdmin"] });
  const dispatcher = { dispatch: async () => "job-id" };
  await createDeliveryNotifyFactory(service)(user, user.tenantId, dispatcher)("x:notify:y", {});
  expect(seen).toEqual([dispatcher]);
});
