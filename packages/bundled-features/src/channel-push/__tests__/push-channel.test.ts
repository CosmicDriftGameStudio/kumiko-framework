import { describe, expect, spyOn, test } from "bun:test";
import { createRegistry, defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { withoutPushData } from "../../channel-in-app/index.ts";
import type { ChannelContext, ChannelMessage } from "../../delivery/index.ts";
import { createPushChannel } from "../push-channel.ts";
import { createInMemoryPushTransport, PushPermanentError } from "../types.ts";

const message: ChannelMessage = {
  notificationType: "probe:notify:ping",
  title: "Ping",
  body: "hello",
  data: { screen: "tasks:screen:edit", id: "42" },
};

const catalogFeature = defineFeature("probe", (r) => {
  r.notification({
    name: "outage",
    templates: { push: () => ({ title: "Outage" }) },
    catalog: {
      kind: "alarm",
      category: "outages",
      channels: { push: "on" },
      timeToLiveMinutes: 10,
      sound: true,
    },
  });
  r.notification({
    name: "digest",
    templates: { push: () => ({ title: "Digest" }) },
    catalog: {
      kind: "notice",
      category: "digests",
      channels: { push: "on" },
      timeToLiveMinutes: 60,
    },
  });
});

// The resolveToken path never touches the db, so a context with the registry is enough.
const unusedContext: ChannelContext = Object.assign(Object.create(null), {
  registry: createRegistry([catalogFeature]),
});

describe("push channel with resolveToken", () => {
  test("a permanent failure comes back as failed instead of a throw, a transient one still throws", async () => {
    const permanent = createPushChannel({
      transport: {
        send: async () => {
          throw new PushPermanentError("DeviceNotRegistered");
        },
      },
      resolveToken: async () => "t",
    });
    expect(await permanent.send("t", message, unusedContext)).toEqual({
      status: "failed",
      error: "send_failed",
      address: "t",
    });
    const transient = createPushChannel({
      transport: {
        send: async () => {
          throw new Error("other");
        },
      },
      resolveToken: async () => "t",
    });
    await expect(transient.send("t", message, unusedContext)).rejects.toThrow("other");
  });

  test("the resolved token is the address and goes to the transport unchanged", async () => {
    const transport = createInMemoryPushTransport();
    const channel = createPushChannel({
      transport,
      resolveToken: async (userId) => (userId === "known" ? "token-known" : null),
    });

    expect(await channel.resolve?.("known", unusedContext)).toBe("token-known");
    expect(await channel.resolve?.("unknown", unusedContext)).toBeNull();

    const result = await channel.send("token-known", message, unusedContext);
    expect(result).toEqual({ status: "sent", address: "token-known" });
    expect(transport.sent).toEqual([
      {
        token: "token-known",
        title: "Ping",
        body: "hello",
        data: message.data,
        notificationType: "probe:notify:ping",
      },
    ]);
  });

  test("a message with a catalog entry sends only title, text, type and target, with sound and expiry", async () => {
    const transport = createInMemoryPushTransport();
    const channel = createPushChannel({ transport, resolveToken: async () => "t" });
    const target = { screenId: "tasks:screen:edit", entityId: "42" };

    await channel.send(
      "t",
      {
        notificationType: "probe:notify:outage",
        title: "Outage",
        body: "Open the app",
        data: { customerName: "Ada Lovelace", amount: "120,00 EUR", iban: "DE00", target },
      },
      unusedContext,
    );

    expect(transport.sent).toEqual([
      {
        token: "t",
        title: "Outage",
        body: "Open the app",
        data: { target },
        notificationType: "probe:notify:outage",
        sound: true,
        timeToLiveSeconds: 600,
      },
    ]);
  });

  test("the fields meant for the push payload are not kept in the inbox", () => {
    expect(withoutPushData({ text: "a", pushData: { screen: "monitors" } })).toEqual({ text: "a" });
  });

  test("the time a message waited in the queue is taken off its time to live", async () => {
    const now = Date.now();
    const clock = spyOn(Date, "now").mockReturnValue(now);
    try {
      const transport = createInMemoryPushTransport();
      const channel = createPushChannel({ transport, resolveToken: async () => "t" });
      const alarm = { ...message, notificationType: "probe:notify:outage" };
      for (const waitedMinutes of [0, 9, 11]) {
        await channel.send("t", alarm, {
          ...unusedContext,
          queuedAtEpochMs: now - waitedMinutes * 60_000,
        });
      }
      expect(transport.sent.map((sent) => sent.timeToLiveSeconds)).toStrictEqual([600, 60, 1]);
    } finally {
      clock.mockRestore();
    }
  });

  test("a notice is silent, and a target that is not well-formed leaves no data", async () => {
    const transport = createInMemoryPushTransport();
    const channel = createPushChannel({ transport, resolveToken: async () => "t" });

    await channel.send(
      "t",
      {
        notificationType: "probe:notify:digest",
        title: "Digest",
        body: undefined,
        data: { customerName: "Ada Lovelace", target: { screenId: "not a screen" } },
      },
      unusedContext,
    );

    expect(transport.sent).toEqual([
      {
        token: "t",
        title: "Digest",
        body: undefined,
        data: undefined,
        notificationType: "probe:notify:digest",
        sound: false,
        timeToLiveSeconds: 3600,
      },
    ]);
  });
});
