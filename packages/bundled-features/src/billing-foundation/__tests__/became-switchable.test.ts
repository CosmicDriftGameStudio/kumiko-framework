import { describe, expect, test } from "bun:test";
import { becameSwitchable } from "../desired-quantities.ts";
import {
  INVOICE_PAID_EVENT_QN,
  SUBSCRIPTION_CREATED_EVENT_QN,
  SUBSCRIPTION_UPDATED_EVENT_QN,
} from "../events.ts";
import { SubscriptionStatuses } from "../web/constants.ts";

function stateEvent(id: string, type: string, status: string) {
  return { id, type, payload: { status } };
}

function updateAfter(previousStatus: string, status: string) {
  return [
    stateEvent("e1", SUBSCRIPTION_CREATED_EVENT_QN, previousStatus),
    stateEvent("e2", SUBSCRIPTION_UPDATED_EVENT_QN, status),
  ];
}

describe("becameSwitchable", () => {
  test("incomplete to active is a change into a switchable status", () => {
    expect(
      becameSwitchable(
        updateAfter(SubscriptionStatuses.incomplete, SubscriptionStatuses.active),
        "e2",
      ),
    ).toBe(true);
  });

  test("past_due to active counts, so quantities are caught up after a payment problem", () => {
    expect(
      becameSwitchable(
        updateAfter(SubscriptionStatuses.pastDue, SubscriptionStatuses.active),
        "e2",
      ),
    ).toBe(true);
  });

  test("a canceled predecessor counts", () => {
    expect(
      becameSwitchable(
        updateAfter(SubscriptionStatuses.canceled, SubscriptionStatuses.active),
        "e2",
      ),
    ).toBe(true);
  });

  test("active to active does not", () => {
    expect(
      becameSwitchable(updateAfter(SubscriptionStatuses.active, SubscriptionStatuses.active), "e2"),
    ).toBe(false);
  });

  test("an unknown trigger event id does not", () => {
    expect(
      becameSwitchable(
        updateAfter(SubscriptionStatuses.incomplete, SubscriptionStatuses.active),
        "missing",
      ),
    ).toBe(false);
  });

  test("a non-state event between the two is skipped when looking for the predecessor", () => {
    const stream = [
      stateEvent("e1", SUBSCRIPTION_CREATED_EVENT_QN, SubscriptionStatuses.active),
      stateEvent("e2", INVOICE_PAID_EVENT_QN, SubscriptionStatuses.incomplete),
      stateEvent("e3", SUBSCRIPTION_UPDATED_EVENT_QN, SubscriptionStatuses.active),
    ];
    expect(becameSwitchable(stream, "e3")).toBe(false);
  });
});
