// @runtime client
import type { ConsentTexts } from "./consent-texts.ts";

export type ConsentScreenOptions = {
  readonly texts?: ConsentTexts;
  /** Leaves the app for the client's redirect address; replaced in tests. */
  readonly redirect?: (url: string) => void;
};

export function followRedirect(url: string): void {
  window.location.assign(url);
}

// The lookbehind lets a match start only at the first slash of a run, so a run inside the path is scanned once.
const TRAILING_SLASHES = /(?<!\/)\/+$/;

/** The authorize route lands on `<consentPath>?client_id=…`; the app picks the path in front of the screen id. */
export function isConsentLocation(pathname: string, search: string, screenId: string): boolean {
  return (
    pathname.replace(TRAILING_SLASHES, "").endsWith(`/${screenId}`) &&
    new URLSearchParams(search).has("client_id")
  );
}

// A repeated `resource` must not collapse into one of its values. Joined by a space it matches no
// address, so the server answers invalid_target.
export function queryKeepingEveryResource(params: URLSearchParams): Record<string, string> {
  const query: Record<string, string> = Object.fromEntries(params);
  const resources = params.getAll("resource");
  if (resources.length > 1) query["resource"] = resources.join(" ");
  return query;
}

// The authorize route forwards the client's own snake_case query; the handlers take camelCase.
export function requestFromSearch(
  params: Readonly<Record<string, string>>,
): Record<string, string> {
  const request: Record<string, string> = {
    responseType: params["response_type"] ?? "",
    clientId: params["client_id"] ?? "",
    redirectUri: params["redirect_uri"] ?? "",
  };
  const optional = {
    codeChallenge: params["code_challenge"],
    codeChallengeMethod: params["code_challenge_method"],
    scope: params["scope"],
    state: params["state"],
    resource: params["resource"],
  };
  for (const [key, value] of Object.entries(optional)) {
    if (value !== undefined) request[key] = value;
  }
  return request;
}

// The client plugin can only mount a prop-less component, so the app's wording is set once at
// plugin creation instead of closing over it in a component factory.
let configured: ConsentScreenOptions = {};

export function configureConsentScreen(options: ConsentScreenOptions): void {
  configured = options;
}

export function consentScreenConfig(): ConsentScreenOptions {
  return configured;
}
