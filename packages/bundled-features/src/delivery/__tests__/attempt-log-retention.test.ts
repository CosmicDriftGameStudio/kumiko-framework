import { describe, expect, test } from "bun:test";
import { resolveAttemptLogRetentionDays } from "../attempt-log-retention.ts";
import { createDeliveryFeature } from "../feature.ts";
import { DeliveryJobNames } from "../web/public-names.ts";

describe("attempt log retention option", () => {
  test("defaults to 90 days", () => {
    expect(resolveAttemptLogRetentionDays(undefined)).toBe(90);
  });

  test("false disables retention", () => {
    expect(resolveAttemptLogRetentionDays(false)).toBeUndefined();
  });

  test.each([0, -1, 1.5, Number.NaN])("rejects %p", (days) => {
    expect(() => resolveAttemptLogRetentionDays(days)).toThrow(/attemptLogRetentionDays/);
  });

  test("the delivery feature registers the daily job by default", () => {
    const job = createDeliveryFeature().jobs[DeliveryJobNames.attemptLogRetention];
    expect(job?.trigger).toEqual({ maintenance: true });
  });

  test("attemptLogRetentionDays: false still registers the job, for the proof texts", () => {
    const feature = createDeliveryFeature({ attemptLogRetentionDays: false });
    expect(feature.jobs[DeliveryJobNames.attemptLogRetention]?.trigger).toEqual({
      maintenance: true,
    });
  });

  test("an invalid retention fails at feature creation", () => {
    expect(() => createDeliveryFeature({ attemptLogRetentionDays: 0 })).toThrow(
      /attemptLogRetentionDays/,
    );
  });
});
