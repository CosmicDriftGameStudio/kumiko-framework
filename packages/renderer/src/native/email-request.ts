import * as z from "zod";
import { type FetchLike, LOCALE_HEADER_NAME } from "../live/index.ts";
import { retryAfterSecondsOf } from "./sign-in.ts";

export type EmailRequestFlow = "sign-up" | "reset-password" | "unlock-account";

export type EmailRequestOutcome =
  | { readonly kind: "sent" }
  | { readonly kind: "rate-limited"; readonly retryAfterSeconds?: number }
  | { readonly kind: "unexpected" };

const consentLabelKeySchema = z.object({
  data: z.object({ marketingConsent: z.object({ labelKey: z.string().min(1) }) }),
});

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
  /** Sign-up only: the state of the "tips and offers" checkbox; leave out when the page does not show it. */
  readonly marketingConsent?: boolean;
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
      body: JSON.stringify({
        email: options.email.trim(),
        ...(options.marketingConsent !== undefined && {
          marketingConsent: options.marketingConsent,
          source: "app",
        }),
      }),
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

const SIGNUP_STATUS_QUERY = "auth-email-password:query:signup-registration-status";

/**
 * The translation key of the sign-up consent checkbox, or undefined when the server offers none (or cannot be
 * asked). The page shows exactly this text, because the server stores the same key as the proof of what was agreed to.
 */
export async function readSignupConsentLabelKey(options: {
  readonly serverUrl: string;
  readonly fetch?: FetchLike;
}): Promise<string | undefined> {
  try {
    const send = options.fetch ?? globalThis.fetch;
    const response = await send(`${options.serverUrl}/api/query`, {
      method: "POST",
      credentials: "omit",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ type: SIGNUP_STATUS_QUERY, payload: {} }),
    });
    if (!response.ok) return undefined;
    const body: unknown = await response.json();
    const labelKey = consentLabelKeySchema.safeParse(body);
    return labelKey.success ? labelKey.data.data.marketingConsent.labelKey : undefined;
  } catch {
    return undefined;
  }
}
