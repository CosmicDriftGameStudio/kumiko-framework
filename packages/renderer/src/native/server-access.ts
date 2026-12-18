import { APP_SCHEMA_API_PATH, isAppSchemaPayload } from "../app/app-schema-payload.ts";
import { type AppSchema, toAppSchema } from "../app/feature-schema.ts";
import { rendererWarn } from "../dev-console.ts";
import { type FetchLike, LOCALE_HEADER_NAME } from "../live/index.ts";
import { scheduleWithTimeout } from "./schedule-with-timeout.ts";
import type { NativeFileStore } from "./system-controls.ts";

export type NativeSchemaFetchResult =
  | { readonly kind: "loaded"; readonly app: AppSchema }
  | { readonly kind: "session-ended" }
  | { readonly kind: "unauthorized" }
  /** The request never reached the server, e.g. no connection. */
  | { readonly kind: "unreachable" }
  | { readonly kind: "failed" };

/** A request that never reached the server. A TypeError subclass, so existing network-error checks still match; the outbox treats only this type as missing network. */
export class NetworkUnreachableError extends TypeError {
  override readonly name = "NetworkUnreachableError";
}

/** Sends the bearer token and the active locale (`X-Locale`) on every call. `credentials: "omit"` because the login answer sets cookies and the
 *  server refuses a cookie together with a bearer token. */
export function createBearerFetch(
  getToken: () => string | undefined,
  baseFetch?: FetchLike,
  getLocale?: () => string | undefined,
): FetchLike {
  return async (input, init) => {
    const headers = new Headers(init?.headers);
    const token = getToken();
    if (token !== undefined) headers.set("Authorization", `Bearer ${token}`);
    const locale = getLocale?.();
    if (locale !== undefined) headers.set(LOCALE_HEADER_NAME, locale);
    const send = baseFetch ?? globalThis.fetch;
    try {
      return await send(input, { ...init, headers, credentials: "omit" });
    } catch (error) {
      // fetch reports a failed network as a TypeError; an abort or any other error passes through.
      if (error instanceof TypeError && !(error instanceof NetworkUnreachableError)) {
        throw new NetworkUnreachableError(error.message, { cause: error });
      }
      throw error;
    }
  };
}

/** Never throws: every failure mode resolves to a result kind. */
export async function fetchNativeAppSchema(options: {
  readonly serverUrl: string;
  readonly fetchWithToken: FetchLike;
  readonly signal?: AbortSignal;
}): Promise<NativeSchemaFetchResult> {
  let response: Response;
  try {
    response = await options.fetchWithToken(`${options.serverUrl}${APP_SCHEMA_API_PATH}`, {
      headers: { Accept: "application/json" },
      ...(options.signal !== undefined && { signal: options.signal }),
    });
  } catch {
    return { kind: "unreachable" };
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

type SchemaCacheKey = {
  readonly serverUrl: string;
  readonly userId: string;
  readonly tenantId: string | undefined;
};

function schemaCacheName({ serverUrl, userId, tenantId }: SchemaCacheKey): string {
  const safe = (part: string): string => part.replace(/[^A-Za-z0-9._-]/g, "_");
  return `app-schema-${safe(serverUrl)}--${safe(userId)}--${safe(tenantId ?? "")}.json`;
}

/** The last schema this user loaded from this server; undefined when there is none or it does not read. Never throws. */
async function readCachedAppSchema(
  fileStore: NativeFileStore,
  key: SchemaCacheKey,
): Promise<AppSchema | undefined> {
  try {
    const text = await fileStore.readText(schemaCacheName(key));
    if (text === undefined) return undefined;
    const payload: unknown = JSON.parse(text);
    return isAppSchemaPayload(payload) ? toAppSchema(payload) : undefined;
  } catch (error) {
    rendererWarn("[kumiko] cached app schema could not be read", error);
    return undefined;
  }
}

async function writeCachedAppSchema(
  fileStore: NativeFileStore,
  key: SchemaCacheKey,
  app: AppSchema,
): Promise<void> {
  try {
    await fileStore.writeText(schemaCacheName(key), JSON.stringify(app));
  } catch (error) {
    rendererWarn("[kumiko] app schema could not be cached", error);
  }
}

export async function removeCachedAppSchema(
  fileStore: NativeFileStore,
  serverUrl: string,
  userId: string,
  tenantId: string | undefined,
): Promise<void> {
  try {
    await fileStore.remove(schemaCacheName({ serverUrl, userId, tenantId }));
  } catch (error) {
    rendererWarn("[kumiko] cached app schema could not be removed", error);
  }
}

export type NativeSchemaLoad =
  | NativeSchemaFetchResult
  /** The server was out of reach; this is the schema the same user last loaded from it. */
  | { readonly kind: "cached"; readonly app: AppSchema };

/** How long a slow server may take before the cached schema opens the app meanwhile. */
export const SCHEMA_CACHE_AFTER_MS = 3_000;

/**
 * Like `fetchNativeAppSchema`, plus the cache in `fileStore`: a load refreshes it, an unreachable server falls back to it.
 * On a weak connection `showCached` gets the cached schema once after `SCHEMA_CACHE_AFTER_MS` while the request goes on.
 */
export async function loadNativeAppSchema(options: {
  readonly serverUrl: string;
  readonly fetchWithToken: FetchLike;
  readonly signal?: AbortSignal;
  readonly fileStore: NativeFileStore | undefined;
  readonly userId: string;
  readonly tenantId: string | undefined;
  readonly showCached?: (app: AppSchema) => void;
  /** Test seam; starts `run` after `ms` and returns the cancel. */
  readonly wait?: (run: () => void, ms: number) => () => void;
}): Promise<NativeSchemaLoad> {
  const { fileStore, signal, showCached } = options;
  const key: SchemaCacheKey = options;
  let settled = false;
  const cancelWait =
    fileStore === undefined || showCached === undefined
      ? undefined
      : (options.wait ?? scheduleWithTimeout)(() => {
          void readCachedAppSchema(fileStore, key).then((cached) => {
            // The answer or an abort may have come while the cache was read.
            if (cached !== undefined && !settled && signal?.aborted !== true) showCached(cached);
          });
        }, SCHEMA_CACHE_AFTER_MS);
  const result = await fetchNativeAppSchema(options);
  settled = true;
  cancelWait?.();
  if (fileStore === undefined) return result;
  if (result.kind === "loaded") {
    await writeCachedAppSchema(fileStore, key, result.app);
    return result;
  }
  // Only a request that never reached the server opens the cache: a 401 or 403 is the server's answer and stands.
  if (result.kind !== "unreachable") return result;
  const cached = await readCachedAppSchema(fileStore, key);
  return cached === undefined ? result : { kind: "cached", app: cached };
}
