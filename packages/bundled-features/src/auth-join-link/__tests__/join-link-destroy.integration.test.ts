// The teardown of a tenant takes its link and the waiting requests with it.

import { expect, test } from "bun:test";
import { seedRowViaEventStore } from "@cosmicdrift/kumiko-testing/helpers";
import { authMailRendererFeatures } from "../../auth-email-password/__tests__/auth-mail-stack.ts";
import { INVITE } from "../../auth-email-password/__tests__/auth-stage.ts";
import { createAuthEmailPasswordFeature } from "../../auth-email-password/feature.ts";
import { createChannelEmailFeature, createInMemoryTransport } from "../../channel-email/index.ts";
import { createDataRetentionFeature } from "../../data-retention/feature.ts";
import { createDeliveryFeature } from "../../delivery/index.ts";
import {
  acmeId,
  destructionSuite,
  tenantAdmin,
} from "../../tenant-lifecycle/__tests__/destruction-suite.ts";
import { createAuthJoinLinkFeature } from "../feature.ts";
import { joinLinksTable, joinRequestsTable } from "../join-link.ts";

const suite = destructionSuite({
  features: [
    createDeliveryFeature(),
    createChannelEmailFeature({
      transport: createInMemoryTransport(),
      resolveEmail: async () => null,
    }),
    ...authMailRendererFeatures(),
    createDataRetentionFeature(),
    createAuthEmailPasswordFeature({ invite: INVITE }),
    createAuthJoinLinkFeature({ hmacSecret: "join-link-test-secret-0123456789abcdef" }),
  ],
});

test("destroying the tenant removes the link and the requests", async () => {
  await suite.seedAcme();
  await seedRowViaEventStore(suite.stack.db, joinLinksTable, { tenantId: acmeId, role: "User" });
  await seedRowViaEventStore(suite.stack.db, joinRequestsTable, {
    tenantId: acmeId,
    name: "Anna Beispiel",
    email: "anna@example.com",
    announces: false,
  });
  await suite.requestDestruction(tenantAdmin);

  expect(await suite.sweepUntilSettled()).toBe("destroyed");
  expect(await suite.rowsOf(joinRequestsTable, { tenantId: acmeId })).toEqual([]);
  expect(await suite.rowsOf(joinLinksTable, { tenantId: acmeId })).toEqual([]);
});
