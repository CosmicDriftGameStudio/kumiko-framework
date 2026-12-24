import { describe, expect, test } from "bun:test";
import { createFilesFeature } from "@cosmicdrift/kumiko-framework/files";
import { FORGOTTEN_KEYS_CONSUMER_NAME } from "@cosmicdrift/kumiko-framework/pipeline";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  createTenantDb,
  setupTestStackForSuite,
  subjectKeysForEachTest,
} from "@cosmicdrift/kumiko-testing/helpers";
import { drainEventConsumers } from "@cosmicdrift/kumiko-testing/stack";
import { identityFeatures, userDataRightsFeatures } from "../../__tests__/feature-bundles.ts";
import { createConfigAccessorFactory, createConfigResolver } from "../../config/index.ts";
import { createRendererFoundationFeature } from "../../renderer-foundation/index.ts";
import { createRendererPuppeteerClientFeature } from "../../renderer-puppeteer-client/feature.ts";
import { readableEventsOf } from "../../shared/__tests__/readable-events.ts";
import { leaseHostFeature } from "../../signature/__tests__/lease-host.ts";
import { createTemplateResolverFeature } from "../../template-resolver/index.ts";
import { ungatedDocumentDraftExecutor } from "../entity.ts";
import { createDocumentDraftFeature } from "../feature.ts";
import { forgetDocumentDraftsOfSubject } from "../user-data.ts";

const TENANT = testTenantId(9801);
const ADMIN = createTestUser({ id: 9801, roles: ["TenantAdmin"], tenantId: TENANT });

const stack = setupTestStackForSuite(() => {
  const resolver = createConfigResolver();
  return {
    features: [
      ...identityFeatures(),
      ...userDataRightsFeatures(),
      createFilesFeature(),
      leaseHostFeature,
      createTemplateResolverFeature(),
      createRendererFoundationFeature(),
      createRendererPuppeteerClientFeature(),
      createDocumentDraftFeature({ subjectTypes: ["lease"] }),
    ],
    systemHooks: ["sse", "search", "forgotten-keys"],
    extraContext: (deps) => ({
      configResolver: resolver,
      configAccessorFactory: createConfigAccessorFactory(deps.registry, resolver),
    }),
  };
});
subjectKeysForEachTest();
const destroyForgottenKeys = () => drainEventConsumers(stack, [FORGOTTEN_KEYS_CONSUMER_NAME]);

function tenantDb() {
  return createTenantDb({
    db: stack.db,
    tenantId: TENANT,
    mode: "system",
    reason: "test seeds and erases drafts of its tenant",
  });
}

async function createDraft(partyName: string) {
  const subjectId = crypto.randomUUID();
  const created = await ungatedDocumentDraftExecutor.create(
    {
      subjectType: "lease",
      subjectId,
      templateSlug: "lease-contract",
      templateId: crypto.randomUUID(),
      templateVersion: 1,
      templateScope: "tenant",
      locale: "en",
      templateBody: "<p>Contract</p>",
      body: `<p>Contract with ${partyName}</p>`,
      variables: { partyName },
      fileName: `${partyName}.pdf`,
    },
    ADMIN,
    tenantDb(),
  );
  if (!created.isSuccess) throw new Error(`draft create failed: ${created.error.message}`);
  return { id: String(created.data.id), subjectId };
}

const readable = (id: string) => readableEventsOf(stack.db, id);

describe("an erased document draft", () => {
  test("is unreadable in its events after its subject was forgotten", async () => {
    const ada = await createDraft("Ada");
    const grace = await createDraft("Grace");
    expect(await readable(ada.id)).toContain("Contract with Ada");

    const result = await forgetDocumentDraftsOfSubject(
      { db: tenantDb(), user: ADMIN },
      { subjectType: "lease", subjectId: ada.subjectId },
    );

    expect(result).toEqual({ erased: 1 });
    await destroyForgottenKeys();
    expect(await readable(ada.id)).not.toMatch(/Ada|ada@/);
    expect(await readable(grace.id)).toContain("Contract with Grace");
  });
});
