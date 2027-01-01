// Hand-maintained source of the public feature overview (docs page and README block).
// Names in `features` are feature names from feature-manifest.json.

export const BASE_REQUIREMENTS = ["Bun", "Postgres", "Redis"] as const;

export type ExtraId =
  | "mail"
  | "s3"
  | "pdf"
  | "payment"
  | "model"
  | "letters"
  | "imap"
  | "push"
  | "chat"
  | "search"
  | "admob";

export type Extra = {
  readonly label: string;
  /** For the README table, where the label would wrap the row. */
  readonly shortLabel?: string;
  /** Features whose presence in a row's dependency closure means the row needs this extra. */
  readonly impliedBy: readonly string[];
  /** Features through which an app connects this extra. */
  readonly connectedBy: readonly string[];
  /** How to connect an extra that no feature connects. */
  readonly connectedNote?: string;
};

export const EXTRAS: Readonly<Record<ExtraId, Extra>> = {
  mail: { label: "Mail server", impliedBy: ["mail-foundation", "delivery"], connectedBy: ["mail-transport-smtp", "channel-email"] },
  s3: { label: "S3 bucket", shortLabel: "S3", impliedBy: ["file-foundation", "files"], connectedBy: ["file-provider-s3"] },
  pdf: { label: "PDF service (Puppeteer)", shortLabel: "PDF service", impliedBy: ["renderer-puppeteer-client"], connectedBy: ["renderer-puppeteer-client"] },
  payment: { label: "Stripe, Paddle or Mollie account", shortLabel: "Payment provider", impliedBy: ["billing-foundation"], connectedBy: ["subscription-stripe", "subscription-paddle", "subscription-mollie"] },
  model: {
    label: "Model API key (Anthropic, OpenAI or compatible)",
    shortLabel: "Model API key",
    impliedBy: ["ai-foundation"],
    connectedBy: ["ai-provider-anthropic", "ai-provider-openai-compat"],
  },
  letters: { label: "LetterXpress account", shortLabel: "LetterXpress", impliedBy: ["letter-foundation"], connectedBy: ["letter-provider-letterxpress"] },
  imap: { label: "IMAP mailbox", impliedBy: ["inbound-mail-foundation"], connectedBy: ["inbound-provider-imap"] },
  push: { label: "Push keys", impliedBy: ["channel-push"], connectedBy: ["channel-push"] },
  chat: {
    label: "Chat webhook or bot token",
    shortLabel: "Chat webhook",
    impliedBy: [
      "channel-discord",
      "channel-slack",
      "channel-teams",
      "channel-telegram",
      "channel-whatsapp",
    ],
    connectedBy: ["channel-discord", "channel-slack", "channel-teams", "channel-telegram", "channel-whatsapp"],
  },
  search: { label: "Meilisearch",
    impliedBy: [],
    connectedBy: [],
    connectedNote:
      '`search: { provider: "meili-env" }` in `runProdApp`, plus the `meilisearch` dependency',
   },
  admob: { label: "AdMob account", shortLabel: "AdMob", impliedBy: [], connectedBy: [] },
};

export type BuiltInRow = {
  readonly title: string;
  readonly sentence: string;
  /** Path on the docs site. */
  readonly link: string;
};

export type ListedRow = {
  readonly title: string;
  /** Path on the docs site. */
  readonly link: string;
  /** A few plain words for the overview table. */
  readonly short: string;
  /** Step-by-step guide on the docs site; not needed where `link` already is one. */
  readonly guide?: string;
  /** Runnable example on the docs site; not needed where `link` already is one. */
  readonly example?: string;
  readonly features: readonly string[];
  readonly extras: readonly ExtraId[];
  /** Replaces the Extras cell text where listing the labels would read as "all of them". */
  readonly extrasNote?: string;
  /** Added to the Import cell where the features' own import lines do not switch it on. */
  readonly packagesNote?: string;
};

