import type { ProviderFailureClass } from "@cosmicdrift/kumiko-ai-foundation";
import { KumikoError } from "@cosmicdrift/kumiko-framework/errors";
import { PROVIDER_ERROR_CODES } from "./constants.ts";

const PROVIDER_ERROR_HTTP_STATUS = {
  rate_limited: 429,
  unavailable: 503,
  timeout: 504,
  failed: 502,
} as const satisfies Record<ProviderFailureClass, number>;

/**
 * What the stream ends with after a provider failure: a typed code for the failure class and
 * nothing of the provider's text. The original error stays on `cause` for the server log.
 */
export class AgentProviderError extends KumikoError {
  readonly code: string;
  readonly httpStatus: number;

  constructor(
    failureClass: ProviderFailureClass,
    input: {
      readonly message: string;
      readonly i18nKey: string;
      readonly retryAfterSeconds?: number;
    },
    cause: unknown,
  ) {
    super({
      message: input.message,
      i18nKey: input.i18nKey,
      ...(input.retryAfterSeconds !== undefined && { retryAfterSeconds: input.retryAfterSeconds }),
      ...(cause instanceof Error && { cause }),
    });
    this.code = PROVIDER_ERROR_CODES[failureClass];
    this.httpStatus = PROVIDER_ERROR_HTTP_STATUS[failureClass];
  }
}
