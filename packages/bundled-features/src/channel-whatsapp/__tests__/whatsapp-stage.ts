import { afterAll, beforeEach } from "bun:test";
import {
  configurePiiSubjectKms,
  InMemoryKmsAdapter,
  isPiiCiphertext,
} from "@cosmicdrift/kumiko-framework/crypto";
import type { FeatureDefinition } from "@cosmicdrift/kumiko-framework/engine";
import {
  createTestEnvelopeCipher,
  createTestMasterKeyProvider,
  resetBlindIndexKeyForTests,
  resetPiiSubjectKmsForTests,
  setupTestStackForSuite,
  storedEvents,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import { tenantLifecycleFeatures } from "../../__tests__/feature-bundles.ts";
import {
  createRecordingJobRunner,
  type DispatchedJob,
} from "../../delivery/__tests__/delivery-job-context.ts";
import { configureStageBlindIndexKey } from "../../delivery/__tests__/delivery-stage.ts";
import { scopedForTest } from "../../delivery/__tests__/scoped-delivery-service.ts";
import { createDeliveryFeature } from "../../delivery/feature.ts";
import { createDeliveryTestContext } from "../../delivery/testing.ts";
import type { DeliveryService } from "../../delivery/types.ts";
import { createSecretsFeature } from "../../secrets/feature.ts";
import { createSecretsContext } from "../../secrets/secrets-context.ts";
import { SecretsHandlers } from "../../secrets/web/constants.ts";
import { createUserFeature } from "../../user/feature.ts";
import { whatsappMessageAggregateId, whatsappStatusAggregateId } from "../aggregate-id.ts";
import { WHATSAPP_SECRET_KEYS, type WhatsappStatusKind } from "../constants.ts";
import { createChannelWhatsappFeature } from "../feature.ts";
import type { WhatsappCallContext } from "../graph-client.ts";
import type { ChannelWhatsappOptions } from "../options.ts";
import { readWhatsappMessagePii, readWhatsappStatusPii } from "../pii.ts";
import {
  createInMemoryMeta,
  deliverMetaWebhook,
  metaTextMessage,
  metaWebhookPayload,
} from "../testing.ts";
import { createWhatsappWebhookRoutes } from "../webhook-routes.ts";

export const VERIFY_TOKEN = "fake verify token";
export const RETENTION_DAYS = 30;
/** The number of every person with an account. */
export const PERSON_PHONE = "+4915100000042";

export const SENDER = "4915100000001";
export const SENDER_USER_ID = "DE.13491208655302741918";

type WebhookContent = Omit<Parameters<typeof metaWebhookPayload>[0], "phoneNumberId">;
type Delivery = Parameters<typeof deliverMetaWebhook>[1];
type TextMessage = Partial<Parameters<typeof metaTextMessage>[0]>;

/** A text message, from SENDER unless told otherwise. */
export const textFromSender = (wamid: string, changes: TextMessage = {}) =>
  metaTextMessage({ from: SENDER, wamid, text: "Hallo", ...changes });

/** The answer to a webhook whose items were all handled; whatever is not named is 0. */
export const handled = (counts: Record<string, number>) => ({
  status: 200,
  stored: 0,
  duplicate: 0,
  throttled: 0,
  failed: 0,
  skipped: 0,
  ...counts,
});

/** The names of the fields that hold ciphertext. */
export const sealedFieldsOf = (payload: Record<string, unknown>) =>
  Object.keys(payload)
    .filter((field) => isPiiCiphertext(payload[field]))
    .sort();

// A real KMS outage: key access fails once armed, with no handler replaced.
class FlakyKmsAdapter extends InMemoryKmsAdapter {
  keyAccesses = 0;
  private failFromAccess = Number.POSITIVE_INFINITY;

  /** Runs `write` with a KMS that goes down after `accesses` further accesses. */
  async failingAfter(accesses: number, write: () => Promise<void>): Promise<void> {
    this.failFromAccess = this.keyAccesses + accesses;
    try {
      await write();
    } finally {
      this.failFromAccess = Number.POSITIVE_INFINITY;
    }
  }

  private guardAccess(): void {
    this.keyAccesses += 1;
    if (this.keyAccesses > this.failFromAccess) throw new Error("kms down");
  }

  override async createKey(subject: Parameters<InMemoryKmsAdapter["createKey"]>[0]) {
    this.guardAccess();
    return super.createKey(subject);
  }

  override async getKey(subject: Parameters<InMemoryKmsAdapter["getKey"]>[0]) {
    this.guardAccess();
    return super.getKey(subject);
  }
}

/** The WhatsApp channel against an in-memory Meta, which is emptied before each test. */
export function whatsappSuite(features: readonly FeatureDefinition[] = []) {
  const meta = createInMemoryMeta();
  const kms = new FlakyKmsAdapter();
  const cipher = createTestEnvelopeCipher();
  const masterKeyProvider = createTestMasterKeyProvider();
  const phoneNumberIds = new Map<string, string>();
  const queued: DispatchedJob[] = [];
  const clientOptions: ChannelWhatsappOptions = {
    transport: meta.transport,
    senderRateLimits: [{ limit: 2, windowSeconds: 3600 }],
  };
  let delivery: DeliveryService;

  const stack = setupTestStackForSuite(() => {
    configurePiiSubjectKms(kms);
    configureStageBlindIndexKey();
    return {
      features: [
        ...tenantLifecycleFeatures(),
        createSecretsFeature(),
        createUserFeature(),
        createDeliveryFeature(),
        createChannelWhatsappFeature({
          ...clientOptions,
          eventRetentionDays: RETENTION_DAYS,
          delivery: {
            phoneNumberId: async (_db, { tenantId }) => phoneNumberIds.get(tenantId) ?? "0",
            resolvePhone: async () => PERSON_PHONE,
          },
        }),
        ...features,
      ],
      extraRoutes: [...createWhatsappWebhookRoutes()],
      masterKeyProvider,
      extraContext: (deps) => {
        const context = createDeliveryTestContext(deps, {
          jobRunner: createRecordingJobRunner(queued) as never, // @cast-boundary test-seam — the service only calls dispatch()
          addressCipher: cipher,
        });
        delivery = scopedForTest(context.deliveryService);
        return { ...context, secrets: createSecretsContext({ ...deps, masterKeyProvider }) };
      },
    };
  });
  beforeEach(() => {
    meta.reset();
    queued.length = 0;
  });
  afterAll(() => {
    resetBlindIndexKeyForTests();
    resetPiiSubjectKmsForTests();
  });

  /** A tenant of its own with a sending number and its credentials for Meta. */
  async function newBusiness() {
    const admin = userOfNewTenant(["TenantAdmin", "SystemAdmin"]);
    const { tenantId } = admin;
    const phoneNumberId = `10987654${phoneNumberIds.size + 1000}`;
    phoneNumberIds.set(tenantId, phoneNumberId);
    const appSecret = `fake app secret of ${phoneNumberId}`;
    const accessToken = `fake access token of ${phoneNumberId}`;
    for (const [key, value] of [
      [WHATSAPP_SECRET_KEYS.accessToken, accessToken],
      [WHATSAPP_SECRET_KEYS.appSecret, appSecret],
      [WHATSAPP_SECRET_KEYS.verifyToken, VERIFY_TOKEN],
    ]) {
      await stack.http.writeOk(SecretsHandlers.set, { key, value }, admin);
    }

    // stack.db instead of the context's connection: outside a request that one reads no tenant.
    const { db, registry } = stack;
    const secrets = createSecretsContext({ db, registry, masterKeyProvider });
    const callContext: WhatsappCallContext = { tenantId, secrets };

    const eventsOf = (aggregateId: string) => storedEvents(stack.db, { tenantId, aggregateId });
    const messageEvents = (wamid: string) => eventsOf(whatsappMessageAggregateId(tenantId, wamid));
    const statusEvents = (wamid: string, status: WhatsappStatusKind, rawStatus?: string) =>
      eventsOf(whatsappStatusAggregateId(tenantId, wamid, status, rawStatus ?? null));

    async function payloadOfOnly(stored: ReturnType<typeof eventsOf>) {
      const [event, ...others] = await stored;
      if (!event || others.length > 0) throw new Error(`stored ${event ? "twice" : "nothing"}`);
      return event.payload;
    }
    /** The payload of the message; throws unless it is stored exactly once. */
    const messageOf = (wamid: string) => payloadOfOnly(messageEvents(wamid));
    const statusOf = (...status: Parameters<typeof statusEvents>) =>
      payloadOfOnly(statusEvents(...status));

    /** A webhook as Meta signs it. */
    const deliver = (payload: unknown, changes: Partial<Delivery> = {}) =>
      deliverMetaWebhook(stack.app, { tenantId, appSecret, payload, ...changes });

    return {
      admin,
      tenantId,
      phoneNumberId,
      accessToken,
      appSecret,
      /** For calls of the Graph client in the name of the tenant. */
      callContext,
      messageEvents,
      statusEvents,
      messageOf,
      statusOf,
      deliver,

      async receive(content: WebhookContent) {
        const response = await deliver(metaWebhookPayload({ phoneNumberId, ...content }));
        const body: Record<string, unknown> = await response.json();
        return { status: response.status, ...body };
      },

      readMessage: async (wamid: string) =>
        readWhatsappMessagePii(tenantId, await messageOf(wamid)),
      readStatus: async (wamid: string, status: WhatsappStatusKind) =>
        readWhatsappStatusPii(tenantId, await statusOf(wamid, status)),

      /** The event types stored for the message. */
      typesOf: async (wamid: string) => (await messageEvents(wamid)).map(({ type }) => type),
    };
  }

  return {
    stack,
    meta,
    kms,
    cipher,
    queued,
    clientOptions,
    newBusiness,
    notify: (...message: Parameters<DeliveryService["notify"]>) => delivery.notify(...message),
  };
}

export type Business = Awaited<ReturnType<ReturnType<typeof whatsappSuite>["newBusiness"]>>;
