import { describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { SYSTEM_TENANT_ID, templateVariable } from "@cosmicdrift/kumiko-framework/engine";
import { colleagueOf, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { postAnonymously } from "../../__tests__/account-stage.ts";
import { templateResourcesTable } from "../table.ts";
import { collectionHandlerName, TemplateResolverQueries } from "../web/qualified-names.ts";
import { documentBodyFixture } from "./document-body-fixture";
import { layout, mail, mailerFeature, NOT_FOUND, pdf, templateSuite } from "./template-stage.ts";

const HELLO = "gate-mailer:notify:hello";
const COMPLETE = '<p>Hi <span data-variable="name"></span></p>';
const UNKNOWN = '<p><span data-variable="name"></span> <span data-variable="nope"></span></p>';
const MJML = "<mjml><mj-body>{{{content}}}</mj-body></mjml>";
const SLOT = "<div data-content></div>";
const INVALID = "400 validation_error";
const FORBIDDEN = "403 access_denied";
const asMjml = (content: string) => ({ content, contentFormat: "mjml" });

const { stack, as, system, inSystemTenant, storedRow, freshSlug } = templateSuite({
  openSlugs: [HELLO],
  features: [
    mailerFeature("gate-mailer", {
      hello: {
        variables: {
          name: templateVariable.text({ required: true }),
          total: templateVariable.money(),
        },
      },
    }),
  ],
  collections: [
    {
      id: "reply-snippets",
      kind: "document-pdf",
      contentFormat: "document",
      access: { roles: ["Agent"] },
      nav: { label: "mail:nav.snippets" },
    },
  ],
});

const hello = (content: string, overrides: object = {}) =>
  mail(HELLO, { content, meta: { subject: "Hallo {{name}}" }, ...overrides });
const incomplete = hello("<p>no variables</p>", { meta: { subject: "Hallo" } });

describe("a mail of a notification", () => {
  test.each([
    ["an unknown placeholder", hello(UNKNOWN), "content:unknown_placeholder"],
    ["no required variable", incomplete, "content:missing_required_placeholder"],
    ["no meta", hello(COMPLETE, { meta: undefined }), "meta:invalid_meta"],
    [
      "a markdown body",
      hello("# hi", { contentFormat: "markdown" }),
      "content:document_requires_html_format",
    ],
    [
      "a line break in the subject",
      hello(COMPLETE, { meta: { subject: "Hi\nBcc: x@y.z" } }),
      "meta.subject:invalid_meta",
    ],
  ])("upsertSystem refuses %s", async (_, payload, fields) => {
    expect(await system.refusal("upsertSystem", payload)).toBe(`${INVALID} ${fields}`);
  });

  test("upsertSystem accepts a complete body", async () => {
    const { id } = await system.saveSystem(hello(COMPLETE));
    expect(await storedRow(id)).toMatchObject({ scope: "system", content: COMPLETE });
  });

  test("a tenant's draft may miss a required variable, publish waits for it", async () => {
    const admin = as();
    const draft = await admin.call<{ id: string; validation: { missingRequired: string[] } }>(
      "upsertTenant",
      incomplete,
    );
    expect(draft.validation.missingRequired).toEqual(["name"]);
    expect(await admin.refusal("publish", { id: draft.id })).toBe(
      `${INVALID} content:missing_required_placeholder`,
    );
    await admin.save(hello(COMPLETE));
    await admin.call("publish", { id: draft.id });
  });

  test("a tenant's draft still refuses an unknown placeholder", async () => {
    expect(await as().refusal("upsertTenant", hello(UNKNOWN))).toBe(
      `${INVALID} content:unknown_placeholder`,
    );
  });

  test("a tenant's active mail may name an image nobody uploaded", async () => {
    const content = `${COMPLETE}<img data-resource="banner" alt="Banner">`;
    const { id } = await as().save(hello(content, { status: "active" }));
    expect(await storedRow(id)).toMatchObject({ status: "active", content });
  });
});

describe("the validate query", () => {
  const WITH_PAGE = `${COMPLETE}<p><span data-variable="page"></span></p>`;

  test.each([
    [
      "reports a publishable draft",
      hello(COMPLETE),
      { canSave: true, canPublish: true, used: ["name"], unknown: [] },
    ],
    ["blocks saving an unknown placeholder", hello(UNKNOWN), { canSave: false, unknown: ["nope"] }],
    [
      "allows a draft without a required variable",
      incomplete,
      { canSave: true, canPublish: false, missingRequired: ["name"] },
    ],
    ["blocks saving a script", hello("<script>x</script>"), { canSave: false }],
    ["does not know the page number in a mail", hello(WITH_PAGE), { unknown: ["page"] }],
    [
      "knows the page number in a PDF",
      hello(WITH_PAGE, { kind: "document-pdf", meta: undefined }),
      { unknown: [] },
    ],
    [
      "only warns about an image without an uploaded file",
      hello(`${COMPLETE}<img data-resource="banner" alt="Banner">`),
      {
        canSave: true,
        canPublish: true,
        unknown: [],
        warnings: [
          {
            code: "resource_not_uploaded",
            detail: "banner",
            i18nKey: "templateResolver.warnings.resourceNotUploaded",
          },
        ],
      },
    ],
  ])("%s", async (_, payload, expected) => {
    expect(await as().call<object>("validate", payload)).toMatchObject(expected);
  });

  test("ignores scope system from a TenantAdmin, so an mjml layout cannot be saved", async () => {
    const payload = layout("mail-layout", freshSlug(), { ...asMjml(MJML), scope: "system" });
    expect(await as().call<object>("validate", payload)).toMatchObject({ canSave: false });
    expect(await system.call<object>("validate", payload)).toMatchObject({ canSave: true });
  });
});

describe("layouts", () => {
  const setLayout = (header: string, overrides: object = {}) => ({
    slug: freshSlug(),
    locale: "de",
    kind: "mail-layout",
    title: "Layout",
    content: `<div data-header>${header}</div>${SLOT}`,
    contentFormat: "html",
    ...overrides,
  });

  test("a system mail layout in mjml needs the content slot", async () => {
    const slug = freshSlug();
    const withoutSlot = layout("mail-layout", slug, asMjml("<mjml><mj-body></mj-body></mjml>"));
    expect(await system.refusal("upsertSystem", withoutSlot)).toBe(
      `${INVALID} content:layout_missing_content_slot`,
    );
    await system.saveSystem(layout("mail-layout", slug, asMjml(MJML)));
  });

  test("a system PDF layout needs the content slot", async () => {
    const withoutSlot = layout("pdf-layout", freshSlug(), { content: "<p>no slot</p>" });
    expect(await system.refusal("upsertSystem", withoutSlot)).toBe(
      `${INVALID} content:layout_invalid_structure content:layout_missing_content_slot`,
    );
  });

  test.each([
    ["mjml", asMjml(MJML), "content:layout_source_system_only"],
    [
      "no content slot",
      { content: "<header><p>Brand</p></header>" },
      "content:layout_invalid_structure content:layout_missing_content_slot",
    ],
  ])("upsertTenant refuses %s", async (_, overrides, fields) => {
    expect(await as().refusal("upsertTenant", layout("mail-layout", freshSlug(), overrides))).toBe(
      `${INVALID} ${fields}`,
    );
  });

  test.each([
    [
      "a javascript link",
      setLayout('<a href="javascript:alert(1)">x</a>'),
      "content:disallowed_link_href",
    ],
    [
      "a javascript form",
      setLayout('<form action="javascript:alert(1)"><input name="x"></form>'),
      "content:disallowed_link_href",
    ],
    [
      "a tracking image",
      setLayout('<img src="https://t.example/p.gif">'),
      "content:external_image_source content:image_without_resource",
    ],
    [
      "no content slot",
      setLayout("", { content: "<div data-header><p>Brand</p></div>" }),
      "content:layout_missing_content_slot",
    ],
    ["mjml", setLayout("", asMjml(MJML)), "content:layout_source_system_only"],
  ])("set refuses %s", async (_, payload, fields) => {
    expect(await as().refusal("set", payload)).toBe(`${INVALID} ${fields}`);
  });

  test("set strips a form and stores the rest", async () => {
    const admin = as();
    const form = '<form action="https://evil.example"><input name="x"></form>';
    const payload = setLayout(`${form}<p>Brand</p>`);
    expect((await admin.call("set", payload)).isNew).toBe(true);
    const { tenantId } = admin.user;
    const { content } = await storedRow({ tenantId, slug: payload.slug, kind: "mail-layout" });
    expect(content).toContain("Brand");
    expect(content).not.toMatch(/<form|evil\.example/);
  });
});

describe("copy-locale", () => {
  const copy = { slug: HELLO, kind: "mail", fromLocale: "de", toLocale: "en" };

  test("copies a system locale into the tenant, over an existing target on request", async () => {
    const admin = as();
    await system.saveSystem(hello(COMPLETE));
    await admin.call("copyLocale", copy);
    expect(await admin.refusal("copyLocale", copy)).toBe(`${INVALID} locale:target_exists`);
    await admin.call("copyLocale", { ...copy, overwrite: true });
  });

  test("a system mjml layout stays out of the tenant and leaves no row there", async () => {
    const admin = as();
    const slug = freshSlug();
    await system.saveSystem(layout("mail-layout", slug, asMjml(MJML)));
    expect(await admin.refusal("copyLocale", { ...copy, slug, kind: "mail-layout" })).toBe(
      `${INVALID} content:layout_source_system_only`,
    );
    const { tenantId } = admin.user;
    expect(await selectMany(stack.db, templateResourcesTable, { tenantId, slug })).toEqual([]);
  });

  test("an archived own template is no source, the active system one is copied", async () => {
    const admin = as();
    const slug = freshSlug();
    await system.saveSystem(mail(slug));
    const own = await admin.save(mail(slug, { content: "<p>tenant</p>", status: "active" }));
    await admin.call("archive", { id: own.id });
    const { id } = await admin.call("copyLocale", { ...copy, slug });
    expect(await admin.find(id)).toMatchObject({ content: "<p>Hallo</p>" });
  });

  test("scope system copies into a system draft, for a SystemAdmin only", async () => {
    const slug = freshSlug();
    await system.saveSystem(mail(slug));
    const target = { ...copy, slug, scope: "system" };
    expect(await as().refusal("copyLocale", target)).toBe(`${FORBIDDEN} system_admin_required`);
    const { id } = await system.call("copyLocale", target);
    expect(await storedRow(id)).toMatchObject({ scope: "system", locale: "en", status: "draft" });
  });

  test("a missing source is not found", async () => {
    expect(await as().refusal("copyLocale", { ...copy, fromLocale: "fr", toLocale: "it" })).toBe(
      NOT_FOUND,
    );
  });
});

describe("a SystemAdmin in the system tenant", () => {
  test("cannot use upsertTenant", async () => {
    expect(await inSystemTenant.refusal("upsertTenant", hello(COMPLETE))).toBe(
      `${FORBIDDEN} system_tenant_override_not_allowed_use_upsert_system`,
    );
  });

  test("does not reach a system row through the tenant's publish and archive", async () => {
    const { id } = await system.saveSystem(hello(COMPLETE, { locale: "sv" }));
    expect(await inSystemTenant.refusal("publish", { id })).toBe(NOT_FOUND);
    expect(await inSystemTenant.refusal("archive", { id })).toBe(NOT_FOUND);
  });
});

describe("a PDF document body", () => {
  const SNIPPETS_SET = collectionHandlerName("reply-snippets");
  const snippet = (content: string) => ({
    slug: "snippet",
    locale: "de",
    title: "Snippet",
    content,
    contentFormat: "html",
  });

  test("upsertSystem refuses a script and stores nothing", async () => {
    const slug = freshSlug();
    const content = "<p>a</p><script>alert(1)</script>";
    expect(await system.refusal("upsertSystem", pdf(slug, { content }))).toBe(
      `${INVALID} content:script_element`,
    );
    expect(await selectMany(stack.db, templateResourcesTable, { slug })).toEqual([]);
  });

  test.each([
    ["a canonical body unchanged", documentBodyFixture, documentBodyFixture],
    ["the rebuilt body, not the submitted one", '<p class="x">Hi</p>', "<p>Hi</p>"],
  ])("upsertSystem stores %s", async (_, content, stored) => {
    const variableSchema = {
      customer: { type: "text" },
      confirmUrl: { type: "link" },
      items: { type: "list", item: { name: { type: "text" } } },
    };
    const { id } = await system.saveSystem(pdf(freshSlug(), { content, variableSchema }));
    expect(await storedRow(id)).toMatchObject({ content: stored, tenantId: SYSTEM_TENANT_ID });
  });

  test("upsertSystem refuses a format other than html", async () => {
    const markdown = pdf(freshSlug(), { contentFormat: "markdown", content: "# x" });
    expect(await system.refusal("upsertSystem", markdown)).toBe(
      `${INVALID} content:document_requires_html_format`,
    );
  });

  test("upsertTenant refuses a javascript link", async () => {
    const link = pdf(freshSlug(), { content: '<p><a href="javascript:x">go</a></p>' });
    expect(await as().refusal("upsertTenant", link)).toBe(
      `${INVALID} content:disallowed_link_href`,
    );
  });

  test("a collection rebuilds an html body and refuses a hostile one", async () => {
    const agent = as(userOfNewTenant(["Agent"]));
    await agent.call(SNIPPETS_SET, snippet('<p style="color:red">Hi</p>'));
    const { tenantId } = agent.user;
    expect(await storedRow({ tenantId, slug: "snippet", kind: "document-pdf" })).toMatchObject({
      content: "<p>Hi</p>",
    });
    expect(await agent.refusal(SNIPPETS_SET, snippet('<p onclick="x()">Hi</p>'))).toBe(
      `${INVALID} content:event_handler_attribute`,
    );
  });
});

describe("the preview of an unsaved body", () => {
  const app = templateSuite({ openSlugs: "none" });
  const appWithEditors = templateSuite({
    openSlugs: "none",
    tenantEditable: [{ kind: "mail", slug: "status-update", access: { roles: ["Editor"] } }],
  });
  const admin = userOfNewTenant();
  const editor = colleagueOf(admin, ["Editor"]);
  const member = colleagueOf(admin, ["User"]);
  const previewed = async (body: string | null, more: object = {}, { as } = app, user = admin) =>
    (await as(user).call<{ html: string }>("bodyPreview", { body, ...more })).html;

  test("markdown renders to the html the public page serves", async () => {
    const body = "# About Acme\n\nWe build **calm** software.";
    const html = await previewed(body, { bodyFormat: "markdown" });
    expect(html).toContain("<h1");
    expect(html).toContain("<strong>calm</strong>");
  });

  test("a body without a format is markdown, like on save", async () => {
    expect(await previewed("plain **markdown**")).toContain("<strong>markdown</strong>");
  });

  test("a document renders as html, not as escaped text", async () => {
    const body = "<h2>What we stand for</h2><p>Hello <strong>document</strong></p>";
    const html = await previewed(body, { bodyFormat: "document" });
    expect(html).toContain("<strong>document</strong>");
    expect(html).not.toContain("&lt;strong&gt;");
  });

  test("an empty document renders no visible content", async () => {
    const html = await previewed(null, { bodyFormat: "document" });
    expect(html.replace(/<[^>]*>/g, "")).toBe("");
  });

  test("a refused document answers with the field errors of a save", async () => {
    const body = "<p>ok</p><script>alert(1)</script>";
    const error = await app.as(admin).error("bodyPreview", { body, bodyFormat: "document" });
    expect(error.details).toMatchObject({
      fields: [{ path: "body", i18nKey: "templateResolver.errors.document.scriptElement" }],
    });
  });

  test("only roles the app lets write may preview", async () => {
    const body = { body: "**ok**" };
    expect(await previewed("**ok**", {}, appWithEditors, editor)).toContain("<strong>ok</strong>");
    expect(await appWithEditors.as(member).refusal("bodyPreview", body)).toBe(FORBIDDEN);
    expect(await app.as(member).refusal("bodyPreview", body)).toBe(FORBIDDEN);
    expect(await app.as(editor).refusal("bodyPreview", body)).toBe(FORBIDDEN);
  });

  test("an anonymous visitor is refused", async () => {
    const type = TemplateResolverQueries.bodyPreview;
    const response = await postAnonymously(app.stack, "/api/query", {
      type,
      payload: { body: "# Hi" },
    });
    expect(response.status).toBe(401);
  });
});
