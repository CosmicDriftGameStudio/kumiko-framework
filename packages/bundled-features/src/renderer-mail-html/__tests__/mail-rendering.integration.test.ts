// No layout is ever stored here, so every mail comes in the in-code default layout.
import { describe, expect, test } from "bun:test";
import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { localeDe } from "@cosmicdrift/kumiko-locale-de";
import { mailTextOf } from "../../broadcasts/notifications.ts";
import {
  collectRendererPlugins,
  RendererError,
  type RenderRequest,
} from "../../renderer-foundation/index.ts";
import { layout, mail } from "../../template-resolver/__tests__/template-stage.ts";
import {
  mailSuite,
  NOTE,
  REPLY,
  UNSUBSCRIBE_LINK,
  UNSUBSCRIBE_URL,
  WELCOME,
  WELCOME_VARIABLES,
} from "./mail-stage.ts";

localeDe();

const suite = mailSuite();
const { stack, as, inSystemTenant, plugin, contextFor, render, renderDraft, resolverApi } = suite;

const NAME = '<span data-variable="name"></span>';
const named = (name: string) => ({ variables: { ...WELCOME_VARIABLES, name } });
const newTenant = () => as().user.tenantId;

describe("the mail plugin", () => {
  test("registers at the renderer extension point and serves kind mail", () => {
    const plugins = collectRendererPlugins(stack.registry);
    expect(plugins.map((p) => p.name)).toContain("mail-html");
    expect([...plugin().kinds]).toEqual(["mail"]);
  });

  test("rejects a request of another kind as invalid_payload", async () => {
    const request: RenderRequest = {
      kind: "document-pdf",
      payload: { slug: "welcome", locale: "de", variables: {} },
    };
    const failure = await plugin()
      .render(request, contextFor(newTenant()))
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(RendererError);
    expect(failure).toMatchObject({ code: "invalid_payload" });
  });
});

describe("a seeded template", () => {
  test("renders subject, html, text and preview with formatted values in the in-code layout", async () => {
    const result = await render(newTenant());
    expect(result.subject).toBe("Willkommen Anna");
    expect(result.previewText).toMatch(/^Summe 1\.234,56\s€ fällig 5\. März 2026$/);
    for (const part of [
      "Hallo Anna",
      `href="${WELCOME_VARIABLES.url}"`,
      "1.234,56",
      "5. März 2026",
      "Posten A",
      "<table",
      'lang="de"',
    ]) {
      expect(result.html).toContain(part);
    }
    expect(result.html).not.toContain('lang="und"');
    expect(result.layout).toBeUndefined();
    for (const part of ["Hallo Anna", "Bestätigen", WELCOME_VARIABLES.url]) {
      expect(result.text).toContain(part);
    }
  });

  test("is named in the response as the seeded system row", async () => {
    const seeded = await resolverApi().findExact({
      tenantId: SYSTEM_TENANT_ID,
      slug: WELCOME,
      kind: "mail",
      locale: "de",
    });
    if (seeded === null) throw new Error("seeded system template not found");
    expect((await render(newTenant())).template).toEqual({
      templateId: seeded.id,
      templateVersion: seeded.version,
      scope: "system",
    });
  });

  test("an unknown slug is invalid_payload", async () => {
    const unknown = render(newTenant(), { slug: "mail-demo:notify:nope", variables: {} });
    await expect(unknown).rejects.toMatchObject({ code: "invalid_payload" });
  });

  test("unsubscribeUrl shows a localized footer link only when set", async () => {
    const tenantId = newTenant();
    expect((await render(tenantId)).html).not.toContain("Diese E-Mails abbestellen");
    const { html } = await render(tenantId, { unsubscribeUrl: UNSUBSCRIBE_URL });
    expect(html).toContain(UNSUBSCRIBE_LINK);
    expect(html).toContain("Diese E-Mails abbestellen");
  });

  test("a richText variable in the subject renders as plain text", async () => {
    const variables = { note: "<p>Hallo <strong>Frau Meier</strong></p>" };
    const { subject } = await render(newTenant(), { slug: REPLY, variables });
    expect(subject).toBe("Re: Hallo Frau Meier");
  });

  test("a broadcast text of three lines arrives as three lines, and markup in it stays text", async () => {
    const text = mailTextOf({
      text: "Guten Tag,\n\nab Montag <b>8 Uhr</b>.\r\nBis bald",
      linkUrl: "https://example.com/mehr",
      linkLabel: "Mehr",
    });
    const { html } = await render(newTenant(), { slug: NOTE, variables: { text } });
    expect(html).toContain("Guten Tag,<br><br>ab Montag &lt;b&gt;8 Uhr&lt;/b&gt;.<br>Bis bald");
    expect(html).toContain("<br><br>Mehr: https://example.com/mehr");
    expect(html).not.toContain("<b>8 Uhr</b>");
  });
});

