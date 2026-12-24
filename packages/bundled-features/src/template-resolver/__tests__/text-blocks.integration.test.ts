import { describe, expect, test } from "bun:test";
import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { storedEvents, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { seedTextBlock } from "../seeding.ts";
import { TEXT_BLOCK_KIND } from "../web/constants.ts";
import { templateSuite } from "./template-stage.ts";

const { stack, as, system, storedRow, seedRow, freshSlug } = templateSuite();

type Caller = ReturnType<typeof as>;
type TextBlock = {
  slug: string;
  title: string;
  content: string | null;
  contentFormat: string;
  modifiedAt: string | null;
};

const text = (slug: string, title: string, content: string | null) => ({
  slug,
  locale: "de",
  title,
  content,
});
const set = (caller: Caller, payload: object) =>
  caller.call<{ slug: string; locale: string; isNew: boolean }>("set", payload);
const bySlug = (caller: Caller, slug: string, more: object = {}) =>
  caller.call<TextBlock | null>("bySlug", { slug, locale: "de", ...more });
const byTenant = async (caller: Caller, more: object = {}) =>
  (await caller.call<{ blocks: TextBlock[] }>("byTenant", more)).blocks;

describe("set", () => {
  test("creates a block and updates it on the second call", async () => {
    const admin = as();
    const slug = freshSlug();
    const imprint = text(slug, "Impressum", "## Angaben gemäß § 5 TMG\n\nAlex Morgan");
    expect(await set(admin, imprint)).toMatchObject({ slug, locale: "de", isNew: true });
    expect(await set(admin, text(slug, "Datenschutz v2", "neu"))).toMatchObject({
      slug,
      isNew: false,
    });
    expect(await bySlug(admin, slug)).toMatchObject({ title: "Datenschutz v2", content: "neu" });
  });

  // SystemAdmin implies no TenantAdmin, so the access rule has to name it.
  test("a SystemAdmin without the role TenantAdmin creates blocks", async () => {
    const slug = freshSlug();
    const block = text(slug, "System-Impressum", "## Plattform\n\nMarc");
    expect(await set(system, block)).toMatchObject({ slug, isNew: true });
  });

  const user = as(userOfNewTenant(["User"]));
  // An override open to a TenantAdmin would let one tenant overwrite the imprint of another.
  const foreign = { tenantIdOverride: userOfNewTenant().tenantId };
  test.each<[string, Caller, object, string]>([
    ["the role User", user, {}, "403 access_denied"],
    [
      "an invalid slug",
      as(),
      { slug: "Invalid Slug!" },
      "400 validation_error slug:invalid_format",
    ],
    [
      "an invalid locale",
      as(),
      { locale: "DEUTSCH" },
      "400 validation_error locale:invalid_format",
    ],
    [
      "a TenantAdmin's tenantIdOverride",
      as(),
      foreign,
      "403 access_denied tenant_override_requires_system_admin",
    ],
    [
      "a body over 200,000 characters",
      as(),
      { content: "a".repeat(200_001) },
      "400 validation_error content:too_big",
    ],
  ])("refuses %s", async (_, caller, change, refusal) => {
    const block = { ...text(freshSlug(), "Über", null), ...change };
    expect(await caller.refusal("set", block)).toBe(refusal);
  });

  test("a SystemAdmin creates and updates a block of another tenant", async () => {
    const admin = as();
    const { tenantId } = admin.user;
    const slug = freshSlug();
    const override = { tenantIdOverride: tenantId };
    const created = await set(system, { ...text(slug, "v1", "first"), ...override });
    expect(created).toMatchObject({ slug, isNew: true });
    expect(await bySlug(admin, slug)).toMatchObject({ slug, title: "v1" });
    const { id } = await storedRow({ tenantId, slug });
    expect(await storedEvents(stack.db, { aggregateId: id })).toMatchObject([
      { tenantId, createdBy: system.user.id },
    ]);

    // The update looks the stream up by tenant, which has to be the overridden one too.
    const updated = await set(system, { ...text(slug, "v2", "updated"), ...override });
    expect(updated).toMatchObject({ slug, isNew: false });
    expect(await bySlug(admin, slug)).toMatchObject({ slug, title: "v2", content: "updated" });
  });

  test("an update keeps variableSchema and status", async () => {
    const admin = as();
    const { tenantId } = admin.user;
    const slug = freshSlug();
    await seedRow({
      ...text(slug, "v1", "first"),
      tenantId,
      kind: TEXT_BLOCK_KIND,
      contentFormat: "markdown",
      status: "archived",
      variableSchema: { firstName: "string" },
    });
    await set(admin, text(slug, "v2", "second"));
    expect(await storedRow({ tenantId, slug })).toMatchObject({
      title: "v2",
      content: "second",
      variableSchema: JSON.stringify({ firstName: "string" }),
      status: "archived",
    });
  });

  test("a block without a body takes one later", async () => {
    const admin = as();
    const slug = freshSlug();
    await set(admin, text(slug, "Wird noch gefüllt", null));
    expect(await bySlug(admin, slug)).toMatchObject({ title: "Wird noch gefüllt", content: null });
    await set(admin, text(slug, "Stub", "Inhalt"));
    expect(await bySlug(admin, slug)).toMatchObject({ content: "Inhalt" });
  });

  test("a body of exactly 200,000 characters is accepted", async () => {
    const slug = freshSlug();
    const result = await set(as(), text(slug, "Max", "a".repeat(200_000)));
    expect(result).toMatchObject({ slug, isNew: true });
  });

  // Whoever renders the Markdown escapes it (legal-pages/README.md, XSS section).
  test("a Markdown body with a script is stored unchanged", async () => {
    const admin = as();
    const slug = freshSlug();
    const content = "## Title\n\n<script>alert('xss')</script>\n\nText.";
    await set(admin, text(slug, "XSS", content));
    expect(await bySlug(admin, slug)).toMatchObject({ content });
  });

  test.each([
    ["a script", "<p>Hi</p><script>alert(1)</script>", "script_element"],
    ["an event handler", '<p onclick="x()">Bye</p>', "event_handler_attribute"],
  ])("an html body with %s is refused and not stored", async (_, content, code) => {
    const admin = as();
    const slug = freshSlug();
    const block = { ...text(slug, "XSS html", content), contentFormat: "html" };
    expect(await admin.refusal("set", block)).toBe(`400 validation_error content:${code}`);
    expect(await bySlug(admin, slug)).toBeNull();
  });

  // The version check may refuse one of two parallel writers, but never both.
  test("of two parallel updates at least one succeeds and is served whole", async () => {
    const admin = as();
    const slug = freshSlug();
    await set(admin, text(slug, "Initial", "v1"));
    const results = await Promise.allSettled([
      set(admin, text(slug, "A", "from-a")),
      set(admin, text(slug, "B", "from-b")),
    ]);
    expect(results.map(({ status }) => status)).toContain("fulfilled");
    const stored = await bySlug(admin, slug);
    expect(["A from-a", "B from-b"]).toContain(`${stored?.title} ${stored?.content}`);
  });
});

describe("bySlug, byTenant and list", () => {
  const seed = (caller: Caller, slug: string, more: object = {}) => {
    const { tenantId } = caller.user;
    return seedTextBlock(stack.db, { ...text(slug, "Über uns", null), tenantId, ...more });
  };

  test("a block is served to its own tenant only", async () => {
    const admin = as();
    const slug = freshSlug();
    const content = "Wir sind ein Team.";
    await seed(admin, slug, { content });
    expect(await bySlug(admin, slug)).toMatchObject(text(slug, "Über uns", content));
    expect(await bySlug(as(), slug)).toBeNull();
    expect(await bySlug(admin, "does-not-exist")).toBeNull();
  });

  test("a SystemAdmin reads the blocks of the own tenant", async () => {
    const slug = freshSlug();
    await seed(system, slug, { content: "Plattform-Betreiber" });
    expect(await bySlug(system, slug)).toMatchObject({ title: "Über uns" });
  });

  test("an edited block has the time of its edit in ISO format", async () => {
    const admin = as();
    const slug = freshSlug();
    await set(admin, text(slug, "v1", "first"));
    await set(admin, text(slug, "v2", "second"));
    const modifiedAt = expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/);
    expect(await bySlug(admin, slug)).toEqual(expect.objectContaining({ modifiedAt }));
    expect(await byTenant(admin)).toEqual([expect.objectContaining({ slug, modifiedAt })]);
  });

  test("list filters by the kind text-block", async () => {
    const admin = as();
    const [slug, promptSlug] = [freshSlug(), freshSlug()];
    await seed(admin, slug);
    await set(admin, { ...text(promptSlug, "Prompt", "x"), kind: "ai-prompt" });
    const slugsOf = async (filter: object) => {
      const input = { includeSystem: false, ...filter };
      return (await admin.call<{ slug: string }[]>("list", input)).map((row) => row.slug).sort();
    };
    expect(await slugsOf({ kind: TEXT_BLOCK_KIND })).toEqual([slug]);
    expect(await slugsOf({})).toEqual([slug, promptSlug].sort());
  });

  test("a SystemAdmin's read override leads to the system tenant and nowhere else", async () => {
    const [slug, ownSlug] = [freshSlug(), freshSlug()];
    const toSystem = { tenantIdOverride: SYSTEM_TENANT_ID };
    await set(system, { ...text(slug, "System", "aus system"), ...toSystem });
    await set(system, text(ownSlug, "Own", "eigen"));
    expect(await bySlug(system, slug, toSystem)).toMatchObject({ content: "aus system" });
    const listed = (await byTenant(system, toSystem)).map((block) => block.slug);
    expect(listed).toContain(slug);
    expect(listed).not.toContain(ownSlug);

    const foreign = { tenantIdOverride: userOfNewTenant().tenantId };
    const refused = "400 validation_error tenantIdOverride:invalid_value";
    expect(await system.refusal("bySlug", { slug, locale: "de", ...foreign })).toBe(refused);
    expect(await system.refusal("byTenant", foreign)).toBe(refused);
  });

  test("byTenant sorts by slug", async () => {
    const admin = as();
    const [first = "", last = ""] = [freshSlug(), freshSlug()].sort();
    await set(admin, text(last, "Z", "z"));
    await set(admin, text(first, "A", "a"));
    expect(await byTenant(admin)).toMatchObject([
      { slug: first, content: "a" },
      { slug: last, content: "z" },
    ]);
  });

  test("html stored before the write rules is served clean or not at all", async () => {
    const admin = as();
    const [script, clean] = [freshSlug(), freshSlug()];
    const contentFormat = "html";
    await seed(admin, script, { contentFormat, content: "<p>Hi</p><script>alert(1)</script>" });
    const content = "<p>Hallo <strong>Welt</strong></p>";
    await seed(admin, clean, { contentFormat, content });
    const withheld = { slug: script, content: null };
    const served = { slug: clean, content };
    expect(await bySlug(admin, script)).toMatchObject({ ...withheld, contentFormat });
    expect(await bySlug(admin, clean)).toMatchObject({ ...served, contentFormat });
    const blocks = await byTenant(admin);
    expect(blocks).toHaveLength(2);
    expect(blocks).toEqual(
      expect.arrayContaining([expect.objectContaining(withheld), expect.objectContaining(served)]),
    );
  });
});

// App seeds use slugs like "page:index:hero.title", so the trusted seed skips the slug rules.
describe("a slug from a seed", () => {
  const seed = (caller: Caller, slug: string) =>
    seedTextBlock(stack.db, {
      tenantId: caller.user.tenantId,
      slug,
      locale: "de",
      title: "Seeded",
      content: "from-seed",
    });

  test("with colons cannot be written by set", async () => {
    const admin = as();
    expect((await seed(admin, "page:hero")).id).toEqual(expect.any(String));
    const edit = text("page:hero", "User-edit", "from-write");
    expect(await admin.refusal("set", edit)).toBe("400 validation_error slug:invalid_format");
  });

  test("in kebab case can", async () => {
    const admin = as();
    const slug = freshSlug();
    await seed(admin, slug);
    const edit = text(slug, "User-edit", "from-write");
    expect(await set(admin, edit)).toMatchObject({ slug, isNew: false });
  });
});
