// What happens to a waiting request: 30-day retention, the person's export and erasure, and the
// teardown of the tenant.

import { describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import type { TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { seedRowViaEventStore } from "@cosmicdrift/kumiko-testing/helpers";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import type { Account } from "../../__tests__/account-stage.ts";
import { INVITE } from "../../auth-email-password/__tests__/auth-stage.ts";
import { createAuthEmailPasswordFeature } from "../../auth-email-password/feature.ts";
import { runRetentionCleanup } from "../../data-retention/index.ts";
import { dataRightsSuite, inDays } from "../../user-data-rights/__tests__/data-rights-stage.ts";
import { runUserExport } from "../../user-data-rights/run-user-export.ts";
import { createAuthJoinLinkFeature } from "../feature.ts";
import { joinRequestsTable } from "../join-link.ts";

const suite = dataRightsSuite({
  delivery: true,
  anonymousAccess: {},
  features: [
    createAuthEmailPasswordFeature({ invite: INVITE }),
    createAuthJoinLinkFeature({ hmacSecret: "join-link-test-secret-0123456789abcdef" }),
  ],
});
const { stack, dueMember, runForget } = suite;

const requestFrom = (tenantId: TenantId, email: string) =>
  seedRowViaEventStore(stack.db, joinRequestsTable, {
    tenantId,
    name: "Anna Beispiel",
    email,
    announces: false,
  });
const requests = () => selectMany(stack.db, joinRequestsTable);

describe("a waiting request", () => {
  test("is deleted after 30 days, not before", async () => {
    const tenantId = testTenantId(11);
    await requestFrom(tenantId, "waiting@example.com");
    const sweepAfter = (days: number) =>
      runRetentionCleanup({
        db: stack.db,
        registry: stack.registry,
        tenantId,
        preloadedTenantPreset: null,
        now: inDays(days),
      });

    await sweepAfter(29);
    expect(await requests()).toHaveLength(1);
    await sweepAfter(31);
    expect(await requests()).toEqual([]);
  });

  test("is part of the export of its address and goes when that user is forgotten", async () => {
    const email = "gdpr@example.com";
    const user: Account = await dueMember({
      email,
      tenants: [testTenantId(12)],
    });
    await requestFrom(user.tenantId, email);
    await requestFrom(user.tenantId, "other@example.com");

    const bundle = await runUserExport({
      db: stack.db,
      registry: stack.registry,
      userId: user.id,
      now: Temporal.Now.instant(),
    });
    const exported = bundle.tenants
      .flatMap((section) => section.entities)
      .filter(({ entity }) => entity === "join-request")
      .flatMap(({ rows }) => rows);
    expect(exported).toEqual([{ name: "Anna Beispiel", email }]);

    expect(await runForget()).toMatchObject({ errors: [], processedUserIds: [user.id] });
    expect(await requests()).toMatchObject([{ email: "other@example.com" }]);
  });
});
