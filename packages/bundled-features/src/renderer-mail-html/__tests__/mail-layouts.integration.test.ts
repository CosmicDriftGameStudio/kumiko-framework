import { beforeEach, describe, expect, test } from "bun:test";
import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { localeDe } from "@cosmicdrift/kumiko-locale-de";
import { layout, mail } from "../../template-resolver/__tests__/template-stage.ts";
import { DEFAULT_MAIL_LAYOUT_MJML } from "../default-layout.ts";
import { seedSystemMailLayout } from "../seeding.ts";
import { mailSuite, UNSUBSCRIBE_LINK, UNSUBSCRIBE_URL, WELCOME } from "./mail-stage.ts";

localeDe();

const { stack, as, system, seedRow, render, resolverApi } = mailSuite();

const mailLayout = (overrides: object) =>
  layout("mail-layout", "default", { status: "active", ...overrides });
const mjml = (text: string) =>
  `<mjml><mj-body><mj-section><mj-column><mj-text>${text}</mj-text><mj-raw>{{{content}}}</mj-raw></mj-column></mj-section></mj-body></mjml>`;
const framed = (header: string, footer: string) =>
  `<div data-header>${header}</div><div data-content></div><div data-footer>${footer}</div>`;
const marked = (marker: string) => framed(`<p>HEADER_${marker}</p>`, `<p>FOOTER_${marker}</p>`);

const saveSystemLayout = (content: string) =>
  system.saveSystem(mailLayout({ content, contentFormat: "mjml" }));

/** A tenant with this layout of its own. */
async function tenantWithLayout(content: string, overrides: object = {}) {
  const admin = as();
  await admin.save(mailLayout({ content, ...overrides }));
  return { ...admin, tenantId: admin.user.tenantId };
}

/** A tenant whose layout row dates from before the checks of the write handler. */
async function tenantWithOldLayout(content: string, contentFormat: string) {
  const { tenantId } = as().user;
  await seedRow({ ...mailLayout({ content, contentFormat }), tenantId });
  return tenantId;
}

// Every tenant falls back to this one row, so each test starts with it intact.
beforeEach(() => saveSystemLayout(mjml("SYSTEM_LAYOUT N[{{name}}]|{{subject}}|")));

describe("the system layout", () => {
  test("frames the mail, is named in the response and sees only its own variables", async () => {
    const result = await render(as().user.tenantId);
    expect(result.html).toContain("Hallo Anna");
    expect(result.html).toContain("SYSTEM_LAYOUT N[]|Willkommen Anna|");
    const stored = await resolverApi().findExact({
      tenantId: SYSTEM_TENANT_ID,
      slug: "default",
      kind: "mail-layout",
      locale: "de",
    });
    if (stored === null) throw new Error("system layout not found");
    expect(result.layout).toEqual({
      templateId: stored.id,
      templateVersion: stored.version,
      scope: "system",
    });
  });

  test("carries the unsubscribe link without a footer placeholder", async () => {
    const { html } = await render(as().user.tenantId, { unsubscribeUrl: UNSUBSCRIBE_URL });
    expect(html).toContain("SYSTEM_LAYOUT");
    expect(html).toContain(UNSUBSCRIBE_LINK);
  });

  test.each([
    ["invalid MJML", "<mjml><mj-body><mj-bogus>{{{content}}}</mj-bogus></mj-body></mjml>"],
    ["broken Handlebars", "<mjml><mj-body>{{#if}}{{{content}}}</mj-body></mjml>"],
  ])("with %s is an error with code other, not invalid_payload", async (_what, content) => {
    await saveSystemLayout(content);
    await expect(render(as().user.tenantId)).rejects.toMatchObject({ code: "other" });
  });

  test("seedSystemMailLayout is idempotent and stores the default layout as a system row", async () => {
    await seedSystemMailLayout(stack.db, { locale: "fr" });
    const { servedLayout } = as();
    const seeded = await servedLayout("default", { locale: "fr" });
    expect(seeded).toMatchObject({ scope: "system", contentFormat: "mjml" });
    expect(seeded?.content).toBe(DEFAULT_MAIL_LAYOUT_MJML);

    await seedSystemMailLayout(stack.db, { locale: "fr" });
    expect(await servedLayout("default", { locale: "fr" })).toEqual(seeded);
  });
});

