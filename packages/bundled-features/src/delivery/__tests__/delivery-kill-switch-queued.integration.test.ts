// The emergency stop of a channel also stops what was queued before it was set: the send job asks
// the resolver again right before sending.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { DELIVERY_KILL_SWITCH_EXTENSION_KEY } from "../constants.ts";
import { deliverySendJob } from "../jobs.ts";
import { createDeliveryJobContext } from "./delivery-job-context.ts";
import {
  lastOutageMailAttempt,
  mailsSent,
  notifyAndQueueOutageMail,
  outageCipher,
  type QueuedOutageStack,
  setupQueuedOutageStack,
} from "./queued-outage-harness.ts";

const tenantId: TenantId = testTenantId(881);
const address = "reader@kill-switch.example";

let outage: QueuedOutageStack;
let killed = false;
const isChannelKilled = async () => killed;

const jobContext = (jobTenantId: TenantId) =>
  createDeliveryJobContext({
    stack: outage.stack,
    tenantId: jobTenantId,
    cipher: outageCipher,
    extensions: { [DELIVERY_KILL_SWITCH_EXTENSION_KEY]: isChannelKilled },
  });

const queueMail = () =>
  notifyAndQueueOutageMail(outage.service, tenantId, { route: { email: address } });

beforeAll(async () => {
  outage = await setupQueuedOutageStack({ isChannelKilled });
});

afterAll(async () => {
  await outage.stack.cleanup();
});

describe("the emergency stop of a channel", () => {
  test("stops a message that was already waiting and the log names the reason", async () => {
    killed = false;
    const payload = await queueMail();

    killed = true;
    await deliverySendJob(payload, jobContext(tenantId));

    expect(mailsSent).toEqual([]);
    expect(await lastOutageMailAttempt(outage.stack, tenantId)).toBe("skipped:channel_disabled");
  });

  test("a waiting message goes out while no stop is set", async () => {
    killed = false;
    const payload = await queueMail();

    await deliverySendJob(payload, jobContext(tenantId));

    expect(mailsSent).toEqual([address]);
    expect(await lastOutageMailAttempt(outage.stack, tenantId)).toBe("sent");
  });
});
