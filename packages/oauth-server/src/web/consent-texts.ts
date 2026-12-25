// @runtime client
import {
  CONSENT_ACCOUNT_CHANGED_I18N_KEY,
  CONSENT_REFUSAL_I18N_KEYS,
  type ConnectionRefusal,
} from "../constants.ts";

export function refusalTextKey(refusal: ConnectionRefusal): string {
  return CONSENT_REFUSAL_I18N_KEYS[refusal];
}

const SERVER_FAILURE_KEYS: readonly string[] = [
  CONSENT_ACCOUNT_CHANGED_I18N_KEY,
  ...Object.values(CONSENT_REFUSAL_I18N_KEYS),
];

/** What the page says after a refused decision: the server's own reason if it has a text here. */
export function failureTextKey(i18nKey: string | undefined): string {
  return i18nKey !== undefined && SERVER_FAILURE_KEYS.includes(i18nKey)
    ? i18nKey
    : "oauth-server.consent.failed";
}

/** Each entry is a translation key or plain text; `t()` returns text it cannot find as-is. The
 *  app supplies the wording, the package only ships neutral defaults. */
export type ConsentTexts = {
  readonly heading?: string;
  /** Heading when the result only goes back to this computer: names no client, as nobody vouches for it. */
  readonly loopbackHeading?: string;
  readonly may?: readonly string[];
  readonly mayNot?: readonly string[];
  /** One sentence per requested scope (scope name to key or text), appended to the "may" list.
   *  A scope without an entry is shown by its name, so nothing the client asks for is hidden. */
  readonly scopes?: Readonly<Record<string, string>>;
  /** Extra sentences between the lists and the buttons. */
  readonly notes?: readonly string[];
  /** An exception that fits neither list: shown as a hint banner under both lists, full width. */
  readonly notice?: string;
  /** One sentence saying where the user ends the connection later. */
  readonly disconnect?: string;
};

export type ResolvedConsentTexts = {
  readonly heading: string;
  readonly loopbackHeading: string;
  readonly may: readonly string[];
  readonly mayNot: readonly string[];
  readonly scopes: Readonly<Record<string, string>>;
  readonly notes: readonly string[];
  readonly notice?: string;
  readonly disconnect: string;
};

export const DEFAULT_CONSENT_TEXT_KEYS: ResolvedConsentTexts = {
  heading: "oauth-server.consent.heading",
  loopbackHeading: "oauth-server.consent.loopbackHeading",
  may: ["oauth-server.consent.may.default"],
  mayNot: ["oauth-server.consent.mayNot.default"],
  scopes: { offline_access: "oauth-server.consent.scope.offline_access" },
  notes: [],
  disconnect: "oauth-server.consent.disconnect",
};

export function resolveConsentTexts(texts: ConsentTexts | undefined): ResolvedConsentTexts {
  return {
    heading: texts?.heading ?? DEFAULT_CONSENT_TEXT_KEYS.heading,
    loopbackHeading: texts?.loopbackHeading ?? DEFAULT_CONSENT_TEXT_KEYS.loopbackHeading,
    may: texts?.may ?? DEFAULT_CONSENT_TEXT_KEYS.may,
    mayNot: texts?.mayNot ?? DEFAULT_CONSENT_TEXT_KEYS.mayNot,
    scopes: { ...DEFAULT_CONSENT_TEXT_KEYS.scopes, ...texts?.scopes },
    notes: texts?.notes ?? DEFAULT_CONSENT_TEXT_KEYS.notes,
    ...(texts?.notice !== undefined && { notice: texts.notice }),
    disconnect: texts?.disconnect ?? DEFAULT_CONSENT_TEXT_KEYS.disconnect,
  };
}

/** The "may" list: the app's own sentences, then one per requested scope. */
export function mayItemsOf(
  texts: ResolvedConsentTexts,
  scopes: readonly string[],
): readonly string[] {
  return [...texts.may, ...scopes.map((scope) => texts.scopes[scope] ?? scope)];
}