export type FeatureRow = ListedRow & {
  /** Extras a dependency implies but the row does not need, with the reason. */
  readonly waivedExtras?: Readonly<Partial<Record<ExtraId, string>>>;
  /** For a feature that ships UI pieces but registers no screen. */
  readonly ui?: "parts";
};

export type FeatureGroup = {
  readonly title: string;
  /** Shown before the group title in the README table. */
  readonly icon: string;
  readonly rows: readonly FeatureRow[];
};

export type EnterpriseRow = ListedRow & {
  readonly sentence: string;
  readonly ui: "code only" | "screens";
};

export type NotShownReason =
  | "variant or provider of a listed row"
  | "GDPR companion of a listed feature"
  | "labels of the sample app"
  | "language pack"
  | "internal foundation";

/** Import path where neither create-kumiko-app's constructors nor `@cosmicdrift/kumiko-bundled-features/<name>` has it. */
export const IMPORT_PATHS: Readonly<Record<string, string>> = {
  "ai-extract": "@cosmicdrift/kumiko-ai-tasks/extract",
  "ai-pipeline": "@cosmicdrift/kumiko-ai-pipeline",
  "ai-triage": "@cosmicdrift/kumiko-ai-tasks/triage",
  "document-designer": "@cosmicdrift/kumiko-document-designer",
  "metrics-system": "@cosmicdrift/kumiko-bundled-features/metrics",
  oauth: "@cosmicdrift/kumiko-oauth-server",
  "ad-reward": "@cosmicdrift/kumiko-gaming-ads",
  "game-grants": "@cosmicdrift/kumiko-gaming/grants",
  "game-news": "@cosmicdrift/kumiko-gaming/news",
  "game-sanctions": "@cosmicdrift/kumiko-gaming/sanctions",
  "game-social": "@cosmicdrift/kumiko-gaming/social",
  "document-ingest-provider-einvoice": "@cosmicdriftgamestudio/kumiko-document-ingest-provider-einvoice",
  "document-ingest-provider-liteparse":
    "@cosmicdriftgamestudio/kumiko-document-ingest-provider-liteparse",
};

/** Export names that neither a create-kumiko-app constructor nor `create<Name>Feature` gives. */
export const EXPORT_NAMES: Readonly<Record<string, string>> = {
  "ad-reward": "createAdReward",
  "letter-provider-letterxpress": "createLetterProviderLetterXpressFeature",
  oauth: "createOauthServerFeature",
  "metrics-system": "createSystemMetricsFeature",
  "ai-extract": "aiExtractFeature",
  "ai-triage": "aiTriageFeature",
  "game-grants": "createGameGrants",
  "game-news": "createGameNews",
  "game-sanctions": "createGameSanctions",
  "game-social": "createGameSocial",
};

export const BUILT_IN: readonly BuiltInRow[] = [
  {
    title: "Data and API from one declaration",
    sentence:
      "One `defineFeature()` with an entity gives you the Postgres table, a typed API and validation.",
    link: "/en/concepts/features/",
  },
  {
    title: "Screens from your schema",
    sentence:
      "Lists, forms, record pages and dashboards are declared, not written. The same schema draws [native iOS and Android screens](/en/guides/mobile-version/).",
    link: "/en/guides/screen-layout/",
  },
  {
    title: "Tenant isolation",
    sentence:
      "A tenant is one customer's separate space. Every entity belongs to a tenant by default, and a query cannot reach another tenant's rows.",
    link: "/en/concepts/multi-tenancy/",
  },
  {
    title: "Roles down to the field",
    sentence: "Access rules per role, per row and per field, checked on the server.",
    link: "/en/guides/field-level-permissions/",
  },
  {
    title: "History of every change",
    sentence:
      "Every write is stored as an event. You can show who changed what and read the state of any past moment.",
    link: "/en/concepts/events/",
  },
  {
    title: "Live updates",
    sentence:
      "Changes reach every open browser at once. Two people editing the same record cannot overwrite each other silently.",
    link: "/en/samples/recipes-realtime-sse/",
  },
  {
    title: "Personal data encrypted per person",
    sentence: "Fields you mark as personal are encrypted with one key per person. The keys stay in Postgres, no extra service. To forget a person, switch on Data export and erasure.",
    link: "/en/concepts/crypto-shredding/",
  },
  {
    title: "Checks at startup",
    sentence:
      "A declaration that does not fit together stops the app at boot, with a message that names the fix.",
    link: "/en/concepts/lifecycle/#boot-validation",
  },
];

