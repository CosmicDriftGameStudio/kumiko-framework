import { describe, expect, test } from "bun:test";
import { createPlatformPushTransport } from "../platform-transport.ts";
import { createInMemoryPushTransport, type PushMessage, PushPermanentError } from "../types.ts";

const base: PushMessage = { token: "t", title: "Alarm", body: undefined, data: undefined };

describe("platform push transport", () => {
  test("routes by the device platform", async () => {
    const ios = createInMemoryPushTransport();
    const android = createInMemoryPushTransport();
    const transport = createPlatformPushTransport({ ios, android });
    await transport.send({ ...base, platform: "ios" });
    await transport.send({ ...base, platform: "android" });
    await transport.send({ ...base, platform: "android" });
    expect(ios.sent).toHaveLength(1);
    expect(android.sent).toHaveLength(2);
  });

  test("a message without a platform is refused for good with a fixed code", async () => {
    const ios = createInMemoryPushTransport();
    const android = createInMemoryPushTransport();
    const failure = await createPlatformPushTransport({ ios, android })
      .send(base)
      .then(
        () => undefined,
        (err: unknown) => err,
      );
    expect(failure).toBeInstanceOf(PushPermanentError);
    expect((failure as Error).message).toBe("PushPlatformMissing");
    expect(ios.sent.length + android.sent.length).toBe(0);
  });
});
