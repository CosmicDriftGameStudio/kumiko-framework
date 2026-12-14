import { describe, expect, test } from "bun:test";
import type { ChannelContext, ChannelMessage } from "../../delivery/index.ts";
import { createPushChannel } from "../push-channel.ts";
import { createInMemoryPushTransport, PushPermanentError } from "../types.ts";

const message: ChannelMessage = {
  notificationType: "probe:notify:ping",
  title: "Ping",
  body: "hello",
  data: { screen: "tasks:screen:edit", id: "42" },
};

// The resolveToken path never touches the db, so an empty context is enough.
const unusedContext: ChannelContext = Object.create(null);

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
});
