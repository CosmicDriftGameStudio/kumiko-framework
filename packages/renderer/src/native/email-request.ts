import { type FetchLike, LOCALE_HEADER_NAME } from "../live/index.ts";
import { retryAfterSecondsOf } from "./sign-in.ts";

export type EmailRequestFlow = "sign-up" | "reset-password" | "unlock-account";

export type EmailRequestOutcome =
  | { readonly kind: "sent" }
  | { readonly kind: "rate-limited"; readonly retryAfterSeconds?: number }
  | { readonly kind: "unexpected" };

const PATH_BY_FLOW: Readonly<Record<EmailRequestFlow, string>> = {
  "sign-up": "/api/auth/signup-request",
  "reset-password": "/api/auth/request-password-reset",
  "unlock-account": "/api/auth/request-account-unlock",
};

/**
 * Asks the server to mail a link for the flow. The server answers every well-formed request alike, so a known
 * address and an unknown one are indistinguishable here too: the outcome never depends on the address.
 */
export async function requestByEmail(options: {
  readonly serverUrl: string;
  readonly flow: EmailRequestFlow;
  readonly email: string;
  readonly locale?: string;
  readonly fetch?: FetchLike;
}): Promise<EmailRequestOutcome> {
  try {
    const send = options.fetch ?? globalThis.fetch;
    const response = await send(`${options.serverUrl}${PATH_BY_FLOW[options.flow]}`, {
      method: "POST",
      credentials: "omit",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        ...(options.locale !== undefined && { [LOCALE_HEADER_NAME]: options.locale }),
      },
      body: JSON.stringify({ email: options.email.trim() }),
    });
    if (response.status === 429) {
      const retryAfterSeconds = retryAfterSecondsOf(response);
      return {
        kind: "rate-limited",
        ...(retryAfterSeconds !== undefined && { retryAfterSeconds }),
      };
    }
    return response.status >= 200 && response.status < 300
      ? { kind: "sent" }
      : { kind: "unexpected" };
  } catch {
    return { kind: "unexpected" };
  }
}
