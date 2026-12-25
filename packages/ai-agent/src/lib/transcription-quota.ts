// @runtime client
import { AiFoundationI18nKeys } from "@cosmicdrift/kumiko-ai-foundation/web";

type WriteOutcome =
  | { readonly isSuccess: true }
  | { readonly isSuccess: false; readonly error: { readonly i18nKey: string } };

/** The month's transcription seconds are used up, as opposed to the per-minute rate limit. */
export function isTranscriptionBudgetExceeded(result: WriteOutcome): boolean {
  return (
    !result.isSuccess && result.error.i18nKey === AiFoundationI18nKeys.transcriptionBudgetExceeded
  );
}
