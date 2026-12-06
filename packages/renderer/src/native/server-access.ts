import { APP_SCHEMA_API_PATH, isAppSchemaPayload } from "../app/app-schema-payload.ts";
import { type AppSchema, toAppSchema } from "../app/feature-schema.ts";
import { type FetchLike, LOCALE_HEADER_NAME } from "../live/index.ts";

export type NativeSchemaFetchResult =
  | { readonly kind: "loaded"; readonly app: AppSchema }
  | { readonly kind: "session-ended" }
  | { readonly kind: "unauthorized" }
  | { readonly kind: "failed" };

export type NativeFetch = FetchLike;

/** Sends the bearer token and the active locale (`X-Locale`) on every call. `credentials: "omit"` because the login answer sets cookies and the
 *  server refuses a cookie together with a bearer token. */
export function createBearerFetch(
  getToken: () => string | undefined,
  baseFetch?: NativeFetch,
  getLocale?: () => string | undefined,
): NativeFetch {
  return (input, init) => {
    const headers = new Headers(init?.headers);
    const token = getToken();
    if (token !== undefined) headers.set("Authorization", `Bearer ${token}`);
    const locale = getLocale?.();
    if (locale !== undefined) headers.set(LOCALE_HEADER_NAME, locale);
    const send = baseFetch ?? globalThis.fetch;
    return send(input, { ...init, headers, credentials: "omit" });
  };
}

/** Never throws: every failure mode resolves to a result kind. */
export async function fetchNativeAppSchema(options: {
  readonly serverUrl: string;
  readonly fetchWithToken: NativeFetch;
  readonly signal?: AbortSignal;
}): Promise<NativeSchemaFetchResult> {
  let response: Response;
  try {
    response = await options.fetchWithToken(`${options.serverUrl}${APP_SCHEMA_API_PATH}`, {
      headers: { Accept: "application/json" },
      ...(options.signal !== undefined && { signal: options.signal }),
    });
  } catch {
    return { kind: "failed" };
  }
  if (response.status === 401) return { kind: "session-ended" };
  if (response.status === 403) return { kind: "unauthorized" };
  if (!response.ok) return { kind: "failed" };
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    return { kind: "failed" };
  }
  return isAppSchemaPayload(payload)
    ? { kind: "loaded", app: toAppSchema(payload) }
    : { kind: "failed" };
}