const SAMPLE_METRICS_WAIVER =
  "`metrics` requires `delivery` only because of the metrics the sample app declares.";
const BILLING_WITHOUT_PROVIDER_WAIVER =
  "`billing-foundation` needs no payment account until a payment provider feature is mounted.";

export const GROUPS: readonly FeatureGroup[] = [
  {
    title: "Sign-in and accounts",
    icon: "🔑",
    rows: [
      {
        title: "Sign-in",
        short: "password, passkeys, mail code, two-step",
        link: "/en/guides/auth-login-methods/",
        example: "/en/samples/recipes-auth-login-methods/",
        features: ["auth-email-password", "auth-passkey", "auth-mfa"],
        extrasNote: "Mail server for mail code and reset",
        extras: ["mail"],
      },
      {
        title: "Sign in with Apple and Google",
        extrasNote: "Apple and Google developer accounts",
        short: "native app sign-in and guest accounts",
        link: "/en/samples/recipes-sign-in-apple-google/",
        features: ["auth-external-identity"],
        extras: [],
        waivedExtras: {
          mail: "`auth-email-password` is required for the accounts and session handling; signing in with Apple or Google sends no mail",
        },
      },
      {
        title: "Users and profile page",
        short: "one identity across tenants, own account page",
        link: "/en/feature-reference/user-profile/",
        example: "/en/samples/recipes-user-profile/",
        features: ["user", "user-profile", "account-security"],
        extrasNote: "Mail server, if it should send mail",
        extras: ["mail"],
        waivedExtras: {
          s3: "the profile page stores no files; `files` is only pulled in through the export hooks, and the Data export and erasure row names the storage",
        },
      },
      {
        title: "Sessions",
        short: "signed-in devices, sign one out",
        link: "/en/feature-reference/sessions/",
        example: "/en/samples/recipes-session-revocation/",
        features: ["sessions"],
        extras: [],
      },
      {
        title: "Access tokens",
        short: "revocable tokens for scripts and integrations",
        link: "/en/feature-reference/personal-access-tokens/",
        guide: "/en/guides/personal-access-tokens/",
        features: ["personal-access-tokens"],
        extras: [],
      },
      {
        title: "OAuth server",
        short: "outside agents sign in with the user's consent",
        link: "/en/ai/reference/oauth/",
        guide: "/en/guides/mcp-server/",
        example: "/en/samples/recipes-mcp-sign-in/",
        features: ["oauth"],
        extras: [],
      },
    ],
  },
  {
    title: "Tenants and settings",
    icon: "🏢",
    rows: [
      {
        title: "Tenants",
        short: "tenants, members and invitations",
        link: "/en/feature-reference/tenant/",
        guide: "/en/guides/rbac-tenant-isolation/",
        example: "/en/samples/recipes-tenant-isolation/",
        features: ["tenant"],
        extras: [],
      },
      {
        title: "Settings and secrets",
        short: "settings per tenant and user, encrypted API keys",
        link: "/en/feature-reference/config/",
        example: "/en/samples/recipes-tenant-settings/",
        features: ["config", "secrets", "tenant-settings"],
        extras: [],
      },
      {
        title: "Tenant from the subdomain",
        short: "the subdomain opens the matching tenant",
        link: "/en/feature-reference/host-routing/",
        example: "/en/samples/recipes-host-routing/",
        features: ["host-routing"],
        extras: [],
      },
      {
        title: "Try before signup",
        short: "work without an account, keep data on signup",
        link: "/en/feature-reference/tenant-handover/",
        features: ["tenant-handover"],
        extras: [],
      },
    ],
  },
  {
    title: "Notifications, mail and letters",
    icon: "✉️",
    rows: [
      {
        title: "Notifications",
        short: "one call to email, push, in-app and chat",
        link: "/en/bundled-features/notifications/",
        guide: "/en/guides/delivery-chat-channels/",
        example: "/en/samples/recipes-delivery-notifications/",
        features: ["delivery", "channel-in-app"],
        extras: ["mail", "push", "chat"],
        extrasNote: "Per channel: mail server, push keys, or a chat webhook",
      },
      {
        title: "Inbound mail",
        short: "reads a mailbox, turns mails into records",
        link: "/en/bundled-features/inbound-mail/",
        guide: "/en/guides/inbound-mail/",
        example: "/en/samples/recipes-inbound-mail-triage/",
        features: ["inbound-mail-foundation"],
        extras: ["imap"],
      },
      {
        title: "Postal letters",
        short: "sends a PDF as a printed letter, with status",
        link: "/en/bundled-features/letters/",
        guide: "/en/guides/letters/",
        example: "/en/samples/recipes-letter-foundation/",
        features: ["letter-foundation"],
        extras: ["letters", "s3"],
      },
      {
        title: "Lifecycle mails",
        short: "mail series for new tenants on day 1, 3 and 14",
        link: "/en/feature-reference/lifecycle-mails/",
        example: "/en/samples/recipes-lifecycle-mails/",
        features: ["lifecycle-mails"],
        extras: ["mail"],
      },
      {
        title: "Operator broadcasts",
        short: "message all customers, second admin approves",
        link: "/en/feature-reference/broadcasts/",
        example: "/en/samples/recipes-broadcasts/",
        features: ["broadcasts"],
        extras: ["mail"],
      },
      {
        title: "Mail and PDF templates",
        short: "edit mail and PDF texts in the app, per tenant",
        link: "/en/guides/design-mail-and-pdf-templates/",
        features: ["template-resolver", "document-designer"],
        extras: ["pdf"],
      },
    ],
  },
  {
    title: "Files and documents",
    icon: "📄",
    rows: [
      {
        title: "File storage",
        short: "uploads with signed URLs and thumbnails",
        link: "/en/bundled-features/files-renderer/",
        guide: "/en/guides/large-files-and-streams/",
        example: "/en/samples/recipes-files-post-processing/",
        features: ["files", "file-derivatives"],
        extras: ["s3"],
      },
      {
        title: "Documents",
        short: "filed on records with category and expiry date",
        link: "/en/feature-reference/documents/",
        example: "/en/samples/recipes-documents/",
        features: ["documents"],
        extras: ["s3"],
      },
      {
        title: "Document drafts",
        short: "fill a PDF template, edit it before it goes out",
        link: "/en/feature-reference/document-draft/",
        features: ["document-draft"],
        extras: ["pdf", "s3"],
      },
      {
        title: "Signatures",
        short: "ask several people to sign one PDF",
        link: "/en/feature-reference/signature/",
        example: "/en/samples/recipes-signature/",
        features: ["signature"],
        extras: ["pdf", "s3"],
      },
      {
        title: "Document ingest",
        short: "text from PDFs and scans via a plug-in reader",
        link: "/en/feature-reference/document-ingest-foundation/",
        features: ["document-ingest-foundation"],
        extras: [],
        extrasNote: "A reader you plug in (OCR: Enterprise)",
      },
      {
        title: "Connectors",
        short: "files from a customer's server reach the app",
        link: "/en/guides/connectors-satellite/",
        example: "/en/samples/recipes-connector-satellite/",
        features: ["connectors"],
        extras: ["s3"],
        extrasNote: "Satellite program at the customer, S3 bucket",
      },
    ],
  },
  {
    title: "Data building blocks",
    icon: "🧩",
    rows: [
      {
        title: "Custom fields",
        short: "customers add their own fields to records",
        link: "/en/bundled-features/custom-fields/",
        example: "/en/samples/recipes-custom-fields-basic/",
        features: ["custom-fields"],
        ui: "parts",
        extras: [],
      },
      {
        title: "Tags, folders and notes",
        short: "tag, file into folders and note any record",
        link: "/en/bundled-features/tags/",
        example: "/en/samples/recipes-tags-basic/",
        features: ["tags", "folders", "notes-history"],
        extras: [],
      },
      {
        title: "Form drafts",
        short: "half-filled forms are kept for later",
        link: "/en/feature-reference/form-draft/",
        guide: "/en/guides/wizard-and-embedded-forms/",
        example: "/en/samples/recipes-wizard-form/",
        features: ["form-draft"],
        extras: [],
      },
      {
        title: "Second-person approval",
        short: "sensitive changes wait for a second person",
        link: "/en/feature-reference/field-approval/",
        example: "/en/samples/recipes-field-approval/",
        features: ["field-approval"],
        extras: [],
      },
      {
        title: "Ledger",
        short: "double-entry bookkeeping, chart of accounts",
        link: "/en/feature-reference/ledger/",
        example: "/en/samples/recipes-ledger-invoicing/",
        features: ["ledger"],
        extras: [],
      },
      {
        title: "Waitlist",
        short: "public sign-up form with spam protection",
        link: "/en/feature-reference/waitlist/",
        guide: "/en/guides/waitlist/",
        features: ["waitlist"],
        extras: ["mail"],
      },
      {
        title: "Presence",
        short: "who else has the same record open",
        link: "/en/feature-reference/presence/",
        features: ["presence"],
        extras: [],
      },
      {
        title: "Search",
        short: "full-text search across your records",
        link: "/en/samples/recipes-search/",
        features: [],
        extras: ["search"],
        packagesNote: '`searchable: true` on a field, then `search: { provider: "meili-env" }` in `runProdApp`',
      },
    ],
  },
  {
    title: "Operations",
    icon: "⚙️",
    rows: [
      {
        title: "Admin area",
        short: "workspaces for customer admins and operator",
        link: "/en/feature-reference/admin-shell/",
        guide: "/en/guides/operator-screens/",
        features: ["admin-shell"],
        extras: [],
        waivedExtras: {
          mail: SAMPLE_METRICS_WAIVER,
          payment:
            "`cap-overview` is an opt-in of `admin-shell` that the sample app switches on.",
        },
      },
      {
        title: "Background jobs",
        short: "runs your background jobs, with a run log",
        link: "/en/feature-reference/jobs/",
        example: "/en/samples/recipes-lane-routing/",
        features: ["jobs"],
        extras: [],
      },
      {
        title: "Metrics",
        short: "your numbers on dashboards, per tenant or all",
        link: "/en/guides/metrics-dashboards/",
        features: ["metrics", "metrics-system"],
        extras: [],
        waivedExtras: { mail: SAMPLE_METRICS_WAIVER },
      },
      {
        title: "Feature toggles",
        short: "switch a feature on or off without a deploy",
        link: "/en/feature-reference/feature-toggles/",
        example: "/en/samples/recipes-feature-toggles/",
        features: ["feature-toggles"],
        extras: [],
      },
      {
        title: "Usage limits",
        short: "counts tenant usage against the plan's limit",
        link: "/en/feature-reference/cap-counter/",
        guide: "/en/guides/assign-tier-manually/",
        example: "/en/samples/recipes-list-create-cap/",
        features: ["cap-counter", "cap-overview"],
        extras: [],
        waivedExtras: { payment: BILLING_WITHOUT_PROVIDER_WAIVER },
      },
      {
        title: "Setup check",
        short: "what a new tenant still has to configure",
        link: "/en/feature-reference/readiness/",
        guide: "/en/guides/system-check/",
        features: ["readiness"],
        extras: [],
      },
    ],
  },
  {
    title: "Billing",
    icon: "💳",
    rows: [
      {
        title: "Subscriptions and plans",
        short: "checkout, plans that unlock features and limits",
        link: "/en/guides/billing-plans-and-checkout/",
        features: ["billing-foundation", "tier-engine"],
        extras: ["payment"],
      },
    ],
  },
  {
    title: "Compliance and GDPR",
    icon: "🛡️",
    rows: [
      {
        title: "Audit log screen",
        short: "filterable screen over the change history",
        link: "/en/feature-reference/audit/",
        guide: "/en/guides/operator-screens/",
        features: ["audit"],
        extras: [],
      },
      {
        title: "Data export and erasure",
        short: "users request a data export or deletion",
        link: "/en/feature-reference/user-data-rights/",
        example: "/en/samples/recipes-user-data-rights/",
        features: ["user-data-rights", "crypto-shredding"],
        // The export ZIP is written through file-foundation, a soft dependency `requires` does not show.
        extras: ["s3"],
      },
      {
        title: "Retention rules",
        short: "how long records are kept, with law presets",
        link: "/en/feature-reference/data-retention/",
        example: "/en/samples/recipes-compliance-profiles-demo/",
        features: ["data-retention", "compliance-profiles"],
        extras: [],
      },
      {
        title: "Tenant deletion",
        short: "delete tenants after a grace period",
        link: "/en/feature-reference/tenant-lifecycle/",
        example: "/en/samples/recipes-tenant-inactivity/",
        features: ["tenant-lifecycle", "tenant-inactivity"],
        extras: ["mail"],
      },
    ],
  },
  {
    title: "Public pages and support",
    icon: "🌐",
    rows: [
      {
        title: "Public pages",
        short: "tenant-edited pages, imprint, privacy, sitemap",
        link: "/en/bundled-features/content-seo/",
        guide: "/en/guides/public-pages/",
        example: "/en/samples/recipes-managed-pages/",
        features: ["managed-pages", "legal-pages", "seo"],
        extras: [],
      },
      {
        title: "Branding",
        short: "logo, colours and title per tenant",
        link: "/en/feature-reference/branding/",
        features: ["branding"],
        extras: [],
      },
      {
        title: "Helpdesk",
        short: "contact widget and an inbox for your team",
        link: "/en/bundled-features/helpdesk/",
        guide: "/en/guides/help-center/",
        example: "/en/samples/recipes-helpdesk/",
        features: ["helpdesk"],
        extras: ["mail", "s3"],
      },
    ],
  },
  {
    title: "AI",
    icon: "🤖",
    rows: [
      {
        title: "Assistant",
        short: "answers from your data, proposes changes",
        link: "/en/ai/assistant/",
        guide: "/en/ai/quickstart/",
        example: "/en/ai/samples/ai-agent-basic/",
        features: ["ai-agent"],
        packagesNote:
          "attached files also take `createAiAgentAttachmentsFeature` from `@cosmicdrift/kumiko-ai-agent` and File storage with its S3 bucket; with Data export and erasure also add `aiAgentUserDataFeature` from `@cosmicdrift/kumiko-ai-agent` and `promptStoreUserDataFeature` from `@cosmicdrift/kumiko-prompt-store`",
        extras: ["model"],
      },
      {
        title: "AI connections",
        short: "each tenant connects its own model and key",
        link: "/en/ai/reference/ai-foundation/",
        guide: "/en/guides/ai-wiring/",
        features: ["ai-foundation"],
        extras: ["model"],
      },
      {
        title: "AI pipelines",
        short: "multi-step generation with versioned prompts",
        link: "/en/ai/reference/ai-pipeline/",
        guide: "/en/guides/ai-pipeline-provenance/",
        features: ["ai-pipeline", "prompt-store"],
        extras: ["model"],
      },
      {
        title: "Extract and triage",
        short: "data out of documents, sorts incoming messages",
        link: "/en/ai/reference/ai-extract/",
        example: "/en/ai/samples/ai-triage/",
        features: ["ai-extract", "ai-triage"],
        extras: ["model"],
      },
      {
        title: "MCP server",
        short: "outside agents use your app's actions as tools",
        link: "/en/guides/mcp-server/",
        example: "/en/samples/recipes-mcp-sign-in/",
        features: ["mcp-server"],
        extras: [],
      },
    ],
  },
  {
    title: "Games",
    icon: "🎮",
    rows: [
      {
        title: "One-time grants",
        short: "gifts and purchases credited exactly once",
        link: "/en/samples/recipes-game-purchases/",
        features: ["game-grants"],
        packagesNote:
          "add the result's `.feature` to `features`; with Data export and erasure also add `gameGrantsUserDataFeature`",
        extras: [],
      },
      {
        title: "News with gifts",
        short: "player announcements, with a gift to collect",
        link: "/en/samples/recipes-game-community/",
        features: ["game-news"],
        packagesNote:
          "add the result's `.feature` to `features` next to the one of your grants; with Data export and erasure also add `gameNewsUserDataFeature`",
        extras: [],
      },
      {
        title: "Sanctions",
        short: "warnings, mutes and bans for players",
        link: "/en/samples/recipes-game-community/",
        features: ["game-sanctions"],
        packagesNote:
          "add the result's `.feature` to `features` and mount the features it guards through its `restrictWrites`; with Data export and erasure also add `gameSanctionsUserDataFeature`",
        extras: [],
      },
      {
        title: "Friends and reports",
        short: "friends, blocking and reporting players",
        link: "/en/samples/recipes-game-community/",
        features: ["game-social"],
        packagesNote:
          "add the result's `.feature` to `features`; with Data export and erasure also add `gameSocialUserDataFeature`",
        extras: [],
      },
      {
        title: "Player names",
        short: "name rules, word filter, look-alikes",
        link: "/en/samples/recipes-game-community/",
        features: [],
        packagesNote: "`createNameRules` from `@cosmicdrift/kumiko-gaming/player-names` in your own schema and handler",
        extras: [],
      },
      {
        title: "Daily streaks",
        short: "runs of days, with saves for missed ones",
        link: "/en/samples/recipes-game-community/",
        features: [],
        packagesNote: "`advanceStreak` from `@cosmicdrift/kumiko-gaming/streaks` in your own handler",
        extras: [],
      },
      {
        title: "Rewarded ads",
        short: "video ads, confirmed by the ad network",
        link: "/en/samples/recipes-ad-reward/",
        features: ["ad-reward"],
        packagesNote:
          "add the result's `.feature` to `features`; with Data export and erasure also add `adRewardUserDataFeature`",
        extras: ["admob"],
      },
      {
        title: "Store purchases",
        short: "in-app purchases and refunds via both stores",
        link: "/en/samples/recipes-game-purchases/",
        features: [],
        packagesNote:
          "`createStorePurchaseServer` from `@cosmicdrift/kumiko-gaming-payment`; add its `.feature`, the `.feature` of `createGameGrants` from `@cosmicdrift/kumiko-gaming/grants` and the user and tenant features to `features`, and register your redeem handler with its `registerRedeem`",
        extras: [],
        extrasNote: "Apple and Google developer accounts",
      },
    ],
  },
];

