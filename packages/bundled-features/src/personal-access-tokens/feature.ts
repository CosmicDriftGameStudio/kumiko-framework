import {
  type AuthProviderPlugin,
  type CredentialRevoker,
  EXT_CREDENTIAL_REVOKER,
  EXT_TOKEN_VERIFIER,
} from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import { PAT_TOKEN_PREFIX } from "@cosmicdrift/kumiko-framework/api";
import { deriveEntityTableMeta } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemConfig,
  defineFeature,
  type FeatureDefinition,
  type ProjectionListScreenDefinition,
} from "@cosmicdrift/kumiko-framework/engine";
import { adminListPatQuery } from "./handlers/admin-list.query.ts";
import { adminRevokePatWrite } from "./handlers/admin-revoke.write.ts";
import { adminRevokeAllPatWrite } from "./handlers/admin-revoke-all.write.ts";
import { availabilityQuery } from "./handlers/availability.query.ts";
import { buildAvailableScopesQuery } from "./handlers/available-scopes.query.ts";
import { createPatCreateHandler } from "./handlers/create.write.ts";
import { createPatCreateFormQuery } from "./handlers/create-form.query.ts";
import { listPatQuery } from "./handlers/list.query.ts";
import { revokePatWrite } from "./handlers/revoke.write.ts";
import { revokePatForUserWrite } from "./handlers/revoke-for-user.write.ts";
import { createPatSystemCanIssueQuery } from "./handlers/system-can-issue.query.ts";
import { systemDeleteEndedPatWrite } from "./handlers/system-delete-ended.write.ts";
import { systemFindByRawTokenPatQuery } from "./handlers/system-find-by-raw-token.query.ts";
import { createPatSystemIssueHandler } from "./handlers/system-issue.write.ts";
import { systemRekeyPatWrite } from "./handlers/system-rekey.write.ts";
import { systemRevokePatWrite } from "./handlers/system-revoke.write.ts";
import { systemUnrevokedIdsPatQuery } from "./handlers/system-unrevoked-ids.query.ts";
import { PAT_FEATURE_I18N, patScopeOptionTranslations } from "./i18n.ts";
import { validateMcpKindMatchesServer } from "./kinds-check.ts";
import { PAT_REVOKED_EVENT_SHORT, patRevokedSchema } from "./pat-revoked-event.ts";
import {
  PAT_ISSUED_EVENT_SHORT,
  PAT_REKEYED_EVENT_SHORT,
  patIssuedSchema,
  patRekeyedSchema,
} from "./pat-system-events.ts";
import { createPatResolver } from "./resolver.ts";
import { revokeAllPatTokensForUser } from "./revoke-for-user.ts";
import { apiTokenEntity } from "./schema/api-token.ts";
import { validateScopeEventContracts } from "./scope-events-check.ts";
import { createPatMintScreen, patAdminListScreen, patListScreen } from "./screens.ts";
import {
  DEFAULT_MCP_TOKEN_MAX_DAYS,
  DEFAULT_MCP_TOKENS_PER_USER,
  MCP_TOKEN_MAX_DAYS_CEILING,
  MCP_TOKEN_PREFIX,
  MCP_TOKENS_PER_USER_CEILING,
  PAT_DEFAULT_KINDS,
  PAT_DEFAULT_RATE_LIMIT,
  PAT_FEATURE,
  type PatKind,
  type PatRateLimit,
} from "./web/constants.ts";
import type { PatScopeConfig } from "./web/scopes.ts";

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

