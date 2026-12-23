import { expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import {
  colleagueOf,
  subjectKeysForEachTest,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import { storedAccount } from "../../__tests__/account-stage.ts";
import { userDataRightsFeatures } from "../../__tests__/feature-bundles.ts";
import { runUserExport } from "../../user-data-rights/run-user-export.ts";
import { type UserContentEntryRow, userContentEntriesTable } from "../user-content-table.ts";
import { collectionHandlerName } from "../web/qualified-names.ts";
import { templateSuite } from "./template-stage.ts";

const { stack, as } = templateSuite({
  openSlugs: "none",
  identity: true,
  features: userDataRightsFeatures(),
  collections: [
    {
      id: "signatures",
      kind: "document-pdf",
      contentFormat: "document",
      ownership: "user",
      access: { roles: ["Agent"] },
      nav: { label: "mail:nav.signatures" },
    },
  ],
});
// Without keys the fields would be stored in plain text and prove no decryption.
subjectKeysForEachTest();

test("the user export has the user's own content decrypted, and nobody else's", async () => {
  const owner = await storedAccount(stack, { roles: ["Agent"] });
  const colleague = colleagueOf(owner, ["Agent"]);
  // The owner's id in a tenant without a membership.
  const elsewhere = { ...owner, tenantId: userOfNewTenant().tenantId };
  const signatures = [
    [owner, "Signatur Weber", "<p>Viele Grüße, Weber</p>"],
    [colleague, "Signatur Kollege", "<p>Gruß, Kollege</p>"],
    [elsewhere, "Signatur Fremdmandant", "<p>Gruß, fremd</p>"],
  ] as const;
  const key = { slug: "standard", locale: "de" };
  for (const [author, title, content] of signatures) {
    const entry = { ...key, title, folder: "kunden", content, contentFormat: "html" };
    await as(author).call(collectionHandlerName("signatures"), entry);
  }
  await stack.eventDispatcher?.runOnce();

  const bundle = await runUserExport({
    db: stack.db,
    registry: stack.registry,
    userId: owner.id,
    now: getTemporal().Now.instant(),
  });

  expect(bundle.tenants.map(({ tenantId }) => tenantId)).toEqual([owner.tenantId]);
  const exported = bundle.tenants[0]?.entities.find(
    ({ entity }) => entity === "user-content-entry",
  );
  expect(exported?.rows).toEqual([
    expect.objectContaining({
      ...key,
      kind: "document-pdf",
      title: "Signatur Weber",
      folder: "kunden",
      content: "<p>Viele Grüße, Weber</p>",
    }),
  ]);
  const serialized = JSON.stringify(bundle);
  expect(serialized).not.toContain("Signatur Kollege");
  expect(serialized).not.toContain("Signatur Fremdmandant");

  const { id: ownerId, tenantId } = owner;
  const stored = await selectMany<UserContentEntryRow>(stack.db, userContentEntriesTable, {
    ownerId,
    tenantId,
    slug: "standard",
  });
  expect(stored).toHaveLength(1);
  expect(stored[0]?.title).not.toBe("Signatur Weber");
});