export const ENTERPRISE: readonly EnterpriseRow[] = [
  {
    title: "OCR and layout parsing",
    short: "reads scanned and complex PDFs",
    sentence: "Reads scanned and complex PDFs for document ingest.",
    link: "/en/enterprise/document-ingest-provider-liteparse/",
    ui: "code only",
    features: ["document-ingest-provider-liteparse"],
    extras: [],
  },
  {
    title: "E-invoices",
    short: "reads XRechnung into an invoice record",
    sentence: "Reads XRechnung into a structured invoice record.",
    link: "/en/enterprise/document-ingest-provider-einvoice/",
    ui: "code only",
    features: ["document-ingest-provider-einvoice"],
    extras: [],
  },
];

export const NOT_SHOWN: Readonly<Record<string, NotShownReason>> = {
  "admin-nav": "labels of the sample app",
  "agent-tools": "internal foundation",
  "ai-agent-attachments": "variant or provider of a listed row",
  "ai-agent-attachments-tenant-data": "GDPR companion of a listed feature",
  "ai-agent-attachments-user-data": "GDPR companion of a listed feature",
  "ai-agent-edit": "variant or provider of a listed row",
  "ai-agent-template-import": "variant or provider of a listed row",
  "ai-agent-tenant-data": "GDPR companion of a listed feature",
  "ai-agent-user-data": "GDPR companion of a listed feature",
  "ai-foundation-tenant-data": "GDPR companion of a listed feature",
  "ai-pipeline-tenant-data": "GDPR companion of a listed feature",
  "ai-provider-anthropic": "variant or provider of a listed row",
  "ai-provider-openai-compat": "variant or provider of a listed row",
  "ai-provider-openai-compat-tenant-data": "GDPR companion of a listed feature",
  "auth-foundation": "internal foundation",
  "auth-join-link": "variant or provider of a listed row",
  "auth-self-registration": "variant or provider of a listed row",
  "cap-overview-labels": "labels of the sample app",
  "channel-discord": "variant or provider of a listed row",
  "channel-email": "variant or provider of a listed row",
  "channel-push": "variant or provider of a listed row",
  "channel-slack": "variant or provider of a listed row",
  "channel-teams": "variant or provider of a listed row",
  "channel-telegram": "variant or provider of a listed row",
  "channel-whatsapp": "variant or provider of a listed row",
  "collection-labels": "labels of the sample app",
  "compliance-profiles-ops": "variant or provider of a listed row",
  "derivatives-sharp": "variant or provider of a listed row",
  "file-foundation": "internal foundation",
  "file-provider-inmemory": "variant or provider of a listed row",
  "file-provider-s3": "variant or provider of a listed row",
  "file-provider-s3-env": "variant or provider of a listed row",
  "files-tenant-data": "GDPR companion of a listed feature",
  "ad-reward-user-data": "GDPR companion of a listed feature",
  "game-grants-user-data": "GDPR companion of a listed feature",
  "game-news-user-data": "GDPR companion of a listed feature",
  "game-sanctions-user-data": "GDPR companion of a listed feature",
  "game-social-user-data": "GDPR companion of a listed feature",
  "handbook-knowledge": "variant or provider of a listed row",
  "inbound-provider-imap": "variant or provider of a listed row",
  "inbound-provider-inmemory": "variant or provider of a listed row",
  "letter-provider-inmemory": "variant or provider of a listed row",
  "letter-provider-letterxpress": "variant or provider of a listed row",
  "locale-de": "language pack",
  "mail-foundation": "internal foundation",
  "mail-transport-inmemory": "variant or provider of a listed row",
  "mail-transport-smtp": "variant or provider of a listed row",
  "oauth-user-data": "GDPR companion of a listed feature",
  "pat-scope-labels": "labels of the sample app",
  "prompt-store-tenant-data": "GDPR companion of a listed feature",
  "prompt-store-user-data": "GDPR companion of a listed feature",
  "rate-limiting": "internal foundation",
  "renderer-foundation": "internal foundation",
  "renderer-mail-html": "variant or provider of a listed row",
  "renderer-pdf": "variant or provider of a listed row",
  "renderer-puppeteer-client": "variant or provider of a listed row",
  "subscription-mollie": "variant or provider of a listed row",
  "subscription-paddle": "variant or provider of a listed row",
  "subscription-stripe": "variant or provider of a listed row",
  "template-record-preview": "variant or provider of a listed row",
  "user-data-rights-defaults": "GDPR companion of a listed feature",
};
