// A bundled event type without a label or a technical stance would show up raw in the audit log.

import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { type FeatureDefinition, qn, toKebab } from "@cosmicdrift/kumiko-framework/engine";
import { createFilesFeature } from "@cosmicdrift/kumiko-framework/files";
import { createAuthJoinLinkFeature } from "../../auth-join-link/index.ts";
import { createBillingFoundationFeature } from "../../billing-foundation/index.ts";
import { createFieldApprovalFeature } from "../../field-approval/index.ts";
import { createFoldersFeature } from "../../folders/index.ts";
import { createHelpdeskFeature } from "../../helpdesk/index.ts";
import { createLifecycleMailsFeature } from "../../lifecycle-mails/index.ts";
import { createNotesHistoryFeature } from "../../notes-history/index.ts";
import { createPersonalAccessTokensFeature } from "../../personal-access-tokens/index.ts";
import { createTagsFeature } from "../../tags/index.ts";
import {
  AUDIT_EVENT_STANCES,
  RETIRED_EVENT_STANCES,
  TECHNICAL_EVENT,
  TECHNICAL_EVENT_TYPES,
} from "../event-classification.ts";
import { AUDIT_I18N } from "../web/i18n.ts";

const BUNDLED_ROOT = join(import.meta.dir, "../..");

// Factories that need options to build; the ones defining events are instantiated explicitly below.
// A new factory that throws without options fails the test until it is listed here on purpose.
const FACTORIES_NEEDING_OPTIONS: ReadonlySet<string> = new Set([
  "billing-foundation/createBillingFoundationFeature",
  "documents/createDocumentsFeature",
  "personal-access-tokens/createPersonalAccessTokensFeature",
  "channel-email/createChannelEmailFeature",
  "channel-push/createChannelPushFeature",
  "cap-overview/createCapOverviewFeature",
  "helpdesk/createHelpdeskFeature",
  "handbook-knowledge/createHandbookKnowledgeFeature",
  "signature/createSignatureFeature",
  "document-draft/createDocumentDraftFeature",
  "host-routing/createHostRoutingFeature",
  "auth-external-identity/createAuthExternalIdentityFeature",
  "auth-join-link/createAuthJoinLinkFeature",
  "auth-mfa/createAuthMfaFeature",
  "auth-passkey/createAuthPasskeyFeature",
  "seo/createSeoFeature",
  "managed-pages/createManagedPagesFeature",
  "metrics/createMetricsFeature",
  "metrics/createSystemMetricsFeature",
  "file-provider-s3/createFileProviderS3NamedEnvFeature",
  "subscription-mollie/createSubscriptionMollieFeature",
  "field-approval/createFieldApprovalFeature",
  "notes-history/createNotesHistoryFeature",
  "tags/createTagsFeature",
  "folders/createFoldersFeature",
  "lifecycle-mails/createLifecycleMailsFeature",
]);

async function zeroArgBundledFeatures(): Promise<{
  readonly features: readonly FeatureDefinition[];
  readonly unbuildable: readonly string[];
}> {
  const features: FeatureDefinition[] = [];
  const unbuildable: string[] = [];
  for (const dir of readdirSync(BUNDLED_ROOT, { withFileTypes: true })) {
    const indexPath = join(BUNDLED_ROOT, dir.name, "index.ts");
    if (!dir.isDirectory() || !existsSync(indexPath)) continue;
    const exports: Record<string, unknown> = await import(indexPath);
    for (const [name, value] of Object.entries(exports)) {
      if (!/^create\w*Feature$/.test(name) || typeof value !== "function") continue;
      const id = `${dir.name}/${name}`;
      if (FACTORIES_NEEDING_OPTIONS.has(id)) continue;
      try {
        features.push(value());
      } catch {
        unbuildable.push(id);
      }
    }
  }
  return { features, unbuildable };
}

const { features: zeroArgFeatures, unbuildable } = await zeroArgBundledFeatures();

const featuresWithOptions: readonly FeatureDefinition[] = [
  createBillingFoundationFeature({
    baseUrl: "https://app.example.com",
    consumerProtection: {
      termsTextBlock: "terms",
      vatNote: { de: "inkl. USt.", en: "incl. VAT" },
      operatorEmail: "billing@example.com",
      legalLinks: { terms: "/terms", withdrawal: "/withdrawal", privacy: "/privacy" },
    },
  }),
  createPersonalAccessTokensFeature({ scopes: {} }),
  createAuthJoinLinkFeature({ hmacSecret: "test-secret-at-least-32-bytes-long!!" }),
  createHelpdeskFeature({ appName: "Acme" }),
  createLifecycleMailsFeature({ steps: [], startDate: "2026-01-01" }),
  createFieldApprovalFeature({ parents: ["note"] }),
  createNotesHistoryFeature({ parents: ["note"] }),
  createTagsFeature({ parents: ["note"] }),
  createFoldersFeature({ parents: ["note"] }),
  createFilesFeature(),
];

const eventTypes: readonly string[] = [
  ...[...zeroArgFeatures, ...featuresWithOptions].flatMap((feature) =>
    Object.keys(feature.events ?? {}).map((shortName) =>
      qn(toKebab(feature.name), "event", toKebab(shortName)),
    ),
  ),
];

describe("audit event classification", () => {
  test("every bundled factory builds without options or is listed as needing them", () => {
    expect(unbuildable).toEqual([]);
  });

  test("the scan finds the bundled events", () => {
    expect(eventTypes.length).toBeGreaterThan(40);
    expect(eventTypes).toContain("billing-foundation:event:contract-termination-revoked");
    expect(eventTypes).toContain("personal-access-tokens:event:pat-revoked");
  });

  test("every event type has an English label or a technical stance", () => {
    const unclassified = eventTypes.filter((type) => {
      const stance = AUDIT_EVENT_STANCES[type];
      if (stance === undefined) return true;
      return stance !== TECHNICAL_EVENT && AUDIT_I18N[stance.labelKey] === undefined;
    });
    expect(unclassified).toEqual([]);
  });

  test("no stance points at an event type that no longer exists", () => {
    const registered = new Set(eventTypes);
    expect(Object.keys(AUDIT_EVENT_STANCES).filter((type) => !registered.has(type))).toEqual([]);
  });

  test("retired stances name only event types that are no longer registered", () => {
    const registered = new Set(eventTypes);
    const retired = Object.keys(RETIRED_EVENT_STANCES);
    expect(retired.filter((type) => registered.has(type))).toEqual([]);
    expect(retired.filter((type) => type in AUDIT_EVENT_STANCES)).toEqual([]);
  });

  test("retired technical types stay hidden behind the technical filter", () => {
    expect(TECHNICAL_EVENT_TYPES).toContain("inbound-mail-foundation:event:mail-thread-updated");
    expect(TECHNICAL_EVENT_TYPES).toContain("kumiko:system:workflow.run-started");
  });
});
