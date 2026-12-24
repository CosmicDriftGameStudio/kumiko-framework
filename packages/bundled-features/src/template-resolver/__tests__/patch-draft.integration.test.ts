import { beforeAll, describe, expect, test } from "bun:test";
import { templateVariable } from "@cosmicdrift/kumiko-framework/engine";
import { createInMemoryFileProvider } from "@cosmicdrift/kumiko-framework/files";
import { userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { seedNotificationTemplates } from "../seeding.ts";
import { layout, mail, mailerFeature, mailRenderer, pdf, templateSuite } from "./template-stage.ts";

const variable = (name: string) => `<span data-variable="${name}"></span>`;
const INVOICE = { slug: "inv-mailer:notify:invoice", kind: "mail" };
const FRAME = "contract-frame";
const FREE_BODY = `<p>Hallo ${variable("name")}</p><p>Zweiter Absatz</p><p>Dritter Absatz</p>`;

const invMailer = mailerFeature("inv-mailer", {
  invoice: {
    variables: {
      invoiceNumber: templateVariable.text({ required: true }),
      positions: templateVariable.list({ label: templateVariable.text() }),
    },
    template: {
      de: {
        body:
          `<p>Rechnung ${variable("invoiceNumber")}</p><p>Summe</p><table><tbody>` +
          `<tr data-each="positions"><td><p>${variable("label")}</p></td></tr></tbody></table>`,
      },
    },
    meta: { de: { subject: "Rechnung {{invoiceNumber}}" } },
  },
});

const { stack, as, system, freshSlug, storedRow } = templateSuite({
  features: [...mailRenderer(), invMailer],
  openSlugs: [INVOICE.slug, FRAME],
  files: { storageProvider: createInMemoryFileProvider() },
});

beforeAll(async () => {
  await seedNotificationTemplates(stack.db, stack.registry);
  const content =
    "<div data-header><p>PDF_HEADER</p></div><div data-content></div>" +
    "<div data-footer><p>PDF_FOOTER</p></div>";
  await system.saveSystem(layout("pdf-layout", FRAME, { content }));
});

const NAMED = { variableSchema: { name: { type: "text", required: true } } };

async function mailDraft(status = "draft") {
  const admin = as();
  const target = { slug: freshSlug(), kind: "mail" };
  const body = { content: FREE_BODY, meta: { subject: "Hallo {{name}}" }, ...NAMED, status };
  const { id } = await admin.save(mail(target.slug, body));
  return { admin, target, id };
}

async function pdfDraft(variableSchema: object) {
  const admin = as();
  const target = { slug: freshSlug(), kind: "document-pdf" };
  const { id } = await admin.save(pdf(target.slug, { content: FREE_BODY, variableSchema }));
  const workingHtml = async () => {
    const row = await storedRow(id);
    return row.draft ?? row.content ?? "";
  };
  return { admin, target, workingHtml };
}

const regionOf = (region: string) => ({ slug: FRAME, kind: "pdf-layout", region });
const replaceBody = (...blocks: object[]) => [{ op: "replaceBody", blocks }];
const setMeta = (meta: object) => ({ op: "setMeta", meta });
const removeBlock = (blockId: string) => ({ op: "removeBlock", blockId });

const ADDRESS_FRAME = {
  type: "frame",
  xMm: 20,
  yMm: 45,
  widthMm: 85,
  heightMm: 45,
  preset: "address",
  blocks: [{ type: "paragraph", text: "Musterfirma GmbH" }],
};
const BLEED_IMAGE = { type: "image", resource: "letterhead", widthMm: 210, bleed: true };

describe("mail", () => {
  test("a system template reads as blocks, its patch becomes the tenant's draft", async () => {
    const admin = as();
    const before = await admin.blocks(INVOICE);
    expect(before).toMatchObject({
      base: { scope: "system" },
      status: "active",
      blocks: [
        { id: "b0", type: "paragraph", text: "Rechnung {{invoiceNumber}}" },
        { id: "b1" },
        { id: "b2", type: "repeat", each: "positions" },
      ],
      meta: { subject: "Rechnung {{invoiceNumber}}" },
      variablesDeclaredByFeature: true,
    });
    expect(before.allowedBlocks).toContain("button");

    await admin.patch(INVOICE, [setMeta({ subject: "Neu {{invoiceNumber}}" })]);
    const after = await admin.blocks(INVOICE);
    expect(after).toMatchObject({
      base: { scope: "tenant" },
      status: "draft",
      meta: { subject: "Neu {{invoiceNumber}}" },
    });
    expect(after.blocks).toHaveLength(3);
    const stale = { ...INVOICE, locale: "de", base: before.base, ops: [removeBlock("b1")] };
    expect(await admin.refusal("patchDraft", stale)).toBe("409 version_conflict");
  });

  test("the role User may neither read the blocks nor patch", async () => {
    const user = as(userOfNewTenant(["User"]));
    const target = { ...INVOICE, locale: "de" };
    expect(await user.refusal("documentBlocks", target)).toBe("403 access_denied");
    const patch = { ...target, base: { scope: "system", version: 1 }, ops: [removeBlock("b0")] };
    expect(await user.refusal("patchDraft", patch)).toBe("403 access_denied");
  });

  test("a logo put into an active template lands in a draft beside it", async () => {
    const { admin, target, id } = await mailDraft("active");
    const upload = { sourceFileRefId: await admin.uploadImage(), templateId: id, key: "banner" };
    await admin.call("resourceUpload", upload);
    expect((await admin.blocks(target)).resourceKeys).toContain("banner");
    const block = { type: "image", resource: "banner", alt: "Logo" };
    await admin.patch(target, [{ op: "insertBlock", after: null, block }]);

    const after = await admin.blocks(target);
    expect(after.status).toBe("draft");
    expect(after.blocks[0]).toMatchObject({ type: "image", resource: "banner" });
    const row = await storedRow(id);
    expect(row.status).toBe("active");
    expect(row.content).not.toContain("banner");
    expect(row.draft).toContain("data-resource");

    const content = `<p><img data-resource="banner"></p><p>Hallo ${variable("name")}</p>`;
    const draft = mail(target.slug, { content, meta: { subject: "Hallo {{name}}" }, ...NAMED });
    const { linkedResources: _, ...unsaved } = draft;
    const { warnings } = await admin.call<{ warnings: { code: string }[] }>("validate", unsaved);
    expect(warnings.map((warning) => warning.code)).not.toContain("resource_not_uploaded");
  });

  test("setMeta changes the subject of a draft", async () => {
    const { admin, target } = await mailDraft();
    const before = await admin.blocks(target);
    await admin.patch(target, [setMeta({ subject: "Betreff {{name}}" })]);
    const after = await admin.blocks(target);
    expect(after).toMatchObject({ status: "draft", meta: { subject: "Betreff {{name}}" } });
    expect(after.base.version).toBeGreaterThan(before.base.version);
  });

  test("a patch against an outdated version is a conflict and writes nothing", async () => {
    const { admin, target } = await mailDraft();
    const { base } = await admin.blocks(target);
    const rename = { op: "replaceText", blockId: "b1", find: "Zweiter", replace: "Geänderter" };
    await admin.patch(target, [rename]);
    const stale = { ...target, locale: "de", base, ops: [removeBlock("b2")] };
    expect(await admin.refusal("patchDraft", stale)).toBe("409 version_conflict");
    const texts = (await admin.blocks(target)).blocks.map((block) => block.text);
    expect(texts).toStrictEqual(["Hallo {{name}}", "Geänderter Absatz", "Dritter Absatz"]);
  });

  test.each([
    [
      "removing the last use of a required placeholder",
      [removeBlock("b0"), setMeta({ subject: "Fest" })],
      "400 validation_error ops:required_placeholder_removed",
    ],
    ["an unknown block", [removeBlock("b42")], "400 validation_error ops.0.blockId:unknown_block"],
    [
      "a frame",
      replaceBody(ADDRESS_FRAME),
      "400 validation_error ops.0.blocks.0.type:block_not_allowed",
    ],
    [
      "print styling",
      [{ op: "formatBlock", blockId: "b0", style: { lineHeight: 2 } }],
      "400 validation_error ops.0:print_style_not_allowed",
    ],
  ])("refused: %s", async (_name, ops, refusal) => {
    const { admin, target } = await mailDraft();
    const before = await admin.blocks(target);
    expect(await admin.patchRefusal(target, ops)).toBe(refusal);
    expect(await admin.blocks(target)).toEqual(before);
  });

  test("a removed required placeholder is named", async () => {
    const { admin, target } = await mailDraft();
    const { base } = await admin.blocks(target);
    const ops = [removeBlock("b0"), setMeta({ subject: "Fest" })];
    const error = await admin.error("patchDraft", { ...target, locale: "de", base, ops });
    expect(error.details).toMatchObject({ fields: [{ params: { names: ["name"] } }] });
  });

  test("the variables a notification declares cannot be patched", async () => {
    const ops = [{ op: "setVariable", name: "extra", definition: { type: "text" } }];
    expect(await as().patchRefusal(INVOICE, ops)).toBe(
      "400 validation_error ops.0:variables_declared_by_feature",
    );
  });
});

describe("PDF document", () => {
  const POSITIONS = {
    type: "list",
    item: { label: { type: "text" }, price: { type: "text" } },
  };

  test("replaceBody builds a letter with address frame, runs and repeat table", async () => {
    const { admin, target } = await pdfDraft({ ...NAMED.variableSchema, positions: POSITIONS });
    expect((await admin.blocks(target)).allowedBlocks).toContain("frame");
    const runs = [
      { text: "Rechnung ", bold: true },
      { text: "{{name}}", sizePt: 14 },
    ];
    const row = { cells: [{ text: "{{label}}" }, { text: "{{price}}" }] };
    const table = {
      type: "table",
      header: { cells: [{ text: "Posten" }, { text: "Preis" }] },
      rows: [],
      repeat: { each: "positions", row },
    };
    await admin.patch(target, replaceBody(ADDRESS_FRAME, { type: "paragraph", runs }, table));
    expect((await admin.blocks(target)).blocks).toMatchObject([
      { type: "frame", text: "Musterfirma GmbH" },
      { type: "paragraph" },
      { type: "repeat", each: "positions" },
    ]);
  });

  test("image size, hard breaks, rows after the repeat and divider color survive", async () => {
    const { admin, target, workingHtml } = await pdfDraft({
      positions: POSITIONS,
      name: { type: "text" },
      net: { type: "text" },
    });
    const image = { type: "image", resource: "logo", widthMm: 45, align: "right" };
    const divider = { type: "divider", color: "#ff6600", weightPt: 2 };
    const runs = [{ text: "{{label}}" }, { hardBreak: true }, { text: "Detail", sizePt: 8 }];
    const table = {
      type: "table",
      rows: [],
      repeat: { each: "positions", row: { cells: [{ runs }, { text: "{{price}}" }] } },
      rowsAfterRepeat: [{ cells: [{ text: "Netto" }, { text: "{{net}}" }] }],
    };
    await admin.patch(target, replaceBody(image, divider, table));
    const { blocks } = await admin.blocks(target);
    expect(blocks).toMatchObject([image, divider, { type: "repeat", each: "positions" }]);
    expect(await workingHtml()).toMatch(/data-each.*<br>.*Netto/s);
  });

  test("table measures, row lines and date formats stay, too much padding does not", async () => {
    const { admin, target, workingHtml } = await pdfDraft({
      due: { type: "date" },
      name: { type: "text" },
    });
    const line = { color: "#112233", weightPt: 1.5 };
    const table = {
      type: "table",
      cellPaddingMm: 2,
      widthMm: 120,
      align: "right",
      rows: [{ cells: [{ text: "a" }, { text: "b" }], lineAbove: line, lineBelow: line }],
    };
    const runs = [{ text: "Fällig {{due}}", dateStyle: "short" }];
    await admin.patch(target, replaceBody({ type: "paragraph", runs }, table));
    const html = await workingHtml();
    expect(html).toContain('<span data-variable="due" data-date-style="short"></span>');
    expect(html).toContain('data-cell-padding-mm="2"');
    expect(html).toContain('data-table-width-mm="120"');
    expect(html).toContain('data-table-align="right"');
    expect(html).toContain('data-line-above="#112233 1.5"');
    expect(html).toContain('data-line-below="#112233 1.5"');

    const padded = { type: "table", cellPaddingMm: 11, rows: [{ cells: [{ text: "a" }] }] };
    expect(await admin.patchRefusal(target, replaceBody(padded))).toBe(
      "400 validation_error ops.0.blocks.0.cellPaddingMm:too_big",
    );
  });

  test("a bleed image is refused", async () => {
    const { admin, target } = await pdfDraft({ name: { type: "text" } });
    expect(await admin.patchRefusal(target, replaceBody(BLEED_IMAGE))).toBe(
      "400 validation_error ops.0.blocks.0.bleed:bleed_not_allowed",
    );
  });
});

describe("PDF layout", () => {
  test("is edited per region, the other regions stay", async () => {
    const admin = as();
    const header = await admin.blocks(regionOf("header"));
    expect(header.blocks[0]?.text).toBe("PDF_HEADER");
    expect(header.allowedBlocks).not.toContain("frame");
    const runs = [{ text: "Musterfirma GmbH", bold: true }];
    const meta = { fontSizePt: 11, tableStyle: "lines", cornerMarks: true };
    await admin.patch(regionOf("header"), [
      ...replaceBody({ type: "paragraph", align: "center", runs }),
      setMeta(meta),
    ]);
    const after = await admin.blocks(regionOf("header"));
    expect(after).toMatchObject({ status: "draft", meta });
    expect(after.blocks[0]?.text).toBe("Musterfirma GmbH");
    expect((await admin.blocks(regionOf("footer"))).blocks[0]?.text).toBe("PDF_FOOTER");
  });

  test("takes a bleed image in its header, not in its signature", async () => {
    const admin = as();
    const meta = { foldMarks: "din-a", headerOnFirstPage: false, tableLineColor: "#cccccc" };
    await admin.patch(regionOf("header"), [...replaceBody(BLEED_IMAGE), setMeta(meta)]);
    const after = await admin.blocks(regionOf("header"));
    expect(after.blocks[0]).toMatchObject({ type: "image", resource: "letterhead", bleed: true });
    expect(after.meta).toMatchObject(meta);
    const inSignature = await admin.patchRefusal(regionOf("signature"), replaceBody(BLEED_IMAGE));
    expect(inSignature).toBe("400 validation_error ops.0.blocks.0.bleed:bleed_not_allowed");
  });

  test.each([
    [
      "a layout without region",
      { region: undefined },
      [setMeta({ tableStyle: "lines" })],
      "400 validation_error region:region_required",
    ],
    [
      "a frame in a region",
      {},
      replaceBody(ADDRESS_FRAME),
      "400 validation_error ops.0.blocks.0.type:block_not_allowed",
    ],
    [
      "a font size of 400",
      {},
      [setMeta({ fontSizePt: 400 })],
      "400 validation_error meta.fontSizePt:invalid_meta",
    ],
    [
      "a mail with a region",
      { slug: "template-1", kind: "mail" },
      [setMeta({ tableStyle: "lines" })],
      "400 validation_error region:region_not_allowed",
    ],
  ])("refused: %s", async (_name, target, ops, refusal) => {
    const admin = as();
    const { base } = await admin.blocks(regionOf("footer"));
    const patch = { ...regionOf("footer"), locale: "de", base, ops, ...target };
    expect(await admin.refusal("patchDraft", patch)).toBe(refusal);
  });
});
