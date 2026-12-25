import { describe, expect, test } from "bun:test";
import { AiFoundationI18nKeys } from "@cosmicdrift/kumiko-ai-foundation/web";
import { isTranscriptionBudgetExceeded } from "../transcription-quota.ts";

describe("isTranscriptionBudgetExceeded", () => {
  test("is true only for the monthly transcription budget", () => {
    expect(
      isTranscriptionBudgetExceeded({
        isSuccess: false,
        error: { i18nKey: AiFoundationI18nKeys.transcriptionBudgetExceeded },
      }),
    ).toBe(true);
  });

  test("the per-minute rate limit and successes are not the budget", () => {
    expect(
      isTranscriptionBudgetExceeded({
        isSuccess: false,
        error: { i18nKey: "errors.rate_limited" },
      }),
    ).toBe(false);
    expect(isTranscriptionBudgetExceeded({ isSuccess: true })).toBe(false);
  });
});
