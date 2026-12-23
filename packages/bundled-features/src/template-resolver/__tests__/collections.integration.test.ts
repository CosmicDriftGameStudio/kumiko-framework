// `access` of a collection decides who may reach it, `ownership` whose rows they see once they
// are in. Each collection has its own handler trio, so the dispatcher enforces the separation.

import { beforeEach, describe, expect, test } from "bun:test";
import { configuredPiiSubjectKms, PII_ERASED_SENTINEL } from "@cosmicdrift/kumiko-framework/crypto";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createAnonymousUser,
  type SessionUser,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  colleagueOf,
  subjectKeysForEachTest,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import { createTemplateResolverFeature } from "../feature.ts";
import { templateResourceEntity } from "../table.ts";
import {
  type UserContentEntryRow,
  userContentEntriesTable,
  userContentEntryEntity,
} from "../user-content-table.ts";
import { collectionHandlerName, collectionQueryName } from "../web/qualified-names.ts";
import { type SavedTemplate, templateSuite } from "./template-stage.ts";

const nav = { label: "mail:nav.entries" };
const agents = { access: { roles: ["Agent"] }, nav };
const curators = { access: { roles: ["Agent", "TenantAdmin"] }, nav };
const promptEngineers = { access: { roles: ["PromptEngineer"] }, nav };
const asDocument = { kind: "document-pdf", contentFormat: "document" } as const;
const SIGNATURES = { id: "signatures", ...asDocument, ownership: "user", ...curators } as const;

const { stack, as, storedRow } = templateSuite({
  openSlugs: ["imprint", "welcome"],
  collections: [
    SIGNATURES,
    { id: "reply-snippets", ...asDocument, ...curators },
    { id: "ai-prompts", kind: "ai-prompt", ...promptEngineers },
    { id: "own-prompts", kind: "ai-prompt", ownership: "user", ...promptEngineers },
    { id: "notes", kind: "ai-prompt", ...agents },
    { id: "letters", ...asDocument, ...agents },
    { id: "blocks", kind: "text-block", contentFormat: "document", ...agents },
  ],
});

type Entry = { slug: string; title: string; folder: string | null; content: string };

const entry = (title: string, more: object = {}) => ({
  ...{ slug: "standard", locale: "de", title, contentFormat: "html" },
  content: `<p>${title}</p>`,
  ...more,
});
const key = { slug: "standard", locale: "de" };

const member = (user: SessionUser = userOfNewTenant(["Agent"])) => {
  const caller = as(user);
  const list = async (collection: string) =>
    (await caller.call<{ blocks: Entry[] }>(collectionQueryName(collection, "list"))).blocks;
  return {
    ...caller,
    list,
    titles: async (collection: string) => (await list(collection)).map((listed) => listed.title),
    item: (collection: string, slug = key.slug) =>
      caller.call<Entry | null>(collectionQueryName(collection, "item"), { ...key, slug }),
    set: (collection: string, payload: object) =>
      caller.call(collectionHandlerName(collection), payload),
    setRefusal: (collection: string, payload: object) =>
      caller.refusal(collectionHandlerName(collection), payload),
  };
};
const twoAgents = () => {
  const agent = member();
  return [agent, member(colleagueOf(agent.user, ["Agent"]))] as const;
};
const rowOf = ({ user }: ReturnType<typeof member>) => storedRow({ tenantId: user.tenantId });
const ownedRows = (where: object) =>
  selectMany<UserContentEntryRow>(stack.db, userContentEntriesTable, { ...where });

describe("access", () => {
  // The roles are the app's own; a hardcoded admin rule would let the TenantAdmin into the prompts.
  test.each([
    ["Agent", "reply-snippets"],
    ["TenantAdmin", "reply-snippets"],
    ["PromptEngineer", "ai-prompts"],
    ["PromptEngineer", "own-prompts"],
  ])("the declared role %s reads and writes %s", async (role, collection) => {
    const user = member(userOfNewTenant([role]));
    expect(await user.list(collection)).toEqual([]);
    expect(await user.set(collection, entry("Danke"))).toMatchObject({ isNew: true });
    expect(await user.titles(collection)).toEqual(["Danke"]);
  });

  test.each([
    ["Agent", "ai-prompts"],
    ["Agent", "own-prompts"],
    ["TenantAdmin", "ai-prompts"],
    ["PromptEngineer", "reply-snippets"],
    ["PromptEngineer", "signatures"],
    ["User", "reply-snippets"],
    ["User", "ai-prompts"],
  ])("the role %s neither reads nor writes %s", async (role, collection) => {
    const user = member(userOfNewTenant([role]));
    const list = collectionQueryName(collection, "list");
    expect(await user.refusal(list)).toBe("403 access_denied");
    expect(await user.setRefusal(collection, entry("x"))).toBe("403 access_denied");
  });

  test.each(["reply-snippets", "ai-prompts", "signatures"])("no visitor reads %s", async (id) => {
    const visitor = as(createAnonymousUser(userOfNewTenant().tenantId));
    expect(await visitor.refusal(collectionQueryName(id, "list"))).toBe("401 unauthenticated");
  });
});