describe("injection", () => {
  test("variable values are HTML-escaped", async () => {
    const attack = named("<img src=x onerror=1>[x](http://evil)");
    const { html } = await render(newTenant(), attack);
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;img src");
  });

  test("a javascript: link value renders as #", async () => {
    const variables = { ...WELCOME_VARIABLES, url: "javascript:alert(1)" };
    const { html } = await render(newTenant(), { variables });
    expect(html).not.toContain("javascript:");
    expect(html).toContain('href="#"');
  });

  test("ampersands and quotes reach subject and text verbatim, not as HTML entities", async () => {
    const result = await render(newTenant(), named("Müller & Bob's"));
    expect(result.subject).toBe("Willkommen Müller & Bob's");
    expect(result.text).toContain("Hallo Müller & Bob's");
    expect(result.html).toContain("Müller &amp; Bob");
  });

  test("a subject variable cannot add header lines", async () => {
    const { subject } = await render(newTenant(), named("A\r\nBcc: x@y.z"));
    expect(subject).toContain("Bcc: x@y.z");
    expect(subject).not.toMatch(/[\r\n]/);
  });

  test("author text with Handlebars syntax stays inert", async () => {
    const admin = as();
    const content = `<p>{{{name}}} {{constructor}} {{#each lines}}x{{/each}} ${NAME}</p>`;
    const meta = { subject: "Hi {{name}}" };
    await admin.save(mail(WELCOME, { content, meta, status: "active" }));
    const { html } = await render(admin.user.tenantId, named("SECRET"));
    expect(html).toContain("&#123;&#123;&#123;name&#125;&#125;&#125;");
    expect(html).toContain("&#123;&#123;constructor&#125;&#125;");
    expect(html).not.toContain("{{");
  });
});

describe("a tenant's own template", () => {
  test("a draft does not change the render, publishing does", async () => {
    const admin = as();
    const { tenantId } = admin.user;
    const content = `<p>Override ${NAME}</p>`;
    const meta = { subject: "Eigener Betreff {{name}}" };
    const { id } = await admin.save(mail(WELCOME, { content, meta }));
    expect((await render(tenantId)).subject).toBe("Willkommen Anna");

    await admin.call("publish", { id });
    const result = await render(tenantId);
    expect(result.subject).toBe("Eigener Betreff Anna");
    expect(result.html).toContain("Override Anna");
    expect(result.template).toEqual({
      templateId: id,
      templateVersion: expect.any(Number),
      scope: "tenant",
    });
  });

  test("a stored body failing the sanitizer falls back to the system template", async () => {
    const tenantId = newTenant();
    const content = '<p>TENANT_BODY_MARKER</p><iframe src="https://evil.example/x"></iframe>';
    await suite.seedRow({ ...mail(WELCOME, { content }), tenantId });
    const result = await render(tenantId);
    expect(result.html).not.toContain("TENANT_BODY_MARKER");
    expect(result.html).not.toContain("<iframe");
    expect(result.html).toContain("Hallo Anna");
    expect(result.template?.scope).toBe("system");
  });
});

describe("an unsaved draft", () => {
  test("replaces body and subject of the stored template and names no template", async () => {
    const subject = "Entwurfsbetreff {{name}}";
    const result = await renderDraft(newTenant(), `<p>Entwurf ${NAME}</p>`, { subject });
    expect(result.subject).toBe("Entwurfsbetreff Anna");
    expect(result.html).toContain("Entwurf Anna");
    expect(result.html).not.toContain("Hallo Anna");
    expect(result.template).toBeUndefined();
  });

  test("renders alone for a slug without stored template", async () => {
    const slug = "mail-demo:notify:unsaved";
    const result = await renderDraft(
      newTenant(),
      "<p>Nur Entwurf</p>",
      { subject: "Neu" },
      { slug },
    );
    expect(result.subject).toBe("Neu");
    expect(result.html).toContain("Nur Entwurf");
  });

  test.each(["<p>x</p><script>alert(1)</script>", '<p onclick="alert(1)">x</p>'])(
    "%s is rejected as invalid_payload",
    async (content) => {
      const rejected = renderDraft(newTenant(), content);
      await expect(rejected).rejects.toMatchObject({ code: "invalid_payload" });
    },
  );

  test("a link whose text equals the href shows the url only once in the text part", async () => {
    const href = "https://example.com/same";
    const { text } = await renderDraft(newTenant(), `<p><a href="${href}">${href}</a></p>`);
    expect(text.split(href)).toHaveLength(2);
  });
});

describe("what a template write refuses", () => {
  const english = (content: string) =>
    mail(WELCOME, { locale: "en", content, meta: { subject: "x" } });
  const mjml = (content: string) =>
    layout("mail-layout", "default", { contentFormat: "mjml", content });

  test("an mjml layout of a tenant", async () => {
    const content = "<mjml><mj-body><mj-raw>{{{content}}}</mj-raw></mj-body></mjml>";
    const { details } = await as().error("upsertTenant", mjml(content));
    expect(JSON.stringify(details)).toContain("layout_source_system_only");
  });

  test("an mjml layout without the content slot", async () => {
    const noSlot = mjml("<mjml><mj-body></mj-body></mjml>");
    const { details } = await inSystemTenant.error("upsertSystem", noSlot);
    expect(JSON.stringify(details)).toContain("layout_missing_content_slot");
  });

  test("an unknown placeholder, which it names", async () => {
    const unknown = english('<p><span data-variable="nope"></span></p>');
    const { code, details } = await as().error("upsertTenant", unknown);
    expect(code).toBe("validation_error");
    expect(JSON.stringify(details)).toContain("nope");
  });

  test("a missing required variable in a system template and when publishing, not in a draft", async () => {
    const incomplete = english("<p>nothing</p>");
    expect((await inSystemTenant.error("upsertSystem", incomplete)).code).toBe("validation_error");

    const admin = as();
    type Draft = { id: string; validation: { missingRequired: string[] } };
    const { id, validation } = await admin.call<Draft>("upsertTenant", incomplete);
    expect(validation.missingRequired).toEqual(["name"]);
    expect((await admin.error("publish", { id })).code).toBe("validation_error");
  });
});
