import { describe, expect, test } from "bun:test";
import type { NotifyDelivery } from "@cosmicdrift/kumiko-framework/engine";
import { outcomeOf } from "../send-due-lifecycle-mails.ts";

const skipped = (error: NonNullable<NotifyDelivery["error"]>): NotifyDelivery => ({
  channel: "email",
  recipientId: null,
  status: "skipped",
  error,
});

describe("step outcome", () => {
  test("an active operator pause keeps the step open so the mail goes out after the release", () => {
    expect(outcomeOf([skipped("held")])).toBe("open");
  });

  test("a recipient's own choice settles the step", () => {
    expect(outcomeOf([skipped("preference_disabled")])).toBe("skipped");
  });
});