describe("a tenant's collection", () => {
  test("is one set everyone in the tenant shares, active without a draft stage", async () => {
    const [agent, colleague] = twoAgents();
    await agent.set("reply-snippets", entry("Team-Baustein"));
    expect(await rowOf(agent)).toMatchObject({ status: "active", variableSchema: "{}" });
    expect(await colleague.titles("reply-snippets")).toEqual(["Team-Baustein"]);
    const updated = await colleague.set("reply-snippets", entry("Team-Baustein v2"));
    expect(updated.isNew).toBe(false);
    expect(await agent.titles("reply-snippets")).toEqual(["Team-Baustein v2"]);
  });

  test("keeps its rows apart from a text block with the same slug", async () => {
    const agent = member();
    const admin = as(colleagueOf(agent.user, ["TenantAdmin"]));
    const visitor = as(createAnonymousUser(agent.user.tenantId));
    const welcome = { slug: "welcome", locale: "de" };
    await admin.call("set", { ...welcome, title: "Text-Block", content: "Statisch" });
    for (const title of ["Snippet", "Snippet v2"]) {
      await agent.set("reply-snippets", entry(title, welcome));
      expect((await agent.item("reply-snippets", "welcome"))?.title).toBe(title);
      const block = await admin.call<Entry>("bySlug", welcome);
      expect(block.title).toBe("Text-Block");
    }
    // The public query has no kind to choose, so a visitor never reaches the snippet.
    for (const payload of [{}, { kind: "document-pdf" }]) {
      const { blocks } = await visitor.call<{ blocks: Entry[] }>("byTenant", payload);
      expect(blocks).toMatchObject([{ slug: "welcome", title: "Text-Block" }]);
    }
  });

  test("the plain set still authors text blocks", async () => {
    const imprint = { slug: "imprint", locale: "de", title: "Impressum", content: "## Angaben" };
    expect((await as().call("set", imprint)).isNew).toBe(true);
  });
});

