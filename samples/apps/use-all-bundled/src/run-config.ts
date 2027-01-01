// Canonical smoke-sample: mounts every bundled-feature so framework-CI
// catches feature-coverage gaps. Real apps mount only what they use; the
// 12 bugs of Sprint 9.8 surfaced because 27 of 30 bundled-features had
// zero integration-coverage from any real app. This sample is the gate.
//
// config + user + tenant + auth-email-password get auto-prepended via
// composeFeatures(includeBundled:true) — exactly the pattern runProdApp's
// `auth: {…}` option auto-mounts. Listing them here would instantiate them
// twice, and the schema generator would then produce duplicate-table-exports.
// With AUTH_COMPOSE_OPTIONS.signup set, composeFeatures also prepends
// auth-self-registration (runtime toggle for self-signup) — #1521.
//
// M0.1 also mounts the hold-back features with minimal-stub options
// (subscription-stripe, channel-email, …). Those stubs are only for
// boot-validation — no real transport/provider call happens.

import {
  aiAgentAttachmentsTenantDataFeature,
  aiAgentAttachmentsUserDataFeature,
  aiAgentTenantDataFeature,
  aiAgentUserDataFeature,
  createAiAgentAttachmentsFeature,
  createAiAgentFeature,
} from "@cosmicdrift/kumiko-ai-agent";
import { createAiAgentEditFeature } from "@cosmicdrift/kumiko-ai-agent/edit";
import { createTemplateImportFeature } from "@cosmicdrift/kumiko-ai-agent/template-import";
import { createTemplateRecordPreviewFeature } from "@cosmicdrift/kumiko-ai-agent/template-preview";
import {
  aiFoundationTenantDataFeature,
  createAiFoundationFeature,
} from "@cosmicdrift/kumiko-ai-foundation";
import {
  aiPipelineTenantDataFeature,
  createAiPipelineFeature,
} from "@cosmicdrift/kumiko-ai-pipeline";
import { aiProviderAnthropicFeature } from "@cosmicdrift/kumiko-ai-provider-anthropic";
import {
  aiProviderOpenAICompatFeature,
  aiProviderOpenAICompatTenantDataFeature,
} from "@cosmicdrift/kumiko-ai-provider-openai-compat";
import { aiExtractFeature } from "@cosmicdrift/kumiko-ai-tasks/extract";
import { aiTriageFeature } from "@cosmicdrift/kumiko-ai-tasks/triage";
import { createAccountSecurityFeature } from "@cosmicdrift/kumiko-bundled-features/account-security";
import { createAdminShellFeature } from "@cosmicdrift/kumiko-bundled-features/admin-shell";
import { createAgentToolsFeature } from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import { createAuthExternalIdentityFeature } from "@cosmicdrift/kumiko-bundled-features/auth-external-identity";
import { createAuthFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import { createAuthJoinLinkFeature } from "@cosmicdrift/kumiko-bundled-features/auth-join-link";
import {
  createAuthMfaFeature,
  mfaVerifierFromFeature,
} from "@cosmicdrift/kumiko-bundled-features/auth-mfa";
import { createAuthPasskeyFeature } from "@cosmicdrift/kumiko-bundled-features/auth-passkey";
import { createBillingFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/billing-foundation";
import { createBrandingFeature } from "@cosmicdrift/kumiko-bundled-features/branding";
import { createBroadcastsFeature } from "@cosmicdrift/kumiko-bundled-features/broadcasts";
import { createCapCounterFeature } from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import { createCapOverviewFeature } from "@cosmicdrift/kumiko-bundled-features/cap-overview";
import { createChannelDiscordFeature } from "@cosmicdrift/kumiko-bundled-features/channel-discord";
import {
  createChannelEmailFeature,
  createInMemoryTransport,
} from "@cosmicdrift/kumiko-bundled-features/channel-email";
import { createChannelInAppFeature } from "@cosmicdrift/kumiko-bundled-features/channel-in-app";
import {
  createChannelPushFeature,
  type PushTransport,
} from "@cosmicdrift/kumiko-bundled-features/channel-push";
import { createChannelSlackFeature } from "@cosmicdrift/kumiko-bundled-features/channel-slack";
import { createChannelTeamsFeature } from "@cosmicdrift/kumiko-bundled-features/channel-teams";
import { createChannelTelegramFeature } from "@cosmicdrift/kumiko-bundled-features/channel-telegram";
import { createChannelWhatsappFeature } from "@cosmicdrift/kumiko-bundled-features/channel-whatsapp";
import { createComplianceProfilesFeature } from "@cosmicdrift/kumiko-bundled-features/compliance-profiles";
import { createComplianceProfilesOpsFeature } from "@cosmicdrift/kumiko-bundled-features/compliance-profiles-ops";
import { createConnectorsFeature } from "@cosmicdrift/kumiko-bundled-features/connectors";
import { createCustomFieldsFeature } from "@cosmicdrift/kumiko-bundled-features/custom-fields";
import { createDataRetentionFeature } from "@cosmicdrift/kumiko-bundled-features/data-retention";
import { createDeliveryFeature } from "@cosmicdrift/kumiko-bundled-features/delivery";
import { createDerivativesSharpFeature } from "@cosmicdrift/kumiko-bundled-features/derivatives-sharp";
import { createDocumentDraftFeature } from "@cosmicdrift/kumiko-bundled-features/document-draft";
import { createDocumentIngestFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/document-ingest-foundation";
import { createDocumentsFeature } from "@cosmicdrift/kumiko-bundled-features/documents";
import {
  createFeatureTogglesFeature,
  FEATURE_TOGGLES_FEATURE,
} from "@cosmicdrift/kumiko-bundled-features/feature-toggles";
import { createFieldApprovalFeature } from "@cosmicdrift/kumiko-bundled-features/field-approval";
import { createFileDerivativesFeature } from "@cosmicdrift/kumiko-bundled-features/file-derivatives";
import { createFilesTenantDataFeature } from "@cosmicdrift/kumiko-bundled-features/files-tenant-data";
import { createFoldersFeature } from "@cosmicdrift/kumiko-bundled-features/folders";
import { createFormDraftFeature } from "@cosmicdrift/kumiko-bundled-features/form-draft";
import { createHandbookKnowledgeFeature } from "@cosmicdrift/kumiko-bundled-features/handbook-knowledge";
import {
  createHelpdeskFeature,
  helpdeskOpenRequestsPanels,
} from "@cosmicdrift/kumiko-bundled-features/helpdesk";
import { createHostRoutingFeature } from "@cosmicdrift/kumiko-bundled-features/host-routing";
import { createInboundMailFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/inbound-mail-foundation";
import { createInboundProviderImapFeature } from "@cosmicdrift/kumiko-bundled-features/inbound-provider-imap";
import { createInboundProviderInMemoryFeature } from "@cosmicdrift/kumiko-bundled-features/inbound-provider-inmemory";
import { createJobsFeature } from "@cosmicdrift/kumiko-bundled-features/jobs";
import { createLedgerFeature } from "@cosmicdrift/kumiko-bundled-features/ledger";
import { createLegalPagesFeature } from "@cosmicdrift/kumiko-bundled-features/legal-pages";
import { createLetterFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/letter-foundation";
import { createLetterProviderInMemoryFeature } from "@cosmicdrift/kumiko-bundled-features/letter-provider-inmemory";
import { createLetterProviderLetterXpressFeature } from "@cosmicdrift/kumiko-bundled-features/letter-provider-letterxpress";
import { createLifecycleMailsFeature } from "@cosmicdrift/kumiko-bundled-features/lifecycle-mails";
import { createManagedPagesFeature } from "@cosmicdrift/kumiko-bundled-features/managed-pages";
import { createMcpServerFeature } from "@cosmicdrift/kumiko-bundled-features/mcp-server";
import {
  createMetricsFeature,
  createSystemMetricsFeature,
  DEFAULT_METRICS,
} from "@cosmicdrift/kumiko-bundled-features/metrics";
import { createNotesHistoryFeature } from "@cosmicdrift/kumiko-bundled-features/notes-history";
import { createPersonalAccessTokensFeature } from "@cosmicdrift/kumiko-bundled-features/personal-access-tokens";
import { createPresenceFeature } from "@cosmicdrift/kumiko-bundled-features/presence";
import { createReadinessFeature } from "@cosmicdrift/kumiko-bundled-features/readiness";
import { createRendererFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/renderer-foundation";
import { createRendererMailHtmlFeature } from "@cosmicdrift/kumiko-bundled-features/renderer-mail-html";
import { createRendererPdfFeature } from "@cosmicdrift/kumiko-bundled-features/renderer-pdf";
import { createRendererPuppeteerClientFeature } from "@cosmicdrift/kumiko-bundled-features/renderer-puppeteer-client";
import { createSecretsFeature } from "@cosmicdrift/kumiko-bundled-features/secrets";
import { createSeoFeature } from "@cosmicdrift/kumiko-bundled-features/seo";
import { createSignatureFeature } from "@cosmicdrift/kumiko-bundled-features/signature";
import { createSubscriptionMollieFeature } from "@cosmicdrift/kumiko-bundled-features/subscription-mollie";
import { createSubscriptionPaddleFeature } from "@cosmicdrift/kumiko-bundled-features/subscription-paddle";
import { createSubscriptionStripeFeature } from "@cosmicdrift/kumiko-bundled-features/subscription-stripe";
import { createTagsFeature } from "@cosmicdrift/kumiko-bundled-features/tags";
import { createTemplateResolverFeature } from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import { createTenantHandoverFeature } from "@cosmicdrift/kumiko-bundled-features/tenant-handover";
import { createTenantInactivityFeature } from "@cosmicdrift/kumiko-bundled-features/tenant-inactivity";
import { createTenantLifecycleFeature } from "@cosmicdrift/kumiko-bundled-features/tenant-lifecycle";
import { createTenantSettingsFeature } from "@cosmicdrift/kumiko-bundled-features/tenant-settings";
import { createTierEngineFeature } from "@cosmicdrift/kumiko-bundled-features/tier-engine";
import { createUserDataRightsFeature } from "@cosmicdrift/kumiko-bundled-features/user-data-rights";
import { createUserDataRightsDefaultsFeature } from "@cosmicdrift/kumiko-bundled-features/user-data-rights-defaults";
import { createUserProfileFeature } from "@cosmicdrift/kumiko-bundled-features/user-profile";
import { createWaitlistFeature } from "@cosmicdrift/kumiko-bundled-features/waitlist";
import {
  composeFileStack,
  composeMailStack,
  composeSecurityStack,
} from "@cosmicdrift/kumiko-dev-server/compose-stacks";
import { createDocumentDesignerFeature } from "@cosmicdrift/kumiko-document-designer";
import type { TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { createGameGrants, gameGrantsUserDataFeature } from "@cosmicdrift/kumiko-gaming/grants";
import { createGameNews, gameNewsUserDataFeature } from "@cosmicdrift/kumiko-gaming/news";
import {
  createGameSanctions,
  gameSanctionsUserDataFeature,
} from "@cosmicdrift/kumiko-gaming/sanctions";
import { createGameSocial, gameSocialUserDataFeature } from "@cosmicdrift/kumiko-gaming/social";
import {
  adRewardUserDataFeature,
  createAdReward,
  defineAdPlacements,
} from "@cosmicdrift/kumiko-gaming-ads";
import { localeDe } from "@cosmicdrift/kumiko-locale-de";
import {
  createOauthServerFeature,
  createPatMcpTokenPort,
  oauthUserDataFeature,
} from "@cosmicdrift/kumiko-oauth-server";
import {
  createPromptStoreFeature,
  promptStoreTenantDataFeature,
  promptStoreUserDataFeature,
} from "@cosmicdrift/kumiko-prompt-store";
import * as z from "zod";
import { ADMIN_NAV_QN, ADMIN_NAV_WORKSPACES, adminNavFeature } from "./app/admin-nav-feature";
import { DEV_TENANT_ID } from "./app/auth-constants";
import { CAP_OVERVIEW_CAPS } from "./app/cap-overview-caps";
import { capOverviewLabelsFeature } from "./app/cap-overview-labels-feature";
import { collectionLabelsFeature } from "./app/collection-labels-feature";
import { patScopeLabelsFeature } from "./app/pat-scope-labels-feature";

// Smoke-only stubs. Boot-mode skipt jede operative Methode — diese werden
// nie aufgerufen, nur typecheck'd.
// Keeps the mails in memory, so a browser test can open the link in one (e2e/server.ts mailOutbox).
export const emailOutbox = createInMemoryTransport();
const stubPushTransport: PushTransport = {
  send: async () => {
    /* smoke-only */
  },
};

// Fixed dev-only signing key for the reset/verify/unlock magic-links (and,
// below, tenant-handover's row-bound grant). The factory rejects anything
// under 32 chars, and this sample never runs outside `bun dev` / CI boot —
// no token minted here is ever trusted by a deployment.
const SMOKE_HMAC_SECRET = "use-all-bundled-smoke-hmac-key-0123456789";

// Public address the sample's mails link back to (the collected mail's "Open" links).
export const SAMPLE_APP_ORIGIN = "https://use-all-bundled.example.com";
export const BUNDLED_JOIN_HOSTS = ["helpdesk-request"] as const;
export const TAGS_NOTES_ROLES = ["TenantAdmin", "TenantMember", "SystemAdmin"] as const;

const AUTH_MFA = createAuthMfaFeature({
  setupTokenSecret: "smoke-mfa-setup-secret-at-least-32-bytes-long!!",
  challengeTokenSecret: "smoke-mfa-challenge-secret-at-least-32-bytes-long!!",
  issuer: "Kumiko Sample",
  factors: ["totp", "email"],
});
const MFA_VERIFIER = mfaVerifierFromFeature(AUTH_MFA);

const AUTH_PASSKEY = createAuthPasskeyFeature({
  rpId: "localhost",
  rpName: "Kumiko Sample",
  // The port the dev and e2e server listens on, see dev-app-options.ts.
  origins: [`http://localhost:${process.env["PORT"] ?? "4186"}`],
  ...(MFA_VERIFIER !== undefined && { mfaVerifier: MFA_VERIFIER }),
});

const GAME_SANCTIONS = createGameSanctions({ dailyLimits: { rejectedMoves: 4 } });
const GAME_GRANTS = createGameGrants({ content: z.object({ coins: z.number().int() }) });
const GAME_NEWS = createGameNews({
  grants: GAME_GRANTS,
  languages: ["de"],
  gift: { schema: z.object({ coins: z.number().int() }), grantOf: (gift) => gift },
  extra: z.object({}),
});

// Tags stand in for what players write: booting fails unless the bans reach at least one feature.
// The dev server remounts tags with its own parents and has to restrict that copy too.
export function createTagsRefusedToMuted(parents: readonly string[]) {
  const tags = createTagsFeature({ roles: TAGS_NOTES_ROLES, parents });
  return GAME_SANCTIONS.restrictWrites(tags, {
    refusedWhenMuted: Object.keys(tags.writeHandlers),
    refusedWhenBanned: [],
    free: [],
  });
}

export const APP_FEATURES = [
  localeDe(),
  createAuthJoinLinkFeature({ hmacSecret: SMOKE_HMAC_SECRET }),
  // foundations not in the auto-mounted bundled-set
  createSecretsFeature(),
  ...composeSecurityStack(),
  // auth-mfa: composeFeatures auto-threads mfaStatusCheckerFromFeature into
  // the auto-mounted auth-email-password login handler when this feature is
  // present in appFeatures (see dev-server/src/compose-features.ts) — no
  // manual login.write.ts wiring needed here.
  AUTH_MFA,
  AUTH_PASSKEY,
  // Self-service MFA + own sessions on one screen, in the sidebar.
  createAccountSecurityFeature({ nav: {}, authMfa: AUTH_MFA, authPasskey: AUTH_PASSKEY }),
  // Owns the `tokenVerifier` extension-point personal-access-tokens
  // registers against below — required whenever a bearer-auth provider is
  // mounted (kumiko-framework#1369).
  createAuthFoundationFeature(),
  // Satellite pairing and file intake; its HTTP routes mount separately (createConnectorRoutes).
  createConnectorsFeature(),
  // Per-domain scopes (like cashcolt's credit/bauspar/miete): the token picks
  // WHICH API × the permission LEVEL (read vs read+write). Each domain declares
  // its read + write QN globs.
  createPersonalAccessTokensFeature({
    kinds: ["api", "mcp"],
    scopes: {
      pages: {
        label: "Pages",
        read: ["managed-pages:query:*"],
        write: ["managed-pages:write:*"],
      },
      tags: { label: "Tags", read: ["tags:query:*"], write: ["tags:write:*"] },
      notesHistory: {
        label: "Notes",
        read: ["notes-history:query:*"],
        write: ["notes-history:write:*"],
      },
      ledger: { label: "Ledger", read: ["ledger:query:*"], write: ["ledger:write:*"] },
    },
  }),
  patScopeLabelsFeature,
  adminNavFeature,
  createReadinessFeature({ nav: { parent: ADMIN_NAV_QN, workspaces: ADMIN_NAV_WORKSPACES } }),

  // delivery + channels
  createDeliveryFeature({
    // The collected mail needs an absolute https address per line; the app maps a notification's
    // target screen to its own page.
    notificationLinkFor: (target) => `${SAMPLE_APP_ORIGIN}/${target.screenId}`,
  }),
  createChannelInAppFeature(),
  createBroadcastsFeature(),
  createChannelEmailFeature({
    transport: emailOutbox,
    resolveEmail: async () => "smoke@use-all-bundled.local",
  }),
  createChannelPushFeature({
    transport: stubPushTransport,
    resolveToken: async () => "smoke-push-token",
  }),
  // Chat channels are route-only and read their webhook URL / bot token from the
  // tenant's secrets at send time, so the smoke app needs no credentials here.
  createChannelSlackFeature(),
  createChannelDiscordFeature(),
  createChannelTeamsFeature(),
  createChannelTelegramFeature(),
  createChannelWhatsappFeature(),

  ...composeMailStack({ transports: ["inmemory", "smtp"] }),

  // inbound mail (foundation before providers)
  createInboundMailFoundationFeature(),
  createInboundProviderInMemoryFeature(),
  createInboundProviderImapFeature(),

  ...composeFileStack({ providers: ["inmemory", "s3", "s3-env"] }),

  createLetterFoundationFeature(),
  createLetterProviderInMemoryFeature(),
  createLetterProviderLetterXpressFeature(),

  // resolveApexTenant is what registers the `public-variant` query and the
  // anonymous /media route — the option-less export leaves both out and hides
  // them from `kumiko agent lint` (#2643). No entityType in this sample
  // registers a derivativePublicPredicate, so the route answers 404 for
  // every request; it exists here for handler coverage, not for serving.
  // Do NOT copy this resolver: ignoring the host is what makes it harmless in
  // a single-tenant smoke sample and a cross-tenant leak in a real app, where
  // the host is the ONLY thing that may decide which tenant's bytes go out.
  createFileDerivativesFeature({ resolveApexTenant: () => DEV_TENANT_ID as TenantId }),
  createDerivativesSharpFeature(),

  // billing + providers
  createBillingFoundationFeature(),
  createSubscriptionStripeFeature({
    apiKey: "sk_test_smoke",
    webhookSecret: "whsec_smoke",
    priceToTier: { price_smoke: "free" },
  }),
  createSubscriptionPaddleFeature({
    apiKey: "paddle_smoke",
    webhookSecret: "pdl_ntfset_smoke",
    clientToken: "test_smoke_client_token",
    priceToTier: { pri_smoke: "free" },
  }),
  createSubscriptionMollieFeature({
    apiKey: "test_smoke_key",
    webhookUrl: "https://smoke.example/webhook",
    priceToTier: { price_smoke: "free" },
    priceToConfig: {
      price_smoke: {
        amountValue: "0.00",
        amountCurrency: "EUR",
        interval: "1 month",
        description: "Smoke",
      },
    },
  }),

  // tiering + caps
  createTierEngineFeature(),
  createCapCounterFeature(),
  // cap-overview: read-only tier/usage visibility. Caps are example
  // entities this sample already mounts (notes-history, tags,
  // tenant-membership) — see cap-overview-caps.ts. Requires tenant
  // (auto-mounted) + tier-engine + billing-foundation, all mounted above.
  // `tiers` mirrors the keys cap-overview-caps.ts's per-tier limit maps use
  // — without it the tenant-cap-list tier facet doesn't render at all (see
  // screens.ts). `listCaps` is explicit here rather than relying on
  // feature.ts's default (first 3 caps) — the default is a slice, not
  // "all", so it would silently drop caps again the moment a fourth one
  // gets added to CAP_OVERVIEW_CAPS.
  createCapOverviewFeature({
    caps: CAP_OVERVIEW_CAPS,
    tiers: ["free", "pro"],
    listCaps: CAP_OVERVIEW_CAPS.map((cap) => cap.id),
  }),
  capOverviewLabelsFeature,

  // metrics: dashboard queries for the default metrics; tenant scope reads
  // the caller's tenant, metrics-system aggregates platform-wide.
  createMetricsFeature({ metrics: DEFAULT_METRICS }),
  createSystemMetricsFeature({ metrics: DEFAULT_METRICS }),

  // feature-toggles (smoke-only runtime stub)
  // No `getRuntime`: smoke-app never dispatches set; production wires the
  // accessor after buildServer returns.
  createFeatureTogglesFeature(),

  // jobs
  createJobsFeature(),

  // compliance / DSGVO
  createComplianceProfilesFeature(),
  createComplianceProfilesOpsFeature(),
  createTenantLifecycleFeature(),
  // Opt-in: free accounts without activity get warning mails, then a regular deletion request.
  createTenantInactivityFeature({
    rule: { after: { months: 12 }, warnings: [{ days: 30 }, { days: 7 }] },
    keepAccountUrl: "https://app.example.test/keep-account",
  }),
  // Opt-in: mail series by tenant age. The smoke mount declares no steps; an app lists its own
  // notification types (marketing ones with requiresOptIn).
  createLifecycleMailsFeature({ steps: [], startDate: "2030-01-01" }),
  // tenant-handover: try-before-signup ownership handover (kumiko-
  // framework#3035). No entities/mount-options of its own — it reads
  // OTHER entities' `transferable`/`parentRef` declarations off the
  // registry at claim time. This sample mounts no transferable entity, so
  // the `claim` handler always rejects with entity_not_transferable — the
  // same boot-only, never-actually-used-for-real-data posture as the
  // managed-pages/seo smoke resolvers above. grantSecret reuses the same
  // dev-only HMAC key the auth magic-links below use.
  createTenantHandoverFeature({ grantSecret: SMOKE_HMAC_SECRET }),
  // Path mode keeps the dev host (localhost) free of a host-based resolver:
  // anonymous calls still default to SYSTEM_TENANT, a client-named tenant
  // must be enabled and active.
  createHostRoutingFeature({
    tenantBy: "path",
    tenantPathPrefix: "/t",
    baseDomain: "localhost",
    apex: { file: "index.html" },
    tenant: { file: "index.html" },
  }),
  createDataRetentionFeature(),
  createUserDataRightsFeature({ mailDefaults: { appName: "Use All Bundled" } }),
  createUserDataRightsDefaultsFeature(),
  createUserProfileFeature(),

  // CMS / content
  createLegalPagesFeature(),
  createWaitlistFeature(),
  createHelpdeskFeature({
    appName: "publicstatus",
    appVersion: "2026.10.30",
    fields: { phone: "optional" },
    // Lowest values the options allow, so the e2e submit does not wait on the challenge.
    spamProtection: { minSubmitSeconds: 0, proofOfWorkBits: 8 },
  }),
  createTemplateResolverFeature({
    // One collection per ownership mode so the smoke app exercises both paths:
    // a shared set an admin curates, and a per-user set every agent keeps.
    collections: [
      {
        id: "reply-snippets",
        kind: "snippet",
        access: { roles: ["TenantAdmin", "TenantMember", "SystemAdmin"] },
        // Without an explicit workspace the node lands in none of the three
        // shells and the collection is unreachable in the UI.
        nav: {
          label: "templateResolver:nav.snippets",
          entryLabel: "templateResolver:nav.snippet",
          workspaces: ["admin-shell:workspace:platform"],
        },
        // document + variableSchema so the smoke app renders the WYSIWYG with
        // insertable chips, not just the plain textarea — the preview
        // substitutes these example values for `{{customerName}}` & co.
        contentFormat: "document",
        variableSchema: {
          customerName: "Max Mustermann",
          orderId: "A-1042",
          agentName: "Alex Bruns",
        },
      },
      {
        id: "signatures",
        kind: "snippet",
        ownership: "user",
        access: { roles: ["TenantAdmin", "TenantMember", "SystemAdmin"] },
        nav: {
          label: "templateResolver:nav.signatures",
          entryLabel: "templateResolver:nav.signature",
          workspaces: ["admin-shell:workspace:platform"],
        },
        contentFormat: "document",
      },
    ],
  }),
  // collection-labels: the app-side nav labels for the two collections above.
  collectionLabelsFeature,
  createRendererFoundationFeature(),
  // Mails sent before sign-in run under the system tenant, which has no name of its own.
  createRendererMailHtmlFeature({ platformBrand: { title: "Kumiko Sample" } }),
  createRendererPdfFeature(),
  // PDF printing for document templates; the print service is reached through
  // PUPPETEER_SERVICE_URL + PUPPETEER_AUTH_TOKEN and only asked when a PDF is generated.
  createRendererPuppeteerClientFeature(),
  // signature: needs files and the print client, which is asked only when a request completes.
  // folder stands in for a host; deliverLink is smoke-only: boot never sends a link.
  createSignatureFeature({
    retention: { keepFor: "10y", unfinishedKeepFor: "90d" },
    linkSecret: SMOKE_HMAC_SECRET,
    signaturePageUrl: "https://use-all-bundled.example/sign",
    hostEntities: ["folder"],
    deliverLink: async () => {
      /* smoke-only */
    },
  }),
  // document-draft: prints through the print client when a draft is finalized.
  // folder stands in for a host.
  createDocumentDraftFeature({
    subjectTypes: ["folder"],
  }),
  createHandbookKnowledgeFeature({
    pages: {
      defaultLocale: "en",
      locales: {
        en: [
          {
            id: "sign-a-document",
            kind: "process",
            title: "Sign a document",
            questions: ["How do I get a document signed?"],
            screens: [],
            bodyMd: "Create a signature request, add the signers and send each a link.",
          },
        ],
      },
    },
    access: { roles: ["TenantAdmin", "TenantMember", "SystemAdmin"] },
  }),

  // branding: requires config (auto-bundled). allowCustomCss:true boot-validates the CSS
  // code path + emits the custom-css key into the manifest. The branding-css companion
  // toggle is handler-less and recipe-covered, not standalone-mounted here.
  createBrandingFeature({ allowCustomCss: true }),

  // managed-pages: requires config + branding. Every host resolves to the
  // dev tenant so the document-editor e2e can read a saved page back from the
  // public route.
  createManagedPagesFeature({
    // Mapping every host to the dev tenant is for this sample and its e2e only; production maps
    // its known hosts and returns null for any other.
    resolveApexTenant: () => DEV_TENANT_ID as TenantId,
  }),

  // Template overview, layout editor and PDF template editor; needs template-resolver and managed-pages and branding above.
  createDocumentDesignerFeature(),

  // seo: requires config (auto-bundled). Smoke resolver never serves (boot-
  // only) — includeLegalPages:true gives the boot-check a real source
  // without needing real page data; managedPages reuses the same never-
  // resolving smoke resolver as createManagedPagesFeature above.
  createSeoFeature({
    sitemapEntries: () => [],
    includeLegalPages: true,
    managedPages: { resolveApexTenant: () => null },
  }),

  // tenant-settings: requires config (auto-bundled).
  createTenantSettingsFeature(),

  // operational
  // admin-shell: requires tenant (auto-mounted) + audit + jobs + tier-engine,
  // all mounted above. includeCapOverview:true exercises the my-caps /
  // tenant-caps nav entries end-to-end — cap-overview is mounted below.
  createAdminShellFeature({
    includeCapOverview: true,
    extraPlatformPanels: helpdeskOpenRequestsPanels(),
  }),

  // app-author-grade
  createCustomFieldsFeature(),
  // The default tag roles are TenantAdmin/TenantMember; this app's operator is a
  // global SystemAdmin (see server.ts admin), so add SystemAdmin or every tag
  // query/screen is access_denied — exactly what the constants doc warns about.
  createTagsRefusedToMuted(BUNDLED_JOIN_HOSTS),
  // notes-history: default roles are TenantAdmin/TenantMember; same
  // SystemAdmin-operator reasoning as tags above.
  createNotesHistoryFeature({ roles: TAGS_NOTES_ROLES, parents: BUNDLED_JOIN_HOSTS }),
  // field-approval: same SystemAdmin-operator reasoning as tags above.
  createFieldApprovalFeature({ roles: TAGS_NOTES_ROLES, parents: BUNDLED_JOIN_HOSTS }),
  // presence: no host entity in this sample opts in, so it only mounts the handlers.
  createPresenceFeature(),
  createFormDraftFeature(),
  createFoldersFeature({ parents: BUNDLED_JOIN_HOSTS }),
  // documents: filed files visible through the records they link to; folder stands in for a host.
  createDocumentsFeature({
    categories: ["contract", "other"],
    linkTargets: ["folder"],
    adminRoles: ["TenantAdmin", "SystemAdmin"],
  }),
  // files-tenant-data: tenant-destroy row purge + storage-prefix binary wipe for fileRef.
  // Depends (optionally) on files + (hard) on tenant-lifecycle — both
  // mounted above.
  createFilesTenantDataFeature(),
  // ledger: double-entry bookkeeping primitive (account + immutable transaction).
  createLedgerFeature(),
  // document-ingest-foundation: Phase-1 skeleton — documentExtract entity +
  // ocrLanguage/maxPagesPerFile config, no handlers yet (kumiko-framework#1497).
  createDocumentIngestFoundationFeature(),
  createAgentToolsFeature(),
  createMcpServerFeature(),
  // AI packages. The pipeline has no steps here: step specs are app code.
  createAiFoundationFeature(),
  aiFoundationTenantDataFeature,
  aiProviderAnthropicFeature,
  aiProviderOpenAICompatFeature,
  aiProviderOpenAICompatTenantDataFeature,
  createPromptStoreFeature(),
  promptStoreUserDataFeature,
  promptStoreTenantDataFeature,
  createAiPipelineFeature([]),
  aiPipelineTenantDataFeature,
  aiExtractFeature,
  aiTriageFeature,
  createAiAgentFeature({ editEnabled: true }),
  aiAgentTenantDataFeature,
  aiAgentUserDataFeature,
  createAiAgentEditFeature(),
  createAiAgentAttachmentsFeature(),
  aiAgentAttachmentsTenantDataFeature,
  aiAgentAttachmentsUserDataFeature,
  createTemplateRecordPreviewFeature(),
  createTemplateImportFeature(),
  // OAuth sign-in for MCP clients; the issued tokens are personal access tokens of kind mcp.
  createOauthServerFeature({
    issuer: SAMPLE_APP_ORIGIN,
    scopes: ["pages:read", "pages:write"],
    mcpTokens: createPatMcpTokenPort(),
  }),
  oauthUserDataFeature,
  // Rewarded ads: smoke placement and Google's public test ad unit, nothing is ever called back.
  createAdReward({
    placements: defineAdPlacements({
      "double-reward": {
        limit: { max: 3, per: "day" },
        cooldownSeconds: 60,
        adUnitIds: {
          ios: "ca-app-pub-3940256099942544/1712485313",
          android: "ca-app-pub-3940256099942544/5224354917",
        },
      },
    }),
    rewards: { "double-reward": async () => undefined },
  }).feature,
  adRewardUserDataFeature,
  // One-time grants: a minimal content schema, the game defines what a grant holds.
  GAME_GRANTS.feature,
  gameGrantsUserDataFeature,
  GAME_NEWS.feature,
  gameNewsUserDataFeature,
  GAME_SANCTIONS.feature,
  gameSanctionsUserDataFeature,
  createGameSocial({ isPlayer: async () => true, reportReasons: ["name", "insult"] }).feature,
  gameSocialUserDataFeature,
  // Apple/Google sign-in and guest accounts; no audiences, so both providers are off in the sample.
  createAuthExternalIdentityFeature({
    newAccountTenantId: DEV_TENANT_ID,
    newAccountRoles: ["TenantMember"],
    guests: true,
  }),
] as const;

// runProdApp / runDevApp mount feature-toggles themselves with `featureToggles: true`
// and reject a second copy in `features`; APP_FEATURES keeps it for schema and coverage tooling.
export const BOOT_FEATURES = APP_FEATURES.filter(
  (feature) => feature.name !== FEATURE_TOGGLES_FEATURE,
);

// locale-de is mounted, so every translation key must exist in German and English.
export const VALIDATE_BOOT_OPTIONS = { requiredLocales: ["de", "en"] } as const;

// Smoke signup — enables createAuthSelfRegistrationToggleFeature via
// composeFeatures when passed as authOptions (#1521 Option A). Same shape
// as run{Dev,Prod}App's auth.signup; appUrl is a stub (no real mail in boot).
export const AUTH_COMPOSE_OPTIONS = {
  signup: {
    appUrl: "http://localhost:4186/signup/complete",
    tokenTtlMinutes: 60,
  },
  // Registers the invite-create write handler (dev-server RunDevAppAuthOptions
  // .invite) so the seed can dispatch real invitations — appUrl is a stub, same
  // as signup's above (no real mail in boot).
  invite: {
    appUrl: "http://localhost:4186/invite/accept",
    tokenTtlMinutes: 60,
  },
  // reset/verify/unlock register their handlers only when their option object
  // is present, so leaving them out hid six handlers from `kumiko agent lint`
  // (#2643). appUrl is a stub like signup's; no real mail leaves boot.
  passwordReset: {
    hmacSecret: SMOKE_HMAC_SECRET,
    appUrl: "http://localhost:4186/reset-password",
    tokenTtlMinutes: 60,
  },
  emailVerification: {
    hmacSecret: SMOKE_HMAC_SECRET,
    appUrl: "http://localhost:4186/verify-email",
    tokenTtlMinutes: 60,
    // "off", not the "strict" default: strict makes login fail with
    // email_not_verified for every account whose flag is false — which is the
    // seeded admin, so boot, e2e and the screenshot run would all lose login.
    mode: "off",
  },
  accountUnlock: {
    hmacSecret: SMOKE_HMAC_SECRET,
    appUrl: "http://localhost:4186/unlock-account",
    tokenTtlMinutes: 60,
  },
} as const;
