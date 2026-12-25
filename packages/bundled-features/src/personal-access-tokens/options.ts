import type {
  HandlerContext,
  ProjectionListScreenDefinition,
  SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import type { PatKind, PatRateLimit } from "./web/constants.ts";
import type { PatScopeConfig } from "./web/scopes.ts";

export type PatCreateScreenOptions = {
  /** Public origin of the app's API (`https://…`, no trailing slash). `create` returns it as
   *  `apiOrigin`, so the page after creating can show the API address. */
  readonly apiOrigin?: (args: {
    readonly db: HandlerContext["db"];
    readonly tenantId: SessionUser["tenantId"];
  }) => Promise<string>;
  /** Translation key of the guide URL linked next to the developer example. */
  readonly guideUrl?: string;
  /** Translation key naming examples of what no token can reach, e.g. "team and billing". */
  readonly blockedExamples?: string;
};

export type PersonalAccessTokensOptions = {
  // The scopes this deployment offers. Each is a named bundle of QN globs a PAT
  // may be granted (a scope can span features). Closed over by available-scopes
  // (UI list) and exported so run-prod-app can build the resolver from the same
  // single source.
  readonly scopes: PatScopeConfig;
  // Per-token request rate limit for PAT-authenticated calls. Defaults to
  // PAT_DEFAULT_RATE_LIMIT (120/60s). run-prod-app builds the limiter from this.
  readonly rateLimit?: PatRateLimit;
  /** Make the whole feature tier-gatable via the tier-engine. Use
   *  { default: false } for fail-closed gating (feature off until a tier grants
   *  it). Omit to keep PAT always-on (default). */
  readonly toggleable?: { readonly default: boolean };
  /** Screen (same-feature id or `<feature>:screen:<id>`, must not be gated itself)
   *  shown in place of the token screens when the tenant's tier excludes the
   *  feature, e.g. an upgrade notice. Default: the standard "unavailable" notice. */
  readonly lockedFallbackScreen?: string;
  /** Description (i18n key) and slots rendered on the token list screen, e.g. an
   *  explanatory text or a header component above the list. Default: neither. */
  readonly listScreen?: Pick<ProjectionListScreenDefinition, "description" | "slots">;
  /** What the create screen shows beyond the scope catalog. Default: nothing extra. */
  readonly createScreen?: PatCreateScreenOptions;
  /** Token kinds this app offers, default `["api"]`. Boot requires `"mcp"` here exactly when
   *  `mcp-server` is mounted. The first is preselected in the form; a single kind hides the choice. Create refuses other kinds and the resolver rejects stored
   *  tokens of other kinds. An `api` token reads over `/api/query` past the MCP protections
   *  (risk filter, PII stripping, token access log, row budget, 90-day limit). */
  readonly kinds?: readonly PatKind[];
};

export type PatFeatureExports = {
  readonly rateLimit: PatRateLimit;
  readonly scopes: PatScopeConfig;
};