describe("a user-owned collection", () => {
  test("keeps the entries of two colleagues side by side under one slug", async () => {
    const [agent, colleague] = twoAgents();
    const { tenantId } = agent.user;
    expect((await agent.set("signatures", entry("Signatur A"))).isNew).toBe(true);
    expect((await colleague.set("signatures", entry("Signatur B"))).isNew).toBe(true);
    const owners = (await ownedRows({ tenantId, slug: key.slug })).map((row) => row.ownerId);
    expect(owners.sort()).toEqual([agent.user.id, colleague.user.id].sort());

    await agent.set("signatures", entry("Signatur A v2"));
    // The same kind and slug in a shared collection is another store.
    await agent.set("reply-snippets", entry("Team-Baustein"));
    expect(await agent.titles("signatures")).toEqual(["Signatur A v2"]);
    expect((await agent.item("signatures"))?.content).toBe("<p>Signatur A v2</p>");
    expect(await agent.titles("reply-snippets")).toEqual(["Team-Baustein"]);
    expect(await colleague.titles("signatures")).toEqual(["Signatur B"]);
    const colleagues = { title: "Signatur B", content: "<p>Signatur B</p>" };
    expect(await colleague.item("signatures")).toMatchObject(colleagues);

    const admin = member(colleagueOf(agent.user, ["TenantAdmin"]));
    expect(await admin.list("signatures")).toEqual([]);
    expect(await admin.item("signatures")).toBeNull();
  });

  test("a SystemAdmin writing into another tenant still writes an entry of their own", async () => {
    const [agent, colleague] = twoAgents();
    const admin = member(userOfNewTenant(["SystemAdmin", "Agent"]));
    const { tenantId } = agent.user;
    await agent.set("signatures", entry("Signatur A"));
    await admin.set("signatures", entry("Fremd", { tenantIdOverride: tenantId }));
    const owners = (await ownedRows({ tenantId, slug: key.slug })).map((row) => row.ownerId);
    expect(owners.sort()).toEqual([agent.user.id, admin.user.id].sort());
    expect(await colleague.list("signatures")).toEqual([]);
    expect(await agent.titles("signatures")).toEqual(["Signatur A"]);
  });

  // The web content tree retries without the override on exactly this answer, so a member of an
  // app wired with `tenantId` still sees their entries.
  test("only a SystemAdmin may name another tenant", async () => {
    const agent = member();
    const refused = "403 access_denied tenant_override_requires_system_admin";
    const { tenantId } = userOfNewTenant();
    const foreign = entry("Fremd", { tenantIdOverride: tenantId });
    expect(await agent.setRefusal("signatures", foreign)).toBe(refused);
    const list = collectionQueryName("signatures", "list");
    expect(await agent.refusal(list, { tenantIdOverride: SYSTEM_TENANT_ID })).toBe(refused);
  });

  test("its content belongs to the owner, a tenant's content is business data", () => {
    // `userOwned` is resolved per entity and an empty owner column throws, hence two tables.
    expect(userContentEntryEntity.fields["content"]).toMatchObject({
      userOwned: { ownerField: "ownerId" },
    });
    const shared = templateResourceEntity.fields["content"];
    expect(shared).toMatchObject({ allowPlaintext: "is_business_data" });
    expect(shared).not.toHaveProperty("userOwned");
  });

  // The entity is subject data and brings the EXT_USER_DATA boot guard along.
  test.each([
    ["only by a mount with such a collection", [SIGNATURES], true],
    ["not by a mount without one", [], false],
  ])("its entity is registered %s", (_name, collections, registered) => {
    const entities = Object.keys(createTemplateResolverFeature({ collections }).entities ?? {});
    expect(entities).toContain("template-resource");
    expect(entities.includes("user-content-entry")).toBe(registered);
  });

  describe("with a key service", () => {
    subjectKeysForEachTest();
    const plain = { title: "Signatur Dr. Weber", folder: "kunden", content: "<p>Grüße</p>" };
    let agent: ReturnType<typeof member>;

    beforeEach(async () => {
      agent = member();
      await agent.set("signatures", entry(plain.title, plain));
    });

    test("stores ciphertext and the owner reads plaintext", async () => {
      const rows = await ownedRows({ ownerId: agent.user.id });
      expect(rows).toHaveLength(1);
      expect(rows[0]?.title).not.toBe(plain.title);
      expect(rows[0]?.folder).not.toBe(plain.folder);
      expect(rows[0]?.content).not.toBe(plain.content);
      expect(await agent.list("signatures")).toMatchObject([plain]);
      expect(await agent.item("signatures")).toMatchObject(plain);
    });

    test("reads as erased once the owner's key is gone", async () => {
      const { id: userId } = agent.user;
      const request = { requestId: "collections-erase", userId, eraseReason: "test" };
      await configuredPiiSubjectKms()?.eraseKey({ kind: "user", userId }, request);
      const [title, folder, content] = Array(3).fill(PII_ERASED_SENTINEL);
      expect(await agent.list("signatures")).toMatchObject([{ title, folder, content }]);
    });
  });
});

describe("the server picks the storage format, whatever the client sends", () => {
  const placeholder = 'Hallo <span data-variable="name"></span>';
  test.each([
    ["notes", "html", "Hallo {{name}}", { contentFormat: "plain", content: "Hallo {{name}}" }],
    ["letters", "plain", `<p>${placeholder}</p>`, { contentFormat: "html" }],
    ["blocks", undefined, `<p class="x">${placeholder}</p>`, { contentFormat: "html" }],
  ])("%s", async (collection, contentFormat, content, stored) => {
    const agent = member();
    await agent.set(collection, entry("A", { contentFormat, content }));
    expect(await rowOf(agent)).toMatchObject(stored);
  });

  test.each(["letters", "blocks"])("%s stores the rebuilt html", async (collection) => {
    const content = `<p class="x">${placeholder}</p>`;
    const agent = member();
    await agent.set(collection, entry("A", { content }));
    const row = await rowOf(agent);
    expect(row.content).not.toContain("class=");
    expect(row.content).toContain("data-variable");
  });

  test.each(["letters", "blocks"])("%s rejects a script element", async (collection) => {
    const agent = member();
    const script = entry("C", { content: "<p>x</p><script>alert(1)</script>" });
    expect(await agent.setRefusal(collection, script)).toBe(
      "400 validation_error content:script_element",
    );
    expect(await agent.list(collection)).toEqual([]);
  });

  test("createOnly creates a free slug and keeps a taken one", async () => {
    const agent = member();
    const { isNew }: SavedTemplate = await agent.set("notes", entry("A", { createOnly: true }));
    expect(isNew).toBe(true);
    const taken = entry("Neu", { createOnly: true });
    expect(await agent.setRefusal("notes", taken)).toBe("400 validation_error slug:slug_exists");
    expect(await agent.list("notes")).toMatchObject([{ title: "A", content: "<p>A</p>" }]);
  });
});
