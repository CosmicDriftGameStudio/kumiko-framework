import type { McpOAuthDiscovery } from "@cosmicdrift/kumiko-framework/api";

export type McpServerOptions = {
  /** Own query handler QNs (not the generated get, list, search and find-by tools) that may be exposed
   *  as tools; a handler not listed here is never a tool. An approved handler must not return
   *  personal data under its own field names: the PII stripping only knows entity field names. Default none. */
  readonly queryAllowlist?: readonly string[];
  /** Offer the generated entity tools (get, list, search, find by). `false` leaves only the handlers in
   *  `queryAllowlist` and `writeAllowlist`: nothing else is listed or callable. Default true. */
  readonly generatedTools?: boolean;
  /** Write handler QNs that may be exposed as tools; only `effect: "proposal"` ones ever are. Default none. */
  readonly writeAllowlist?: readonly string[];
  /** Browser origins allowed to call the route. A request without `Origin` always passes. Default none. */
  readonly originAllowlist?: readonly string[];
  /** Makes the route discoverable for MCP clients that sign in with OAuth: serves the protected resource
   *  metadata (RFC 9728) and adds it to every 401. Needs `auth.publicOrigin`. Default off. */
  readonly oauth?: McpOAuthDiscovery;
  /** Test seams; production keeps the defaults (30 s, 1 MiB). */
  readonly limits?: { readonly callDeadlineMs?: number; readonly maxResultBytes?: number };
};
