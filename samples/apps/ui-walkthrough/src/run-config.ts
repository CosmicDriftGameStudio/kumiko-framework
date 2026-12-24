// Single source of truth for ui-walkthrough feature composition.
//
// src/app/server.ts (dev boot) and kumiko/schema.ts (schema CLI) import
// from here — migration and runtime cannot drift.

import { createAuditFeature } from "@cosmicdrift/kumiko-bundled-features/audit";
import { AuthMailNotificationTypes } from "@cosmicdrift/kumiko-bundled-features/auth-email-password";
import { createAuthFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import { createBrandingFeature } from "@cosmicdrift/kumiko-bundled-features/branding";
import { createBroadcastsFeature } from "@cosmicdrift/kumiko-bundled-features/broadcasts";
import { createChannelEmailFeature } from "@cosmicdrift/kumiko-bundled-features/channel-email";
import { createChannelInAppFeature } from "@cosmicdrift/kumiko-bundled-features/channel-in-app";
import {
  createChannelPushFeature,
  createInMemoryPushTransport,
} from "@cosmicdrift/kumiko-bundled-features/channel-push";
import { createComplianceProfilesFeature } from "@cosmicdrift/kumiko-bundled-features/compliance-profiles";
import { createDeliveryFeature } from "@cosmicdrift/kumiko-bundled-features/delivery";
import { createJobsFeature } from "@cosmicdrift/kumiko-bundled-features/jobs";
import { createNotesHistoryFeature } from "@cosmicdrift/kumiko-bundled-features/notes-history";
import { createRendererFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/renderer-foundation";
import { createRendererMailHtmlFeature } from "@cosmicdrift/kumiko-bundled-features/renderer-mail-html";
import { createRendererPuppeteerClientFeature } from "@cosmicdrift/kumiko-bundled-features/renderer-puppeteer-client";
import { createSessionsFeature } from "@cosmicdrift/kumiko-bundled-features/sessions";
import {
  createTemplateResolverFeature,
  type TenantEditableTemplate,
  templateEditAccess,
} from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import { createTenantLifecycleFeature } from "@cosmicdrift/kumiko-bundled-features/tenant-lifecycle";
import { createDocumentDesignerFeature } from "@cosmicdrift/kumiko-document-designer";
import { createFilesFeature } from "@cosmicdrift/kumiko-framework/files";
import { localeDe } from "@cosmicdrift/kumiko-locale-de";
import { localeEs } from "@cosmicdrift/kumiko-locale-es";
import { NOTICES_TENANTS } from "./app/auth-constants";
import { demoMailTransport, demoResolveEmail } from "./app/mail-demo";
import { alarmsFeature } from "./features/alarms";
import { billingFeature } from "./features/billing";
import { houseInvoicesFeature } from "./features/house-invoices";
import { NOTICE_FLATS, noticesFeature } from "./features/notices";
import { noticesResolveFeature } from "./features/notices-resolve";
import { rentalFeature } from "./features/rental";
import {
  createPortalBillingFeature,
  subscriptionPlansFeature,
} from "./features/subscription-plans";
import { taskFeature } from "./features/tasks";
import { vehiclesFeature } from "./features/vehicles";

// The walkthrough shows the tenant admin editing these templates; every other template stays with the platform.
const TENANT_EDITABLE_TEMPLATES: readonly TenantEditableTemplate[] = [
  ...[
    "billing:notify:invoice-issued",
    "billing:notify:invoice-corrected",
    "billing:notify:payment-reminder",
    "billing:notify:terms-changed",
    AuthMailNotificationTypes.passwordReset,
  ].map((slug) => ({ kind: "mail" as const, slug, access: { roles: ["TenantAdmin"] } })),
  ...["billing:invoice", "rental:utility-statement"].map((slug) => ({
    kind: "document-pdf" as const,
    slug,
    access: { roles: ["TenantAdmin"] },
    ...(slug === "billing:invoice" && { variants: true as const }),
  })),
  ...(["mail-layout", "pdf-layout"] as const).map((kind) => ({
    kind,
    slug: "default",
    access: { roles: ["TenantAdmin"] },
  })),
  { kind: "pdf-layout" as const, slug: "briefbogen", access: { roles: ["TenantAdmin"] } },
];

const NOTICES_TENANT_IDS: readonly string[] = Object.values(NOTICES_TENANTS).map((t) => t.tenantId);
const isNoticesTenant = (tenantId: string): boolean => NOTICES_TENANT_IDS.includes(tenantId);

export const APP_FEATURES = [
  localeDe(),
  // Spanish mail copy: subscribers whose mails go out in Spanish land on Spanish unsubscribe pages.
  localeEs(),
  taskFeature,
  rentalFeature,
  houseInvoicesFeature,
  vehiclesFeature,
  billingFeature,
  createPortalBillingFeature(`http://localhost:${process.env["PORT"] ?? "4173"}`),
  subscriptionPlansFeature,
  // billing-foundation stores the subscription as tenant data and keeps the compliance profile.
  createComplianceProfilesFeature(),
  createTenantLifecycleFeature(),
  createTemplateResolverFeature({ tenantEditable: TENANT_EDITABLE_TEMPLATES }),
  // The branding rail of the layout editor needs the branding feature.
  createBrandingFeature(),
  // The mail editor offers uploads only when the files feature is mounted.
  createFilesFeature(),
  createDocumentDesignerFeature({ access: templateEditAccess(TENANT_EDITABLE_TEMPLATES) }),
  // Mounted individually: composeRendererStack() would add a second template-resolver.
  createRendererFoundationFeature(),
  createRendererMailHtmlFeature({
    // Head of a mail the operator sends; without it such a mail names nobody at the top.
    platformBrand: { title: "Nordlicht Mieterportal" },
    footer: ({ locale, ctx }) =>
      isNoticesTenant(ctx.tenantId)
        ? {
            text: locale.startsWith("de")
              ? "Gesendet über Kumiko Walkthrough"
              : "Sent via Kumiko Walkthrough",
          }
        : locale.startsWith("de")
          ? {
              text: "Gesendet über das Nordlicht Mieterportal",
              imprint: { label: "Impressum", url: "https://nordlicht-immobilien.de/impressum" },
              privacy: { label: "Datenschutz", url: "https://nordlicht-immobilien.de/datenschutz" },
            }
          : locale.startsWith("es")
            ? {
                text: "Enviado a través del portal de inquilinos Nordlicht",
                imprint: { label: "Aviso legal", url: "https://nordlicht-immobilien.de/imprint" },
                privacy: { label: "Privacidad", url: "https://nordlicht-immobilien.de/privacy" },
              }
            : {
                text: "Sent via the Nordlicht tenant portal",
                imprint: { label: "Imprint", url: "https://nordlicht-immobilien.de/imprint" },
                privacy: { label: "Privacy", url: "https://nordlicht-immobilien.de/privacy" },
              },
  }),
  // The PDF preview of the template editor prints through the puppeteer-service
  // (PUPPETEER_SERVICE_URL / PUPPETEER_AUTH_TOKEN); the e2e config starts one.
  createRendererPuppeteerClientFeature(),
  // The native app's push devices belong to a session, so the login token has to carry a sid.
  createAuthFoundationFeature(),
  createSessionsFeature(),
  // Without the jobs feature no job runner starts and a signed-out session keeps its push device.
  createJobsFeature(),
  createDeliveryFeature({
    // Same address the notices already put in their mail links (notice:send, `data.url`).
    notificationLinkFor: (target) => `https://app.example.com/${target.screenId}`,
    notificationSubjectFor: (target) => NOTICE_FLATS.get(target.entityId ?? ""),
  }),
  // One list for every administration a person works in; the bell shows its unread count.
  createChannelInAppFeature({ acrossMemberships: true }),
  createBroadcastsFeature(),
  noticesFeature,
  noticesResolveFeature,
  ...(process.env["WALKTHROUGH_ALARMS"] === "1" ? [alarmsFeature] : []),
  // In-memory transport: the test mail of the mail editor is rendered and
  // "sent" for real, nothing leaves the process. Every user resolves to the
  // tenant admin's address because the sample has no per-user mail lookup; one demo mailbox is gone.
  createChannelEmailFeature({
    transport: demoMailTransport,
    resolveEmail: demoResolveEmail,
  }),
  // In-memory transport: the native app's devices register for real, nothing leaves the process.
  createChannelPushFeature({ transport: createInMemoryPushTransport() }),
  createAuditFeature(),
  createNotesHistoryFeature({ parents: ["lease"] }),
] as const;

// runDevApp auto-mounts config/user/tenant/auth-email-password when
// `auth: { … }` is set in server.ts (composeFeatures includeBundled).
export const HAS_AUTH = true;
