import { describe, expect, test } from "bun:test";
import { DeliveryJobNames, deliveryPriorityRank } from "../constants.ts";
import { createDeliveryFeature } from "../feature.ts";

const jobs = createDeliveryFeature().jobs;

describe("delivery job options", () => {
  test("a failed send is first retried after seconds and still outlasts an outage of minutes", () => {
    const send = jobs[DeliveryJobNames.send];
    expect(send?.backoff).toEqual({ type: "exponential", delayMs: 3_000 });
    expect(send?.retries).toBe(7);
  });

  test("the collected mail queues behind every single send", () => {
    expect(jobs[DeliveryJobNames.collectedMail]?.priority).toBeGreaterThan(
      deliveryPriorityRank.low,
    );
  });
});
