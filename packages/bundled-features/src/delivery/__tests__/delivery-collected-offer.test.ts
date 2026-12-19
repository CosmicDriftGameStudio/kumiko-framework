// An app can mount delivery without a mail renderer. The collected mail is a stored template, so
// there the choice must not exist, and an older stored choice must send at once instead of waiting.

import { describe, expect, test } from "bun:test";
import { createRegistry } from "@cosmicdrift/kumiko-framework/engine";
import { createConfigFeature } from "../../config/feature.ts";
import { createRendererFoundationFeature } from "../../renderer-foundation/feature.ts";
import { createRendererMailHtmlFeature } from "../../renderer-mail-html/index.ts";
import { createTemplateResolverFeature } from "../../template-resolver/feature.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { createUserFeature } from "../../user/feature.ts";
import { collectedMailHoursOf, collectionScheduleOf } from "../collected-mail-hours.ts";
import { DEFAULT_COLLECTED_MAIL_HOURS, EMAIL_CHANNEL_NAME } from "../constants.ts";
import { createDeliveryFeature } from "../feature.ts";
import { catalogDeliveryMode, supportsCollected } from "../notification-catalog.ts";

const base = () => [
  createConfigFeature(),
  createUserFeature(),
  createTenantFeature(),
  createDeliveryFeature(),
];
const withoutRenderer = createRegistry(base());
const withRenderer = createRegistry([
  ...base(),
  createTemplateResolverFeature(),
  createRendererFoundationFeature(),
  createRendererMailHtmlFeature(),
]);

const TYPE = "probe:notify:deadline";
const entry = {
  kind: "notice",
  category: "deadlines",
  channels: { inApp: "on", email: "on" },
  timeToLiveMinutes: 7 * 24 * 60,
} as const;

const modeWith = (collectedHours: readonly number[]) =>
  catalogDeliveryMode({
    entry,
    rows: [
      {
        userId: "u1",
        notificationType: TYPE,
        channel: EMAIL_CHANNEL_NAME,
        enabled: true,
        onlyUnread: false,
        collected: true,
      },
    ],
    policies: [],
    names: [TYPE],
    channelName: EMAIL_CHANNEL_NAME,
    collectedHours,
    hasInbox: true,
  });

describe("the collected choice in an app without a mail renderer", () => {
  test("is not offered, and a stored choice sends at once", () => {
    const hours = collectedMailHoursOf(withoutRenderer);
    expect(hours).toEqual([]);
    expect(supportsCollected(entry, EMAIL_CHANNEL_NAME, hours)).toBe(false);
    expect(modeWith(hours)).toBe("immediate");
  });

  test("the hours for display stay readable", () => {
    expect(collectionScheduleOf(withoutRenderer)).toEqual(DEFAULT_COLLECTED_MAIL_HOURS);
  });

  test("with a mail renderer it is offered and kept", () => {
    const hours = collectedMailHoursOf(withRenderer);
    expect(hours).toEqual(DEFAULT_COLLECTED_MAIL_HOURS);
    expect(supportsCollected(entry, EMAIL_CHANNEL_NAME, hours)).toBe(true);
    expect(modeWith(hours)).toBe("collected");
  });
});
