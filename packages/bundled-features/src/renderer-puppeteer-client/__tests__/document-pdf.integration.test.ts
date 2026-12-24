// Stored templates and unsaved drafts on their way to the print service, as a file, a mail
// attachment, a preview and a status.

import { beforeAll, describe, expect, test } from "bun:test";
import { createEventStoreExecutor, selectMany } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature, type SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { fileRefsTable } from "@cosmicdrift/kumiko-framework/files";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import {
  createTestEnvelopeCipher,
  probeWriteHandler,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { BRANDING_QN } from "../../branding/constants.ts";
import { createBrandingFeature } from "../../branding/feature.ts";
import { createChannelEmailFeature } from "../../channel-email/feature.ts";
import { createInMemoryTransport } from "../../channel-email/types.ts";
import { createDeliveryFeature } from "../../delivery/feature.ts";
import { createDeliveryTestContext } from "../../delivery/testing.ts";
import { createRendererMailHtmlFeature } from "../../renderer-mail-html/index.ts";
import { pdf } from "../../template-resolver/__tests__/template-stage.ts";
import { seedNotificationTemplates } from "../../template-resolver/seeding.ts";
import { templateResourceEntity, templateResourcesTable } from "../../template-resolver/table.ts";
import { TemplateResolverQueries } from "../../template-resolver/web/qualified-names.ts";
import { renderedPdfsTable } from "../entity.ts";
import { AGENT_IMAGES_RESULT_KEY } from "../rasterize.ts";
import { RendererPuppeteerClientQueries } from "../web/qualified-names.ts";
import { draft, headed, PRINTED_PDF, pdfLayout, pdfSuite, RASTERIZED_PAGES } from "./pdf-stage.ts";

const ITEMS = [
  { description: "Beratung", amount: 120000 },
  { description: "Reise", amount: 4550 },
  { description: "Material", amount: 99 },
];
const INVOICE = {
  content: [
    '<h1>Rechnung <span data-variable="number"></span></h1>',
    '<table><tbody><tr data-repeat-header=""><th><p>Position</p></th><th><p>Betrag</p></th></tr>',
    '<tr data-each="items"><td><p><span data-variable="description"></span></p></td>',
    '<td><p><span data-variable="amount"></span></p></td></tr></tbody></table>',
    '<div data-page-break=""></div>',
    "<p>Zahlbar innerhalb von 14 Tagen.</p>",
  ].join(""),
  meta: {
    layoutSlug: "letterhead",
    pageFormat: "A4",
    margins: { top: 35 },
    fileName: "Rechnung-{{number}}.pdf",
    metadata: { title: "Rechnung {{number}}" },
  },
  variableSchema: {
    number: { type: "text" },
    items: { type: "list", item: { description: { type: "text" }, amount: { type: "money" } } },
  },
};

const mailer = defineFeature("invoice-mail", (r) => {
  r.requires({ features: ["delivery"] });
  r.notification({
    name: "invoice",
    variables: {},
    localizedTemplate: () => ({
      de: {
        body: "<p>Rechnung</p>",
        meta: { subject: "Rechnung", category: "transactional" as const },
      },
    }),
  });
  r.writeHandler(
    probeWriteHandler("send", z.object({ number: z.string() }), async (ctx, { number }) => {
      if (!ctx.notify) throw new Error("notify is not wired");
      const attachment = {
        kind: "rendered-pdf",
        templateSlug: "invoice",
        variables: { number, items: ITEMS },
        fileName: `Rechnung-${number}.pdf`,
        locale: "de",
      };
      await ctx.notify("invoice-mail:notify:invoice", {
        route: { email: "customer@example.com" },
        data: { attachments: [attachment] },
      });
    }),
  );
});

const transport = createInMemoryTransport();
const asTenantAdmin = { access: { roles: ["TenantAdmin"] } };
const suite = pdfSuite({
  tenantEditable: [
    { kind: "document-pdf", slug: "invoice", ...asTenantAdmin },
    { kind: "pdf-layout", slug: "own-default", ...asTenantAdmin },
  ],
  features: [
    createBrandingFeature(),
    createRendererMailHtmlFeature(),
    createDeliveryFeature(),
    createChannelEmailFeature({ transport, resolveEmail: async () => "unused@test.local" }),
    mailer,
  ],
  jobs: { consumerLane: "worker" },
  extraContext: (deps) =>
    createDeliveryTestContext(deps, { addressCipher: createTestEnvelopeCipher() }),
});
const { stack, service, print, printedDraft } = suite;
const admin = userOfNewTenant();
let invoiceTemplateId: string;

beforeAll(async () => {
  await seedNotificationTemplates(stack.db, stack.registry);
  invoiceTemplateId = (await suite.saveSystem(pdf("invoice", INVOICE))).id;
});

describe("printing a stored template", () => {
  test("prints template and layout and stores the PDF with where it came from", async () => {
    const printed = await print("invoice", { number: "R-1", items: ITEMS }, admin);

    const { kind, html, options } = service.takePrint();
    expect(kind).toBe("document-pdf");
    expect(html).toContain("<title>Rechnung R-1</title>");
    expect(html).toMatch(
      /<thead><tr>\s*<th><p>Position<\/p><\/th><th><p>Betrag<\/p><\/th><\/tr><\/thead>/,
    );
    const rows = ["Beratung", "Reise", "Material", "1.200,00", "45,50", "0,99"];
    for (const text of [...rows, "data-page-break"]) expect(html).toContain(text);
    expect(html).not.toContain("https://");
    expect(options).toMatchObject({
      displayHeaderFooter: true,
      format: "A4",
      marginMm: { top: 35 },
    });
    expect(options.headerTemplate).toContain("data:image/png;base64,");
    expect(options.headerTemplate).toContain("Briefkopf Test GmbH");
    expect(options.footerTemplate).toContain('class="pageNumber"');
    expect(options.footerTemplate).toContain('class="totalPages"');

    expect(printed).toMatchObject({ fileName: "Rechnung-R-1.pdf", pageCount: 2 });
    const [file] = await selectMany<{ storageKey: string }>(stack.db, fileRefsTable, {
      id: printed.fileRefId,
    });
    expect(file).toMatchObject({ mimeType: "application/pdf", tenantId: admin.tenantId });
    expect(Buffer.from(await suite.storage.read(file?.storageKey ?? ""))).toEqual(PRINTED_PDF);
    const records = await selectMany(stack.db, renderedPdfsTable, { id: printed.renderedPdfId });
    expect(records).toMatchObject([
      {
        templateSlug: "invoice",
        templateId: invoiceTemplateId,
        templateVersion: 1,
        templateScope: "system",
        layoutId: suite.letterhead.id,
        layoutVersion: 1,
        fileRefId: printed.fileRefId,
      },
    ]);
  });

  const unsafeLink = '<a href="javascript:alert(1)">x</a>';
  const unsafeLayout = headed("TENANT_MARKER").replace("<p>", `${unsafeLink}<p>`);
  const unsafeBody = '<p>TENANT_MARKER</p><iframe src="https://evil.example/x"></iframe>';
  test.each<[string, Record<string, unknown>]>([
    ["layout", pdfLayout("letterhead", unsafeLayout)],
    ["body", pdf("invoice", { ...INVOICE, content: unsafeBody })],
  ])("a tenant's %s that fails the sanitizer gives way to the system's", async (_part, own) => {
    const tenantAdmin = userOfNewTenant();
    const { tenantId } = tenantAdmin;
    const stored = await createEventStoreExecutor(templateResourcesTable, templateResourceEntity, {
      entityName: "template-resource",
    }).create(
      {
        ...own,
        tenantId,
        variableSchema: "{}",
        linkedResources: "{}",
        meta: JSON.stringify(own["meta"]),
        scope: "tenant",
        parentTemplateId: null,
        status: "active",
      },
      tenantAdmin,
      createTenantDb({
        db: stack.db,
        tenantId,
        mode: "system",
        reason: "test stores a template the write handlers refuse",
      }),
    );
    expect(stored.isSuccess).toBe(true);

    await print("invoice", { number: "R-2", items: ITEMS }, tenantAdmin);

    const { html, options } = service.takePrint();
    const everything = `${html}${options.headerTemplate}`;
    for (const unsafe of ["TENANT_MARKER", "javascript:", "<iframe"]) {
      expect(everything).not.toContain(unsafe);
    }
    expect(html).toContain("Zahlbar innerhalb von 14 Tagen.");
    expect(options.headerTemplate).toContain("Briefkopf Test GmbH");
  });

  test("a variable value with an external image url is escaped and loads nothing", async () => {
    const description = '<img src="https://evil.example/x.png">';
    await print("invoice", { number: "R-3", items: [{ description, amount: 100 }] }, admin);

    const { html } = service.takePrint();
    expect(html).toContain("&lt;img src=");
    expect(html).not.toContain('<img src="https://evil.example');
    expect(html).not.toMatch(/<img[^>]+https:\/\//);
  });

  test("the PDF of a mail is printed in the send job and arrives as an attachment", async () => {
    await stack.http.writeOk("invoice-mail:write:send", { number: "R-1" }, admin);
    expect(service.requests).toEqual([]);

    await stack.drainJobs();

    expect(service.takePrint().html).toContain("Rechnung R-1");
    const [mail] = transport.sent;
    const attached = mail?.attachments?.find(({ kind }) => kind === "rendered-pdf");
    expect(attached).toMatchObject({
      fileName: "Rechnung-R-1.pdf",
      contentType: "application/pdf",
    });
    expect(Buffer.from(attached?.content ?? [])).toEqual(PRINTED_PDF);
  });
});

test("without the print service it answers 503, stores nothing, names no address", async () => {
  const status = () => stack.http.queryOk(RendererPuppeteerClientQueries.status, {}, admin);
  expect(await status()).toEqual({ available: true });
  const storedPdfs = async () => (await selectMany(stack.db, renderedPdfsTable, {})).length;
  const before = await storedPdfs();

  await suite.withServiceDown(async (address) => {
    const invoice = { number: "R-4", items: ITEMS };
    const refused = [
      await suite.printError("invoice", invoice, admin),
      await stack.http.queryErr(RendererPuppeteerClientQueries.previewPdf, draft(), admin),
    ];
    for (const error of refused) {
      expect(error).toMatchObject({ code: "puppeteer_unavailable", httpStatus: 503 });
    }
    const down = await status();
    expect(down).toMatchObject({ available: false, error: "puppeteer_unavailable" });

    const answers = JSON.stringify([...refused, down]);
    expect(answers).not.toContain(address);
    expect(answers).not.toContain("ECONNREFUSED");
  });
  expect(await storedPdfs()).toBe(before);
});

describe("the PDF of an unsaved draft", () => {
  test("has the draft and its sample values, not the stored template", async () => {
    const preview = await suite.previewPdf();

    const { html, options } = service.takePrint();
    expect(html).toContain("ENTWURF R-77");
    expect(html).not.toContain("Zahlbar innerhalb von 14 Tagen");
    expect(options.headerTemplate).toContain("Briefkopf Test GmbH");
    expect(options).toMatchObject({ printBackground: true, displayHeaderFooter: true });
    expect(options.landscape).toBeUndefined();
    const { pdfBase64, durationMs, ...rest } = preview;
    expect(rest).toEqual({
      fileName: "Entwurf-R-77.pdf",
      pageCount: 2,
      sizeBytes: PRINTED_PDF.byteLength,
    });
    expect(Buffer.from(pdfBase64, "base64")).toEqual(PRINTED_PDF);
    expect(durationMs).toBeGreaterThanOrEqual(0);
  });

  test("takes orientation, background and header/footer from its meta", async () => {
    const { options } = await printedDraft({
      meta: {
        layoutSlug: "letterhead",
        orientation: "landscape",
        printBackground: false,
        layoutHeaderFooter: false,
      },
    });
    expect(options).toMatchObject({
      landscape: true,
      printBackground: false,
      displayHeaderFooter: false,
    });
    expect(options.headerTemplate).toBeUndefined();
    expect(options.footerTemplate).toBeUndefined();
  });

  test("a layout that is itself only a draft is printed", async () => {
    const tenantAdmin = userOfNewTenant();
    const ownLayout = pdfLayout("own-default", headed("Briefkopf im Entwurf"));
    await suite.saveOwn({ ...ownLayout, status: "draft" }, tenantAdmin);

    const { options } = await printedDraft({ meta: { layoutSlug: "own-default" } }, tenantAdmin);
    expect(options.headerTemplate).toContain("Briefkopf im Entwurf");
  });

  const PHOTO = '<p><img data-resource="photo" alt="Foto"></p>';
  const SAVED = { meta: { layoutSlug: "letterhead" } };

  test("an image linked only by the caller's own draft row is printed", async () => {
    const tenantAdmin = userOfNewTenant();
    const { id } = await suite.saveOwn(pdf("invoice", SAVED), tenantAdmin);
    await suite.linkImage(id, "photo", tenantAdmin);

    const { html } = await printedDraft({ content: PHOTO }, tenantAdmin);
    expect(html).toContain("data:image/png;base64,");
  });

  test("a SystemAdmin prints an image linked only by the system row", async () => {
    const { id } = await suite.saveSystem(pdf("system-draft", SAVED));
    await suite.linkImage(id, "photo");

    const { html } = await printedDraft(
      { slug: "system-draft", content: PHOTO },
      TestUsers.systemAdmin,
    );
    expect(html).toContain("data:image/png;base64,");
  });

  test("data-align reaches the printed html with its print css", async () => {
    const { html } = await printedDraft({ content: '<p data-align="center">Mitte</p>' });
    expect(html).toContain('<p data-align="center">Mitte</p>');
    expect(html).toContain("[data-align=center]{text-align:center}");
  });

  const stages = (current: string) => ({
    content: [
      '<div data-steps="stage"><span data-step="ordered">Bestellt</span>',
      '<span data-step="shipped">Versandt</span>',
      '<span data-step="delivered">Zugestellt</span></div>',
    ].join(""),
    variableSchema: { stage: { type: "text", example: current } },
  });
  const barsIn = (html: string) =>
    [...html.matchAll(/border-radius:2px;background-color:(#\w+)/g)].map(([, color]) => color);

  test("a steps block is a table with the stages up to the sample value filled", async () => {
    const { html } = await printedDraft(stages("shipped"));
    expect(html).toContain('<table role="presentation"');
    expect(barsIn(html)).toStrictEqual(["#1f5468", "#1f5468", "#ECEDEA"]);
    expect(html).toMatch(/font-weight:600">Versandt/);
    expect(html).not.toContain("stepIs");
  });

  test("a steps block has the branding accent colour of the tenant", async () => {
    const tenantAdmin = userOfNewTenant();
    await suite.configure(BRANDING_QN.accentColor, "#ab12cd", tenantAdmin);

    const { html } = await printedDraft(stages("ordered"), tenantAdmin);
    expect(barsIn(html)).toStrictEqual(["#ab12cd", "#ECEDEA", "#ECEDEA"]);
    expect(html).not.toContain("background-color:#1f5468");
  });

  const { previewPdf, previewPng } = RendererPuppeteerClientQueries;
  const forbidden = { httpStatus: 403 };
  const invalid = { code: "validation_error" };
  const script = { content: "<p>x</p><script>alert(1)</script>" };
  test.each<[string, string, Record<string, unknown>, SessionUser, object]>([
    ["a PDF for a user without an admin role", previewPdf, {}, TestUsers.user, forbidden],
    ["page images for a user without an admin role", previewPng, {}, TestUsers.user, forbidden],
    ["content that breaks the document rules", previewPdf, script, admin, invalid],
    ["an invalid meta", previewPdf, { meta: { orientation: "diagonal" } }, admin, invalid],
  ])("%s is refused and nothing is printed", async (_case, query, changes, user, refusal) => {
    expect(await stack.http.queryErr(query, draft(changes), user)).toMatchObject(refusal);
    expect(service.requests).toEqual([]);
  });

  test("as page images it is printed, rasterized and returned as agentImages", async () => {
    type PngPreview = { fileName: string; pageCount: number; pages: object[] };
    const preview = await stack.http.queryOk<PngPreview>(previewPng, draft(), admin);

    expect(service.takePrint().html).toContain("ENTWURF R-77");
    expect(service.rasterized).toEqual([PRINTED_PDF]);
    expect(preview).toMatchObject({
      fileName: "Entwurf-R-77.pdf",
      pageCount: 2,
      [AGENT_IMAGES_RESULT_KEY]: RASTERIZED_PAGES.map(({ mimeType, data }) => ({ mimeType, data })),
    });
    expect(preview.pages).toEqual(
      RASTERIZED_PAGES.map(({ widthPx, heightPx }) => ({ widthPx, heightPx })),
    );
  });
});

type DocumentPreview = {
  kind: string;
  html: string;
  sampleValues: Record<string, unknown>;
  checks: { code: string }[];
  layout: { slug: string; regions: { header: string; footer: string } } | null;
};
const previewHtml = (changes: Record<string, unknown> = {}, user: SessionUser = admin) =>
  stack.http.queryOk<DocumentPreview>(
    TemplateResolverQueries.preview,
    { slug: "invoice", kind: "document-pdf", locale: "de", ...changes },
    user,
  );

describe("the html preview", () => {
  test("shows placeholders and layout regions even while the print service is down", async () => {
    const preview = await suite.withServiceDown(() => previewHtml());

    expect(preview).toMatchObject({
      kind: "document-pdf",
      sampleValues: { number: "[number]" },
      layout: { slug: "letterhead" },
    });
    expect(preview.html).toContain("Rechnung [number]");
    expect(preview.html).not.toContain("data-variable");
    expect(preview.layout?.regions.header).toContain("Briefkopf Test GmbH");
    expect(preview.layout?.regions.footer).toContain("Seite");
    expect(preview.layout?.regions.footer).not.toContain("data-variable");
    expect(preview.checks.map(({ code }) => code)).toEqual(
      expect.arrayContaining(["resources_resolved", "required_placeholders"]),
    );
    await previewHtml();
    expect(service.requests).toEqual([]);
  });

  test("shows an unsaved draft with its declared examples and stores nothing", async () => {
    const { content, variableSchema } = draft();
    const meta = { layoutSlug: "letterhead", pageFormat: "A4" };
    const preview = await previewHtml({ content, variableSchema, meta });

    expect(preview.html).toContain("ENTWURF R-77");
    expect(preview.layout?.regions.header).toContain("Briefkopf Test GmbH");
    expect(service.requests).toEqual([]);
    expect((await previewHtml()).html).toContain("Rechnung [number]");
  });

  test("shows a layout that is only a draft for a draft, not for the stored template", async () => {
    const tenantAdmin = userOfNewTenant();
    const meta = { layoutSlug: "own-default" };
    const ownLayout = pdfLayout("own-default", headed("DRAFT_ONLY_LETTERHEAD"));
    await suite.saveOwn({ ...ownLayout, status: "draft" }, tenantAdmin);
    const ownInvoice = pdf("invoice", { content: "<p>Gespeichert</p>", meta, status: "active" });
    await suite.saveOwn(ownInvoice, tenantAdmin);

    const stored = await previewHtml({}, tenantAdmin);
    expect(stored.html).toContain("Gespeichert");
    expect(stored.layout?.regions.header ?? "").not.toContain("DRAFT_ONLY_LETTERHEAD");

    const changes = { content: "<p>Entwurf</p>", meta, variableSchema: {} };
    const edited = await previewHtml(changes, tenantAdmin);
    expect(edited.layout?.regions.header).toContain("DRAFT_ONLY_LETTERHEAD");
  });
});

describe("images of a record", () => {
  const embeddedImages = (html: string) =>
    html.match(/<img src="data:image\/png;base64,[^"]+"/g) ?? [];

  beforeAll(() =>
    suite.saveSystem(
      pdf("photo-sheet", {
        content: '<p data-if="photos">Fotos vorhanden</p><div data-images="photos"></div>',
        meta: { layoutSlug: "letterhead", pageFormat: "A4" },
        variableSchema: { photos: { type: "images" } },
      }),
    ),
  );

  /** Only the first of them is an image of the admin's tenant. */
  const mixedIds = async () => [
    await suite.upload(admin),
    await suite.upload(userOfNewTenant()),
    await suite.upload(admin, Buffer.from("not an image"), {
      name: "note.txt",
      type: "text/plain",
    }),
    "not-a-uuid",
  ];

  test("only the tenant's images are embedded, a condition on them shows its block", async () => {
    const photos = await mixedIds();
    await print("photo-sheet", { photos }, admin);

    const { html } = service.takePrint();
    expect(embeddedImages(html)).toHaveLength(1);
    expect(html).toContain('class="kumiko-doc-images"');
    expect(html).toContain("Fotos vorhanden");
    for (const id of photos) expect(html).not.toContain(id);

    await print("photo-sheet", { photos: [] }, admin);
    expect(service.takePrint().html).not.toContain("Fotos vorhanden");
  });

  test("ids and caption objects mix, one captioned figure per image", async () => {
    const plain = await suite.upload(admin);
    const captioned = { fileRefId: await suite.upload(admin), caption: "Küche" };
    await print("photo-sheet", { photos: [plain, captioned, captioned] }, admin);

    const { html } = service.takePrint();
    expect(embeddedImages(html)).toHaveLength(2);
    expect(html.match(/<figure class="kumiko-doc-image">/g)).toHaveLength(1);
    expect(html).toContain("<figcaption>Küche</figcaption>");
  });

  test("both previews show a placeholder and read no file", async () => {
    const photos = await mixedIds();
    const preview = await previewHtml({ slug: "photo-sheet", variables: { photos } });
    const printed = await printedDraft({
      content: '<div data-images="photos"></div>',
      variableSchema: { photos: { type: "images" } },
    });

    for (const { html } of [preview, printed]) {
      expect(html).toContain("kumiko-doc-image-placeholder");
      expect(html).not.toContain("data:image");
    }
    for (const id of photos) expect(preview.html).not.toContain(id);
  });
});