describe("a tenant's layout", () => {
  test("wins over the system layout for that tenant only, in the default look", async () => {
    const { tenantId } = await tenantWithLayout(marked("TENANT_LAYOUT"));
    const own = await render(tenantId, { unsubscribeUrl: UNSUBSCRIBE_URL });
    for (const part of [
      "HEADER_TENANT_LAYOUT",
      "FOOTER_TENANT_LAYOUT",
      "Hallo Anna",
      "max-width:600px",
      "background-color:#f5f5f5",
    ]) {
      expect(own.html).toContain(part);
    }
    // Its footer region has no unsubscribe link, so the frame adds one.
    expect(own.html).toContain(UNSUBSCRIBE_LINK);
    expect(own.html).not.toContain("SYSTEM_LAYOUT");
    expect(own.layout?.scope).toBe("tenant");
    expect((await render(as().user.tenantId)).html).toContain("SYSTEM_LAYOUT");
  });

  test("renders the placeholders of a region from the layout context", async () => {
    const header = '<p><span data-variable="tenantName"></span></p>';
    const footer = '<p><a href="{{unsubscribeUrl}}">Abmelden</a></p>';
    const { tenantId } = await tenantWithLayout(framed(header, footer));
    const { html } = await render(tenantId, { unsubscribeUrl: UNSUBSCRIBE_URL });
    expect(html.split(UNSUBSCRIBE_LINK)).toHaveLength(2);
    expect(html).toContain("Abmelden");
  });

  test("sets width, background and font through its meta", async () => {
    const meta = { width: 640, font: "serif", outerBackground: "#112233" };
    const { tenantId, call } = await tenantWithLayout(marked("APPEARANCE"), { meta });
    const { html } = await render(tenantId);
    for (const part of ["max-width:640px", "background-color:#112233", "Georgia"]) {
      expect(html).toContain(part);
    }
    expect(html).not.toContain("#f5f5f5");
    const source = { kind: "mail-layout", slug: "default" };
    expect((await call<{ meta: unknown }>("layoutSource", source)).meta).toEqual(meta);
  });

  test("passes its button style on to buttons in the mail body", async () => {
    const { tenantId, call, save } = await tenantWithLayout(marked("BUTTON"), {
      meta: { buttonStyle: "outline" },
    });
    const content =
      '<p><span data-variable="name"></span></p><p><a data-button href="{{url}}">Los</a></p>';
    const { id } = await save(mail(WELCOME, { content }));
    await call("publish", { id });
    const { html } = await render(tenantId);
    expect(html).toContain("border:2px solid #1f5468");
    expect(html).not.toContain("background:#1f5468");
  });

  test.each([
    { outerBackground: "red" },
    { outerBackground: '#fff" onload="x' },
    { width: 700 },
    { font: "Comic Sans" },
  ])("is rejected with a meta field issue for appearance meta %o", async (meta) => {
    const rejected = mailLayout({ content: marked("x"), meta });
    const { code, details } = await as().error("upsertTenant", rejected);
    expect(code).toBe("validation_error");
    expect(JSON.stringify(details)).toContain("meta.");
  });

  test("stored under en frames a de mail, since layouts are locale-neutral", async () => {
    const { tenantId } = await tenantWithLayout(marked("EN_LAYOUT"), { locale: "en" });
    const result = await render(tenantId);
    expect(result.html).toContain("EN_LAYOUT");
    expect(result.html).toContain("Hallo Anna");
    expect(result.layout?.scope).toBe("tenant");
  });
});

describe("a tenant layout stored before today's checks", () => {
  test("with a form is rendered with the form stripped", async () => {
    const form = '<form action="https://evil.example"><input name="x"></form>';
    const tenantId = await tenantWithOldLayout(framed(form, "<p>TENANT_FOOTER</p>"), "html");
    const result = await render(tenantId);
    expect(result.html).not.toContain("evil.example");
    expect(result.html).not.toContain("<form");
    expect(result.html).toContain("TENANT_FOOTER");
    expect(result.layout?.scope).toBe("tenant");
  });

  test.each([
    ["in mjml", "mjml", mjml("OLD_LAYOUT")],
    ["in another non-html format", "markdown", mjml("OLD_LAYOUT")],
    [
      "failing the sanitizer",
      "html",
      framed('<a href="javascript:alert(1)">x</a>', "<p>OLD_LAYOUT</p>"),
    ],
  ])("%s is ignored in favour of the system layout", async (_what, contentFormat, content) => {
    const result = await render(await tenantWithOldLayout(content, contentFormat));
    expect(result.html).not.toContain("OLD_LAYOUT");
    expect(result.html).not.toContain("javascript:");
    expect(result.html).toContain("SYSTEM_LAYOUT");
    expect(result.layout?.scope).toBe("system");
  });
});
