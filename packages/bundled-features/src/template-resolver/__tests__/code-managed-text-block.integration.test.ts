// A text block the app seeds from code (codeManagedTextBlocks) must not change through any write
// path onto the system tenant, not even for a SystemAdmin; other slugs and tenants stay editable.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { fetchOne } from "@cosmicdrift/kumiko-framework/db";
import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
} from "@cosmicdrift/kumiko-testing/stack";
import { createTemplateResolverFeature } from "../feature.ts";
import { seedTextBlock } from "../seeding.ts";
import {
  type TemplateResourceRow,
  templateResourceEntity,
  templateResourcesTable,
} from "../table.ts";
import { TemplateResolverHandlers, TemplateResolverQueries } from "../web/qualified-names.ts";

const MANAGED_SLUG = "code-managed-terms";
const FREE_SLUG = "code-free-notice";
const systemAdmin = TestUsers.systemAdmin;

let stack: TestStack;

beforeAll(async () => {
  stack = await setupTestStack({
    features: [createTemplateResolverFeature({ codeManagedTextBlocks: [MANAGED_SLUG] })],
  });
  await unsafeCreateEntityTable(stack.db, templateResourceEntity);
  for (const slug of [MANAGED_SLUG, FREE_SLUG]) {
    await seedTextBlock(stack.db, {
      tenantId: SYSTEM_TENANT_ID,
      slug,
      locale: "de",
      title: "Seed",
      content: "from code",
    });
  }
});

afterAll(async () => {
  await stack.cleanup();
});

function systemRow(slug: string): Promise<TemplateResourceRow | undefined> {
  return fetchOne<TemplateResourceRow>(stack.db, templateResourcesTable, {
    tenantId: SYSTEM_TENANT_ID,
    slug,
    kind: "text-block",
    locale: "de",
  });
}

function setPayload(slug: string) {
  return {
    slug,
    locale: "de",
    title: "Edited",
    content: "edited",
    tenantIdOverride: SYSTEM_TENANT_ID,
  };
}

describe("code-managed text blocks", () => {
  test("by-slug flags only the code-managed system block", async () => {
    const managed = await stack.http.queryOk<{ codeManaged: boolean }>(
      TemplateResolverQueries.bySlug,
      { slug: MANAGED_SLUG, locale: "de", tenantIdOverride: SYSTEM_TENANT_ID },
      systemAdmin,
    );
    const free = await stack.http.queryOk<{ codeManaged: boolean }>(
      TemplateResolverQueries.bySlug,
      { slug: FREE_SLUG, locale: "de", tenantIdOverride: SYSTEM_TENANT_ID },
      systemAdmin,
    );
    expect(managed.codeManaged).toBe(true);
    expect(free.codeManaged).toBe(false);
  });

  test("set refuses the listed slug for a SystemAdmin and leaves the row unchanged", async () => {
    const before = await systemRow(MANAGED_SLUG);
    const error = await stack.http.writeErr(
      TemplateResolverHandlers.set,
      setPayload(MANAGED_SLUG),
      systemAdmin,
    );
    expect(error.httpStatus).toBe(422);
    const after = await systemRow(MANAGED_SLUG);
    expect(after?.title).toBe("Seed");
    expect(after?.version).toBe(before?.version);
  });

  test("set still writes an unlisted slug on the system tenant", async () => {
    await stack.http.writeOk(TemplateResolverHandlers.set, setPayload(FREE_SLUG), systemAdmin);
    expect((await systemRow(FREE_SLUG))?.title).toBe("Edited");
  });

  test("archive-system and discard-draft-system refuse the listed slug's row", async () => {
    const row = await systemRow(MANAGED_SLUG);
    if (row === undefined) throw new Error("seeded row missing");
    for (const handler of [
      TemplateResolverHandlers.archiveSystem,
      TemplateResolverHandlers.discardDraftSystem,
    ]) {
      const error = await stack.http.writeErr(handler, { id: String(row.id) }, systemAdmin);
      expect(error.httpStatus).toBe(422);
    }
    expect((await systemRow(MANAGED_SLUG))?.status).toBe(row.status);
  });
});
