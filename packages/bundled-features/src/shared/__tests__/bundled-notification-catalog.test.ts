import { describe, expect, test } from "bun:test";
import {
  defineFeature,
  type FeatureDefinition,
  type NotificationKind,
  QnTypes,
  qn,
} from "@cosmicdrift/kumiko-framework/engine";
import { createAuditFeature } from "../../audit/feature.ts";
import { registerAuthNotifications } from "../../auth-email-password/register-notifications.ts";
import { registerAdminResetMail } from "../../auth-mfa/admin-reset-mail.ts";
import { registerMfaEmailNotifications } from "../../auth-mfa/register-email-notifications.ts";
import { createAuthPasskeyFeature } from "../../auth-passkey/feature.ts";
import { registerConsumerProtectionMails } from "../../billing-foundation/consumer-protection/mail-notifications.ts";
import { createHelpdeskFeature } from "../../helpdesk/feature.ts";
import { registerTokenExpiryReminder } from "../../personal-access-tokens/expiry-reminder.job.ts";
import { registerInactivityMails } from "../../tenant-inactivity/mail-notifications.ts";
import { createUserDataRightsFeature } from "../../user-data-rights/feature.ts";
import { createWaitlistFeature } from "../../waitlist/feature.ts";

const MINUTES_PER_DAY = 24 * 60;
const CODE = 10;
const LINK = 60;
const ONE_DAY = MINUTES_PER_DAY;
const THREE_DAYS = 3 * MINUTES_PER_DAY;
const ONE_WEEK = 7 * MINUTES_PER_DAY;

type Expected = {
  readonly kind: NotificationKind;
  readonly category: string;
  readonly channels: readonly string[];
  readonly timeToLiveMinutes: number;
};

const entry = (
  kind: NotificationKind,
  category: string,
  timeToLiveMinutes: number,
  channels: readonly string[] = ["email"],
): Expected => ({ kind, category, channels, timeToLiveMinutes });

const EXPECTED: Readonly<Record<string, Expected>> = {
  "auth-email-password:notify:login-link": entry("security", "sign-in", LINK),
  "auth-email-password:notify:login-code": entry("security", "sign-in", CODE),
  "auth-email-password:notify:password-reset": entry("security", "sign-in", LINK),
  "auth-email-password:notify:account-unlock": entry("security", "sign-in", LINK),
  "auth-email-password:notify:email-verification": entry("security", "sign-in", LINK),
  "auth-email-password:notify:email-change": entry("security", "sign-in", LINK),
  "auth-email-password:notify:signup-activation": entry("security", "sign-in", LINK),
  "auth-email-password:notify:email-changed": entry("security", "account-access", THREE_DAYS),
  "auth-email-password:notify:invite": entry("security", "account-access", ONE_WEEK),
  "auth-email-password:notify:initial-password": entry("security", "account-access", ONE_WEEK),
  "auth-mfa:notify:mfa-email-code": entry("security", "sign-in", CODE),
  "auth-mfa:notify:mfa-email-setup-code": entry("security", "sign-in", CODE),
  "auth-mfa:notify:mfa-email-disable-code": entry("security", "sign-in", CODE),
  "auth-mfa:notify:admin-reset": entry("security", "account-access", THREE_DAYS),
  "auth-passkey:notify:passkey-confirm-code": entry("security", "sign-in", CODE),
  "auth-passkey:notify:passkey-added": entry("security", "account-access", THREE_DAYS),
  "billing-foundation:notify:contract-confirmation": entry("security", "contract", ONE_WEEK),
  "billing-foundation:notify:contract-termination-receipt": entry("security", "contract", ONE_WEEK),
  "billing-foundation:notify:contract-termination-operator-notice": entry(
    "security",
    "contract",
    ONE_WEEK,
  ),
  "user-data-rights:notify:export-ready": entry("security", "contract", ONE_WEEK),
  "user-data-rights:notify:export-failed": entry("security", "contract", ONE_WEEK),
  "user-data-rights:notify:deletion-requested": entry("security", "contract", ONE_WEEK),
  "user-data-rights:notify:deletion-executed": entry("security", "contract", ONE_WEEK),
  "user-data-rights:notify:deletion-verification": entry("security", "contract", LINK),
  "personal-access-tokens:notify:expiry-reminder": entry("security", "account-access", ONE_WEEK),
  "tenant-inactivity:notify:warning": entry("security", "contract", ONE_WEEK),
  "helpdesk:notify:reply": entry("notice", "requests", THREE_DAYS),
  "helpdesk:notify:confirmation": entry("notice", "requests", THREE_DAYS),
  "helpdesk:notify:acknowledgement": entry("notice", "requests", THREE_DAYS),
  "helpdesk:notify:reply-in-app": entry("notice", "requests", THREE_DAYS, ["inApp"]),
  "helpdesk:notify:new-request": entry("notice", "incoming-requests", ONE_DAY, [
    "email",
    "telegram",
  ]),
  "helpdesk:notify:test": entry("alarm", "channel-test", 2, ["telegram"]),
  "waitlist:notify:confirmation": entry("notice", "waitlist", ONE_DAY),
  "waitlist:notify:admin-notice": entry("notice", "incoming-requests", ONE_DAY),
  "audit:notify:token-alert": entry("notice", "token-alerts", ONE_DAY, ["inApp"]),
};

function featuresUnderTest(): readonly FeatureDefinition[] {
  return [
    defineFeature("auth-email-password", (r) => registerAuthNotifications(r, true, false, true)),
    defineFeature("auth-mfa", (r) => {
      registerMfaEmailNotifications(r);
      registerAdminResetMail(r);
    }),
    createAuthPasskeyFeature({
      rpId: "localhost",
      rpName: "Test",
      origins: ["http://localhost"],
    }),
    defineFeature("billing-foundation", (r) => registerConsumerProtectionMails(r)),
    createUserDataRightsFeature(),
    defineFeature("tenant-inactivity", (r) => registerInactivityMails(r)),
    defineFeature("personal-access-tokens", (r) => registerTokenExpiryReminder(r, ["api"])),
    createHelpdeskFeature({ appName: "Test", telegram: true }),
    createWaitlistFeature(),
    createAuditFeature(),
  ];
}

describe("bundled notifications declare a catalog entry", () => {
  const registered = new Map(
    featuresUnderTest().flatMap((feature) =>
      Object.entries(feature.notifications).map(
        ([name, definition]) => [qn(feature.name, QnTypes.notify, name), definition] as const,
      ),
    ),
  );

  test("every registered notification has an entry and the table lists no other", () => {
    const withoutEntry = [...registered].filter(([, d]) => d.catalog === undefined).map(([n]) => n);
    expect(withoutEntry).toEqual([]);
    expect([...registered.keys()].sort()).toEqual(Object.keys(EXPECTED).sort());
  });

  test("kind, category, channels and time to live match the table", () => {
    const actual = Object.fromEntries(
      [...registered].map(([name, definition]) => {
        const catalog = definition.catalog;
        return [
          name,
          {
            kind: catalog?.kind,
            category: catalog?.category,
            channels: Object.keys(catalog?.channels ?? {}).sort(),
            timeToLiveMinutes: catalog?.timeToLiveMinutes,
          },
        ];
      }),
    );
    const expected = Object.fromEntries(
      Object.entries(EXPECTED).map(([name, expectedEntry]) => [
        name,
        { ...expectedEntry, channels: [...expectedEntry.channels].sort() },
      ]),
    );
    expect(actual).toEqual(expected);
  });
});
