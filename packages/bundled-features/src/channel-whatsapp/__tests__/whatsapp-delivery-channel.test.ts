import { describe, expect, test } from "bun:test";
import type { TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  type ChannelContext,
  ChannelDeferredError,
  type ChannelMessage,
} from "../../delivery/index.ts";
import { createWhatsappDeliveryChannel, type PhoneNumberIdOf } from "../delivery-channel.ts";
import type { WhatsappClient, WhatsappSendResult } from "../graph-client.ts";

const tenantId: TenantId = testTenantId(910);
const ATTEMPT_ID = "0f8fad5b-d9cb-469f-a165-70867728950e";
const message: ChannelMessage = {
  notificationType: "shop:notify:order",
  title: "Order",
  body: undefined,
  data: { template: { name: "order_shipped", language: "pt_BR" } },
};
const context = { tenantId, deliveryAttemptId: ATTEMPT_ID } as unknown as ChannelContext; // @cast-boundary test-seam — the channel reads only tenantId and deliveryAttemptId

function channelAnswering(
  answer: WhatsappSendResult,
  phoneNumberId: string | PhoneNumberIdOf = "109876543210",
) {
  const calls: { callbackData: string | undefined }[] = [];
  const unused = async () => {
    throw new Error("not used by the delivery channel");
  };
  const client: WhatsappClient = {
    sendText: unused,
    sendButtons: unused,
    sendMedia: unused,
    requestContactInfo: unused,
    fetchMedia: unused,
    sendTemplate: async (_ctx, input) => {
      calls.push({ callbackData: input.callbackData });
      return answer;
    },
  };
  return {
    calls,
    channel: createWhatsappDeliveryChannel({ client, phoneNumberId }),
  };
}

describe("whatsapp delivery channel on transient failures", () => {
  for (const code of ["timeout", "unreachable", "connection_lost"] as const) {
    test(`${code} throws so the job tries again with the same attempt id`, async () => {
      const { channel, calls } = channelAnswering({ ok: false, code });
      for (const _ of [1, 2]) {
        const failure = channel.send("+4915100000043", message, context);
        await expect(failure).rejects.toThrow("send_failed");
        await expect(failure).rejects.not.toBeInstanceOf(ChannelDeferredError);
      }
      expect(calls.map((call) => call.callbackData)).toStrictEqual([ATTEMPT_ID, ATTEMPT_ID]);
    });
  }

  test("HTTP 503 from Meta throws so the job sends it again at once", async () => {
    const { channel } = channelAnswering({
      ok: false,
      code: "rejected",
      httpStatus: 503,
      metaCode: null,
    });
    const failure = channel.send("+4915100000043", message, context);
    await expect(failure).rejects.toThrow("send_failed");
    await expect(failure).rejects.not.toBeInstanceOf(ChannelDeferredError);
  });

  test("HTTP 429 from Meta asks the job to wait minutes", async () => {
    const { channel } = channelAnswering({
      ok: false,
      code: "rejected",
      httpStatus: 429,
      metaCode: null,
    });
    const failure = channel.send("+4915100000043", message, context);
    await expect(failure).rejects.toBeInstanceOf(ChannelDeferredError);
    await expect(failure).rejects.toMatchObject({ delayMs: 5 * 60_000 });
  });

  test("a retried send logs the Meta code, never the number", async () => {
    const { channel } = channelAnswering({
      ok: false,
      code: "rejected",
      httpStatus: 400,
      metaCode: 130429,
    });
    const lines: unknown[] = [];
    const logging: ChannelContext = {
      ...context,
      log: { warn: (line, meta) => lines.push([line, meta]) },
    };
    await expect(channel.send("+4915100000043", message, logging)).rejects.toThrow();
    expect(lines).toEqual([
      [
        "whatsapp send will be retried",
        { code: "rejected", httpStatus: 400, metaCode: 130429, deliveryAttemptId: ATTEMPT_ID },
      ],
    ]);
    expect(JSON.stringify(lines)).not.toContain("4915100000043");
  });

  test("a Meta throttle code on HTTP 400 asks the job to wait minutes", async () => {
    const { channel } = channelAnswering({
      ok: false,
      code: "rejected",
      httpStatus: 400,
      metaCode: 130429,
    });
    await expect(channel.send("+4915100000043", message, context)).rejects.toMatchObject({
      name: "ChannelDeferredError",
      delayMs: 5 * 60_000,
    });
  });

  test("a tenant without a sending number fails as missing_credentials and sends nothing", async () => {
    const { channel, calls } = channelAnswering({ ok: true, wamid: "wamid.x" }, async () => null);
    expect(await channel.send("+4915100000043", message, context)).toMatchObject({
      status: "failed",
      error: "missing_credentials",
    });
    expect(calls).toHaveLength(0);
  });

  test("a message without a template is skipped as channel_not_allowed", async () => {
    const { channel, calls } = channelAnswering({ ok: true, wamid: "wamid.x" });
    const plain: ChannelMessage = { ...message, data: { title: "Plain" } };
    expect(await channel.send("+4915100000043", plain, context)).toMatchObject({
      status: "skipped",
      error: "channel_not_allowed",
    });
    expect(calls).toHaveLength(0);
  });

  test("a rejection by Meta ends the attempt without a retry", async () => {
    const { channel } = channelAnswering({
      ok: false,
      code: "rejected",
      httpStatus: 400,
      metaCode: 131026,
    });
    expect(await channel.send("+4915100000043", message, context)).toMatchObject({
      status: "failed",
      error: "http_400",
    });
  });
});
