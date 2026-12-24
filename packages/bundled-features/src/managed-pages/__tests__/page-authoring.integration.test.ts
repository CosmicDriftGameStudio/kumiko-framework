import { describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { createManagedPagesFeature } from "../feature.ts";
import { pagesForSuite } from "./pages-stage.ts";

const { stack, seed, storedPage, pageCount, write, refusal, visit } = pagesForSuite();

const query = <T>(name: string, payload: Record<string, unknown>, user: SessionUser) =>
  stack.http.queryOk<T>(`managed-pages:query:${name}`, payload, user);
const listedSlugs = async (user: SessionUser) =>
  (await query<{ rows: { slug: string }[] }>("page:list", {}, user)).rows.map(({ slug }) => slug);
const publicPage = (slug: string, user: SessionUser) =>
  query<{ title: string } | null>("by-slug", { slug, lang: "en" }, user);

test("the feature brings the page list and form, the branding form is not its own", () => {
  const { screens } = createManagedPagesFeature({});
  expect(Object.keys(screens).sort()).toEqual(["page-edit", "page-list"]);
});

test("an admin creates a draft, publishes it under a new title and deletes it", async () => {
  const admin = userOfNewTenant();
  const draft = { slug: "crud", lang: "en", title: "CRUD", body: "# Body", published: false };
  await write("page:create", draft, admin);
  expect(await listedSlugs(admin)).toEqual(["crud"]);
  expect(await listedSlugs(userOfNewTenant())).toEqual([]);

  const { id } = await storedPage(admin, "crud");
  const detail = await query<{ version: number }>("page:detail", { id }, admin);
  expect(detail).toMatchObject({ title: "CRUD", published: false });
  expect(await publicPage("crud", admin)).toBeNull();

  const changes = { published: true, title: "CRUD v2" };
  await write("page:update", { id, version: detail.version, changes }, admin);
  expect(await publicPage("crud", admin)).toMatchObject({ title: "CRUD v2" });

  await write("page:delete", { id }, admin);
  expect(await query("page:detail", { id }, admin)).toBeNull();
});

test("a user without an admin role creates no page", async () => {
  const user = userOfNewTenant(["User"]);
  const page = { slug: "denied", lang: "en", title: "x", body: null };
  expect(await refusal("page:create", page, user)).toMatchObject({ code: "access_denied" });
  expect(await pageCount(user)).toBe(0);
});

describe("provisioning with set", () => {
  test("a second call updates the page and keeps what it leaves out", async () => {
    const admin = userOfNewTenant();
    const address = { slug: "prov", lang: "en" };
    const extras = { description: "About us", ogImage: "https://cdn.example.com/og.png" };
    const first = { ...address, ...extras, title: "Prov v1", body: "a", published: true };
    expect(await write("set", first, admin)).toMatchObject({ isNew: true });
    const second = { ...address, title: "Prov v2", body: "b" };
    expect(await write("set", second, admin)).toMatchObject({ isNew: false });

    expect(await publicPage("prov", admin)).toMatchObject({ title: "Prov v2" });
    expect(await storedPage(admin, "prov")).toMatchObject({ ...extras, ...second });
    expect(await pageCount(admin)).toBe(1);
  });

  test("a system admin creates and updates a page of another tenant", async () => {
    const operator = userOfNewTenant(["SystemAdmin"]);
    const target = userOfNewTenant();
    const page = { slug: "cross", lang: "en", body: "x", tenantIdOverride: target.tenantId };
    const created = await write("set", { ...page, title: "First", published: true }, operator);
    expect(created).toMatchObject({ isNew: true });
    expect((await visit(target.tenantId, "cross")).html).toContain("First");
    const updated = await write("set", { ...page, title: "Second" }, operator);
    expect(updated).toMatchObject({ isNew: false });

    expect((await visit(target.tenantId, "cross")).html).toContain("Second");
    expect((await visit(operator.tenantId, "cross")).status).toBe(404);
    const { id, tenantId, title } = await storedPage(target, "cross");
    expect({ tenantId, title }).toEqual({ tenantId: target.tenantId, title: "Second" });

    const events = await selectMany<{ tenantId: string; createdBy: string }>(
      stack.db,
      eventsTable,
      { aggregateId: id },
    );
    const author = { tenantId: target.tenantId, createdBy: operator.id };
    expect(events.map(({ tenantId, createdBy }) => ({ tenantId, createdBy }))).toEqual([
      author,
      author,
    ]);
  });

  test("a tenant admin cannot write into another tenant", async () => {
    const target = userOfNewTenant();
    const page = { slug: "sneak", lang: "en", title: "x", body: "y" };
    const payload = { ...page, tenantIdOverride: target.tenantId };
    expect(await refusal("set", payload, userOfNewTenant())).toMatchObject({
      code: "access_denied",
      details: { reason: "tenant_override_requires_system_admin" },
    });
    expect(await pageCount(target)).toBe(0);
  });
});

test("the discovery query lists the published pages of the own tenant by slug", async () => {
  const [admin, other] = [userOfNewTenant(), userOfNewTenant()];
  await seed(admin, "zeta", { title: "Zeta" });
  await seed(admin, "alpha", { title: "Alpha" });
  await seed(admin, "hidden", { published: false });
  await seed(other, "about", { title: "Other" });
  const published = (user: SessionUser, payload = {}) =>
    query<{ pages: unknown[] }>("by-tenant-published", payload, user);

  const updatedAt = expect.any(String);
  expect(await published(admin)).toEqual({
    pages: [
      { slug: "alpha", lang: "en", title: "Alpha", updatedAt },
      { slug: "zeta", lang: "en", title: "Zeta", updatedAt },
    ],
  });
  const own = { pages: [{ slug: "about", lang: "en", title: "Other", updatedAt }] };
  expect(await published(other)).toEqual(own);
  // The override of `set` is no field of this query.
  expect(await published(other, { tenantIdOverride: admin.tenantId })).toEqual(own);
});

describe("the address fields follow one rule on every way to write a page", () => {
  test.each<[string, string, Record<string, unknown>]>([
    ["slug", "page:create", { slug: "Foo Bar" }],
    ["lang", "page:create", { lang: "xx_YY" }],
    ["ogImage", "page:create", { ogImage: "javascript:alert(1)" }],
    ["ogImage", "set", { ogImage: "http://insecure.example/og.png" }],
  ])("a bad %s is refused by %s", async (path, handler, bad) => {
    const admin = userOfNewTenant();
    const page = { slug: "valid", lang: "en", title: "x", body: "x", ...bad };
    const error = await refusal(handler, page, admin);
    expect(error).toMatchObject({ code: "validation_error", details: { fields: [{ path }] } });
    expect(await pageCount(admin)).toBe(0);
  });

  test("a bad slug is refused by an update of a valid page", async () => {
    const admin = userOfNewTenant();
    const ogImage = "https://cdn.example.com/og.png";
    await write(
      "page:create",
      { slug: "valid", lang: "en", title: "x", body: "x", ogImage },
      admin,
    );
    const { id, version } = await storedPage(admin, "valid");
    const update = { id, version, changes: { slug: "Bad Slug" } };
    expect(await refusal("page:update", update, admin)).toMatchObject({
      code: "validation_error",
      details: { fields: [{ path: "slug" }] },
    });
    expect(await storedPage(admin, "valid")).toMatchObject({ slug: "valid", ogImage, version });
  });
});
