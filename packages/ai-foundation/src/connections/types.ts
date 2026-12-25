import type { ProviderRoute } from "../providers/provider-credentials.ts";

/**
 * One model as a connection's `/models` listing reports it. Only what the capability mapping
 * and the capability filter read; fields a backend does not report stay absent.
 */
export type CatalogModelRecord = {
  readonly id: string;
  readonly inputModalities?: readonly string[] | undefined;
  readonly outputModalities?: readonly string[] | undefined;
  readonly supportedParameters?: readonly string[] | undefined;
  readonly maxCompletionTokens?: number | undefined;
  /** Context window in tokens as the listing reports it (OpenRouter `context_length`). */
  readonly contextLength?: number | undefined;
};

/** Where a plugin reads a connection's models and capabilities from. */
export type ModelScope = {
  readonly tenantId: string;
  readonly connectionId: string;
  /** The persisted model listing of this connection; undefined until it was fetched once. */
  readonly catalog: readonly CatalogModelRecord[] | undefined;
};

export type ResolvedConnection = {
  readonly connectionId: string;
  /** Connection kind, which is also the id of the adapter (plugin) that serves it. */
  readonly kind: string;
  readonly adapter: string;
  readonly route: ProviderRoute;
};

/** A connection as the capability filter and the screens see it: no credentials, only presence. */
export type ConnectionSummary = {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
  readonly endpoint: string | undefined;
  readonly isPlatform: boolean;
};
