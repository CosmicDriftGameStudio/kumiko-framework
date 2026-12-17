// An app that turns the test sound on gets an audible test alarm; the default stays silent.

import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { PUSH_TEST_JOB, PushDeviceHandlers } from "../constants.ts";
import {
  DEVICE_PASSWORD,
  DEVICE_TENANT,
  type DeviceStack,
  setupDeviceStack,
} from "./device-stack.ts";

let ctx: DeviceStack;

beforeAll(async () => {
  ctx = await setupDeviceStack({ testSound: true });
});
afterAll(async () => {
  await ctx.stack.cleanup();
});
beforeEach(async () => {
  await ctx.reset();
});

test("with testSound on, the test alarm rings", async () => {
  const { userId } = await ctx.h.seedUser("sound@example.com", DEVICE_PASSWORD);
  const { sid } = await ctx.h.login("sound@example.com", DEVICE_PASSWORD);
  const phone = { id: userId, tenantId: DEVICE_TENANT, roles: ["User"], sid };
  await ctx.stack.http.writeOk(
    PushDeviceHandlers.registerDevice,
    { platform: "ios", token: "token-phone" },
    phone,
  );
  await ctx.runJob(PUSH_TEST_JOB, {
    userId,
    locale: "en",
    sendAtMs: Temporal.Now.instant().epochMilliseconds - 1,
  });
  expect(ctx.transport.sent.map((message) => message.sound)).toEqual([true]);
});