// Personal Access Tokens — long-lived, revocable bearer credentials for the
// HTTP API. Like `sessions`, the hot-path resolver is NOT a handler: it runs on
// every PAT-authenticated request and does a direct-DB point-read (see
// createPatResolver / the tokenVerifier extension-point registration below). The dispatcher-side handlers here
// only mint/list/revoke tokens and expose the scope catalog.
export function createPersonalAccessTokensFeature(
  options: PersonalAccessTokensOptions,
): FeatureDefinition {
  const { scopes } = options;
  const kinds = options.kinds ?? PAT_DEFAULT_KINDS;
  if (kinds.length === 0 || new Set(kinds).size !== kinds.length) {
    throw new Error("personal-access-tokens: kinds must list each allowed kind once, at least one");
  }
  return defineFeature(PAT_FEATURE, (r) => {
    r.describe(
      "Long-lived, revocable Personal Access Tokens for headless HTTP-API access. Stores SHA-256 token hashes in the `store_api_tokens` direct-write table; the plaintext is returned once at creation. `create`/`revoke`/`mine` manage a user's own tokens and `available-scopes` lists the app-declared scope catalog. Bearer tokens carrying the PAT prefix are resolved before jwt.verify (roles resolved live, granted scopes enforced fail-closed at the API boundary) — registered as an auth-foundation tokenVerifier provider, resolved generically by the middleware. Tokens have a kind: `api` (prefix `kpat_`) or `mcp` (prefix `kmcp_`, own hash input, lifetime capped by `mcpTokenMaxDays`). Server-side code of another feature (an OAuth authorization server) pre-checks, mints, re-keys, revokes, looks up and deletes ended `mcp` tokens in-process through the `PatSystemApi` handlers (`dispatchOnly`, system role). Tenant admins list the tokens of their tenant and revoke one or all of them (`admin-list`, `admin-revoke`, `admin-revoke-all`); a destruction request revokes them and tenant destroy deletes them. Pass { toggleable: { default: false } } to tier-gate the whole feature.",
    );
    r.uiHints({ displayLabel: "Personal Access Tokens", category: "identity", recommended: false });
    // Opt-in tier-gating (mirrors ledger/tags): when set, the feature declares
    // itself r.toggleable so the dispatcher gate + tier-engine can switch PAT
    // on/off per tenant. { default: false } = fail-closed until a tier grants it.
    if (options.toggleable !== undefined) r.toggleable(options.toggleable);
    // Resolver reads memberships + users on every PAT request to build live
    // roles — make both boot-time deps so a mis-wiring fails validateBoot.
    // auth-foundation owns EXT_TOKEN_VERIFIER, which the useExtension below
    // registers against.
    r.requires({ features: ["user", "tenant", "auth-foundation", "config"] });
    r.config({
      keys: {
        mcpTokenMaxDays: createSystemConfig("number", {
          default: DEFAULT_MCP_TOKEN_MAX_DAYS,
          bounds: { min: 1, max: MCP_TOKEN_MAX_DAYS_CEILING },
        }),
        mcpTokensPerUser: createSystemConfig("number", {
          default: DEFAULT_MCP_TOKENS_PER_USER,
          bounds: { min: 1, max: MCP_TOKENS_PER_USER_CEILING },
        }),
      },
    });
    // Self-registers as a bearer-auth provider instead of the app wiring a
    // dedicated patResolver callback — the middleware finds it generically
    // via resolveTokenVerifier(), shape-matched by the PAT token prefix.
    const tokenVerifierPlugin = (prefix: string): AuthProviderPlugin => ({
      shape: { kind: "prefix", prefix },
      build: (deps) =>
        createPatResolver({
          db: deps.db,
          scopes,
          effectiveFeatures: deps.effectiveFeatures,
          kinds,
          ...(deps.onTokenRefused && { onTokenRefused: deps.onTokenRefused }),
        }),
    });
    r.applyExtension({
      name: EXT_TOKEN_VERIFIER,
      entity: "pat",
      ...tokenVerifierPlugin(PAT_TOKEN_PREFIX),
    });
    r.applyExtension({
      name: EXT_TOKEN_VERIFIER,
      entity: "pat-mcp",
      ...tokenVerifierPlugin(MCP_TOKEN_PREFIX),
    });
    r.applyExtension({
      name: EXT_CREDENTIAL_REVOKER,
      entity: "personal-access-tokens",
      ...({
        revokeAllForUser: (runner, userId, { registry }) =>
          revokeAllPatTokensForUser(registry, runner, userId),
      } satisfies CredentialRevoker),
    });
    // Direct-write store like store_user_sessions: create/revoke write it, the
    // resolver point-reads it. r.entity would make it a rebuildable projection
    // whose replay (no token events) would wipe every live token.
    r.storeTable(deriveEntityTableMeta(apiTokenEntity, { source: "unmanaged" }), {
      reason: "read_side.api_tokens_direct_write",
      // create.write encrypts `name` via encryptForDirectWrite.
      piiEncryptedOnWrite: true,
    });

    // Custom domain-event for cross-instance access-invalidation,
    // mirroring sessions' SESSION_REVOKED_EVENT_SHORT. r.defineEvent
    // registers the schema so ctx.events.unsafeAppend (revoke) enforces it at
    // append time. revoke-for-user.ts appends via the low-level append()
    // instead (needs to anchor on SYSTEM_TENANT_ID) — same guarantee via a
    // different path. No projection: the payload IS the read, consumed
    // directly off the event-store NOTIFY.
    r.defineEvent(PAT_REVOKED_EVENT_SHORT, patRevokedSchema, { piiFields: "none" });
    r.defineEvent(PAT_ISSUED_EVENT_SHORT, patIssuedSchema, {
      version: 2,
      piiFields: "none",
      migrations: [
        {
          fromVersion: 1,
          toVersion: 2,
          // Only system-issue wrote version 1, and it mints mcp tokens only.
          transform: { default: { kind: "mcp", scopes: null, expiresAt: null } },
        },
      ],
    });
    r.defineEvent(PAT_REKEYED_EVENT_SHORT, patRekeyedSchema, { piiFields: "none" });
    r.bootCheck(({ features }) => validateScopeEventContracts(scopes, features));
    r.bootCheck(({ features }) => validateMcpKindMatchesServer(kinds, features));

    const handlers = {
      create: r.writeHandler(createPatCreateHandler({ kinds })),
      revoke: r.writeHandler(revokePatWrite),
      revokeForUser: r.writeHandler(revokePatForUserWrite),
      adminRevokeAll: r.writeHandler(adminRevokeAllPatWrite),
      adminRevoke: r.writeHandler(adminRevokePatWrite),
      systemIssue: r.writeHandler(createPatSystemIssueHandler({ kinds, scopes })),
      systemRekey: r.writeHandler(systemRekeyPatWrite),
      systemRevoke: r.writeHandler(systemRevokePatWrite),
      systemDeleteEnded: r.writeHandler(systemDeleteEndedPatWrite),
    };
    const queries = {
      mine: r.queryHandler(listPatQuery),
      createForm: r.queryHandler(createPatCreateFormQuery(kinds)),
      adminList: r.queryHandler(adminListPatQuery),
      availability: r.queryHandler(availabilityQuery),
      availableScopes: r.queryHandler(buildAvailableScopesQuery(scopes)),
      systemUnrevokedIds: r.queryHandler(systemUnrevokedIdsPatQuery),
      systemCanIssue: r.queryHandler(createPatSystemCanIssueQuery({ kinds })),
      systemFindByRawToken: r.queryHandler(systemFindByRawTokenPatQuery),
    };

    // Declarative screens — list-with-revoke + mint-with-reveal. The app
    // places `patListScreen` via r.nav in its logged-in settings area.
    const lockedFallback =
      options.lockedFallbackScreen === undefined ? {} : { fallback: options.lockedFallbackScreen };
    // Copy the two fields explicitly: a wider object passed as a variable
    // escapes the Pick check and would override agent/access otherwise.
    const { description, slots } = options.listScreen ?? {};
    r.screen({
      ...patListScreen,
      ...(description === undefined ? {} : { description }),
      ...(slots === undefined ? {} : { slots }),
      ...lockedFallback,
    });
    r.screen({ ...createPatMintScreen(scopes, kinds), ...lockedFallback });
    r.screen({
      ...patAdminListScreen,
      ...lockedFallback,
    });
    r.nav({
      id: "pat-admin",
      label: "personal-access-tokens:nav.admin",
      icon: "key",
      screen: "personal-access-tokens:screen:api-tokens-admin",
      order: 40,
      adminArea: "tenant",
    });
    r.translations({ keys: { ...PAT_FEATURE_I18N, ...patScopeOptionTranslations(scopes) } });

    // rateLimit flows into feature.exports so run-prod-app builds the
    // limiter from the same declaration — single source of truth. `scopes`
    // is also exported so the API-docs generator can read the catalog.
    return {
      handlers,
      queries,
      scopes,
      rateLimit: options.rateLimit ?? PAT_DEFAULT_RATE_LIMIT,
    } satisfies { handlers: unknown; queries: unknown } & PatFeatureExports;
  });
}
