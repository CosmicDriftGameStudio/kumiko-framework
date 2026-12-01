// A text-block collection reads and writes the same system rows as the text-block editor, so it
// reports and refuses code-managed slugs too; a user-owned collection keeps its entries in
// another table and is not affected by a system slug of the same name.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { configurePiiSubjectKms, InMemoryKmsAdapter } from "@cosmicdrift/kumiko-framework/crypto";
import { fetchOne } from "@cosmicdrift/kumiko-framework/db";
import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import {
  expectErrorIncludes,
  resetPiiSubjectKmsForTests,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
} from "@cosmicdrift/kumiko-testing/stack";
import { createTemplateResolverFeature } from "../feature.ts";
import { seedTextBlock } from "../seeding.ts";
import { templateResourceEntity } from "../table.ts";
import {
  type UserContentEntryRow,
  userContentEntriesTable,
  userContentEntryEntity,
} from "../user-content-table.ts";
import { collectionHandlerName, collectionQueryName } from "../web/qualified-names.ts";

const MANAGED_SLUG = "code-managed-imprint";
const FREE_SLUG = "code-free-notice";
const systemAdmin = TestUsers.systemAdmin;

const SHARED_ITEM = collectionQueryName("shared-blocks", "item");
const SHARED_SET = collectionHandlerName("shared-blocks");
const OWN_SET = collectionHandlerName("own-blocks");

let stack: TestStack;

beforeAll(async () => {
  stack = await setupTestStack({
    features: [
      createTemplateResolverFeature({
        codeManagedTextBlocks: [MANAGED_SLUG],
        collections: [
          {
            id: "shared-blocks",
            kind: "text-block",
            contentFormat: "plain",
            access: { roles: ["SystemAdmin"] },
            nav: { label: "mail:nav.snippets" },
          },
          {
            id: "own-blocks",
            kind: "text-block",
            contentFormat: "plain",
            ownership: "user",
            access: { roles: ["SystemAdmin"] },
            nav: { label: "mail:nav.snippets" },
          },
        ],
      }),
    ],
  });
  await unsafeCreateEntityTable(stack.db, templateResourceEntity);
  await unsafeCreateEntityTable(stack.db, userContentEntryEntity);
  configurePiiSubjectKms(new InMemoryKmsAdapter());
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
  resetPiiSubjectKmsForTests();
});

function entry(slug: string, content: string) {
  return { slug, locale: "de", title: slug, content, tenantIdOverride: SYSTEM_TENANT_ID };
}

describe("code-managed text blocks through a collection", () => {
  test("the item query reports a listed system slug as codeManaged and an unlisted one as not", async () => {
    const managed = await stack.http.queryOk<{ codeManaged: boolean }>(
      SHARED_ITEM,
      { slug: MANAGED_SLUG, locale: "de", tenantIdOverride: SYSTEM_TENANT_ID },
      systemAdmin,
    );
    const free = await stack.http.queryOk<{ codeManaged: boolean }>(
      SHARED_ITEM,
      { slug: FREE_SLUG, locale: "de", tenantIdOverride: SYSTEM_TENANT_ID },
      systemAdmin,
    );
    expect(managed.codeManaged).toBe(true);
    expect(free.codeManaged).toBe(false);
  });

  test("the collection set refuses a listed system slug", async () => {
    const err = await stack.http.writeErr(SHARED_SET, entry(MANAGED_SLUG, "edited"), systemAdmin);
    expectErrorIncludes(err, "text_block_code_managed");
  });

  test("a user-owned collection may write the same slug on the system tenant", async () => {
    await stack.http.writeOk(OWN_SET, entry(MANAGED_SLUG, "my own entry"), systemAdmin);
    const stored = await fetchOne<UserContentEntryRow>(stack.db, userContentEntriesTable, {
      tenantId: SYSTEM_TENANT_ID,
      slug: MANAGED_SLUG,
      ownerId: systemAdmin.id,
    });
    expect(stored).toBeDefined();
  });
});
