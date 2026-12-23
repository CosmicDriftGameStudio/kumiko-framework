// A text block the app seeds from code (codeManagedTextBlocks) must not change through any write
// path onto the system tenant, not even for a SystemAdmin; other slugs and tenants stay editable.

import { beforeAll, describe, expect, test } from "bun:test";
import { fetchOne } from "@cosmicdrift/kumiko-framework/db";
import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { subjectKeysForEachTest } from "@cosmicdrift/kumiko-testing/helpers";
import { seedTextBlock } from "../seeding.ts";
import { userContentEntriesTable } from "../user-content-table.ts";
import { collectionHandlerName, collectionQueryName } from "../web/qualified-names.ts";
import { templateSuite } from "./template-stage.ts";

const MANAGED = "code-managed-terms";
const MANAGED_UNSEEDED = "code-managed-imprint";
const FREE = "code-free-notice";
const CODE_MANAGED = "422 unprocessable text_block_code_managed";
const collection = {
  kind: "text-block",
  contentFormat: "plain",
  access: { roles: ["SystemAdmin"] },
  nav: { label: "mail:nav.snippets" },
} as const;

const { stack, system, storedRow } = templateSuite({
  codeManagedTextBlocks: [MANAGED, MANAGED_UNSEEDED],
  collections: [
    { id: "shared-blocks", ...collection },
    { id: "own-blocks", ...collection, ownership: "user" },
  ],
});
const inSystem = { locale: "de", tenantIdOverride: SYSTEM_TENANT_ID };
const edit = (slug: string) => ({ slug, title: "Edited", content: "edited", ...inSystem });
const systemRow = (slug: string) => storedRow({ tenantId: SYSTEM_TENANT_ID, slug });

beforeAll(async () => {
  for (const slug of [MANAGED, FREE]) {
    const seeded = { slug, locale: "de", title: "Seed", content: "from code" };
    await seedTextBlock(stack.db, { tenantId: SYSTEM_TENANT_ID, ...seeded });
  }
});

// A text-block collection reads and writes the same system rows as the text-block editor.
describe.each([
  ["the text-block editor", "bySlug", "set"],
  [
    "a text-block collection",
    collectionQueryName("shared-blocks", "item"),
    collectionHandlerName("shared-blocks"),
  ],
])("%s", (_name, read, set) => {
  test("flags only the listed slug and refuses to write it", async () => {
    const before = await systemRow(MANAGED);
    expect(await system.refusal(set, edit(MANAGED))).toBe(CODE_MANAGED);
    expect(await systemRow(MANAGED)).toEqual(before);
    expect(await system.refusal(set, edit(MANAGED_UNSEEDED))).toBe(CODE_MANAGED);
    expect(await system.call(read, { slug: MANAGED_UNSEEDED, ...inSystem })).toBeNull();
    const managed = { title: "Seed", codeManaged: true };
    expect(await system.call(read, { slug: MANAGED, ...inSystem })).toMatchObject(managed);

    await system.call(set, edit(FREE));
    const free = { title: "Edited", codeManaged: false };
    expect(await system.call(read, { slug: FREE, ...inSystem })).toMatchObject(free);
  });
});

test.each(["archiveSystem", "discardDraftSystem"])(
  "%s refuses the listed slug",
  async (handler) => {
    const before = await systemRow(MANAGED);
    expect(await system.refusal(handler, { id: String(before.id) })).toBe(CODE_MANAGED);
    expect(await systemRow(MANAGED)).toEqual(before);
  },
);

test("the listed slug on the own tenant stays writable", async () => {
  await system.call("set", { ...edit(MANAGED), tenantIdOverride: undefined });
  const own = { tenantId: system.user.tenantId, slug: MANAGED };
  expect(await storedRow(own)).toMatchObject({ title: "Edited", content: "edited" });
});

describe("a user-owned collection keeps its entries in another table", () => {
  subjectKeysForEachTest();

  test("so it may write the same slug on the system tenant", async () => {
    await system.call(collectionHandlerName("own-blocks"), edit(MANAGED));
    const own = { tenantId: SYSTEM_TENANT_ID, slug: MANAGED, ownerId: system.user.id };
    expect(await fetchOne(stack.db, userContentEntriesTable, own)).toMatchObject(own);
  });
});
