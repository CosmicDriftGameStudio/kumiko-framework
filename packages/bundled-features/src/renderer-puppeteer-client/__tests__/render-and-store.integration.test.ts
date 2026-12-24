// The print service is called before the handler's transaction: a slow service must not hold pool
// connections, and a failed or rolled-back write must leave neither rows nor bytes behind.

import { beforeAll, describe, expect, test } from "bun:test";
import { asRawClient, buildEntityTable, selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createTextField,
  defineFeature,
  defineWriteHandler,
  type HandlerContext,
  type WriteResult,
} from "@cosmicdrift/kumiko-framework/engine";
import { UnprocessableError, writeFailure } from "@cosmicdrift/kumiko-framework/errors";
import {
  probeWriteHandler,
  seedRowViaEventStore,
  subjectKeysForEachTest,
  userOfNewTenant,
  waitFor,
} from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { userDataRightsFeatures } from "../../__tests__/feature-bundles.ts";
import { createDocumentDraftFeature } from "../../document-draft/feature.ts";
import { DocumentDraftHandlers, DocumentDraftQueries } from "../../document-draft/web/constants.ts";
import { pdf } from "../../template-resolver/__tests__/template-stage.ts";
import { renderedPdfsTable } from "../entity.ts";
import {
  type RenderedPdfUpload,
  renderPdfBytes,
  renderPdfsBeforeTransaction,
  storeRenderedPdf,
} from "../render-and-store.ts";
import {
  headed,
  PRINTED_PDF,
  pdfLayout,
  pdfSuite,
  REFUSED,
  renderGerman,
  type StoredPdf,
} from "./pdf-stage.ts";

const POOL_MAX = 2;
const note = (number: string) => ({ slug: "note", locale: "de", variables: { number } });
const oneNumber = z.object({ number: z.string() });
const numberList = z.object({ numbers: z.array(z.string()) });
const access = { roles: ["TenantAdmin"] };

async function storeAll(
  ctx: HandlerContext,
  uploads: readonly RenderedPdfUpload[],
): Promise<WriteResult<{ fileNames: string[] }>> {
  const fileNames: string[] = [];
  for (const upload of uploads) {
    const stored = await storeRenderedPdf(ctx, upload);
    if (!stored.isSuccess) return stored;
    fileNames.push(stored.data.fileName);
  }
  return { isSuccess: true, data: { fileNames } };
}

const noteHost = defineFeature("notes", (r) => {
  r.writeHandler(
    defineWriteHandler({
      name: "print-then-fail",
      schema: oneNumber,
      access,
      beforeTransaction: (event, ctx) => renderGerman(ctx, note(event.payload.number)),
      handler: async (event, ctx) => {
        const stored = await storeRenderedPdf(ctx, event.prepared);
        return stored.isSuccess ? writeFailure(new UnprocessableError("forced_rollback")) : stored;
      },
    }),
  );
  r.writeHandler(
    defineWriteHandler({
      name: "print-invalid-row",
      schema: oneNumber,
      access,
      beforeTransaction: (event, ctx) => renderGerman(ctx, note(event.payload.number)),
      // A non-integer page count makes the rendered-pdf row insert fail after the bytes are stored.
      handler: (event, ctx) => storeRenderedPdf(ctx, { ...event.prepared, pageCount: 1.5 }),
    }),
  );
  r.writeHandler(
    defineWriteHandler({
      name: "print-all",
      schema: numberList,
      access,
      beforeTransaction: (event, ctx) =>
        renderPdfsBeforeTransaction(ctx, event.payload.numbers.map(note)),
      handler: (event, ctx) => storeAll(ctx, event.prepared),
    }),
  );
  r.writeHandler(
    defineWriteHandler({
      name: "print-all-then-fail",
      schema: numberList,
      access,
      beforeTransaction: (event, ctx) =>
        renderPdfsBeforeTransaction(ctx, event.payload.numbers.map(note)),
      handler: async (event, ctx) => {
        const stored = await storeAll(ctx, event.prepared);
        return stored.isSuccess ? writeFailure(new UnprocessableError("forced_rollback")) : stored;
      },
    }),
  );
  r.writeHandler(
    defineWriteHandler({
      name: "render-only",
      schema: oneNumber,
      access,
      beforeTransaction: (event, ctx) => renderPdfBytes(ctx, note(event.payload.number)),
      handler: async ({ prepared: { fileName, pdfBytes } }) => ({
        isSuccess: true as const,
        data: { fileName, pdfBase64: Buffer.from(pdfBytes).toString("base64") },
      }),
    }),
  );
  r.writeHandler(probeWriteHandler("ping", z.object({}), async () => ({})));
});

const lease = createEntity({
  name: "lease",
  table: "render_draft_test_leases",
  fields: {
    name: createTextField({ required: true, personal: false, reason: "technical_reference" }),
  },
});
const leaseHost = defineFeature("lease-host", (r) => {
  r.entity(lease);
});

const { stack, service, print, printError, storedBy, ...suite } = pdfSuite({
  dbPoolMax: POOL_MAX,
  tenantEditable: [{ kind: "document-pdf", slug: "agreement", access, variants: true }],
  features: [
    ...userDataRightsFeatures(),
    createDocumentDraftFeature({ subjectTypes: [lease.name] }),
    leaseHost,
    noteHost,
  ],
});
const NOTHING = { pdfs: 0, files: 0, blobs: 0 };
const stored = (count: number) => ({ pdfs: count, files: count, blobs: count });

beforeAll(() =>
  suite.saveSystem(
    pdf("note", {
      content: '<h1>Notiz <span data-variable="number"></span></h1>',
      meta: { pageFormat: "A4", fileName: "Notiz-{{number}}.pdf" },
      variableSchema: { number: { type: "text" } },
    }),
  ),
);

async function connectionsIdleInTransaction(): Promise<number> {
  const rows = await asRawClient(stack.db).unsafe<{ count: string }>(
    `select count(*) as count from pg_stat_activity
       where datname = current_database() and state like 'idle in transaction%'`,
  );
  return Number(rows[0]?.count ?? "-1");
}

describe("one PDF", () => {
  test("a slow print service holds no connection: more prints than slots reach it", async () => {
    const admin = userOfNewTenant();
    service.hold();
    const numbers = ["P-1", "P-2", "P-3"];
    expect(numbers.length).toBeGreaterThan(POOL_MAX);
    const prints = Promise.all(numbers.map((number) => print("note", { number }, admin)));
    await waitFor(() => service.requests.length === numbers.length);

    expect(await connectionsIdleInTransaction()).toBe(0);
    await stack.http.writeOk("notes:write:ping", {}, admin);

    service.release();
    expect((await prints).map(({ fileName }) => fileName)).toEqual([
      "Notiz-P-1.pdf",
      "Notiz-P-2.pdf",
      "Notiz-P-3.pdf",
    ]);
    expect(await storedBy(admin)).toEqual(stored(3));
  });

  test("keepPdfBytes hands the printed bytes to the handler next to the stored file", async () => {
    const admin = userOfNewTenant();
    const printed: StoredPdf = await print("note", { number: "K-1" }, admin, {
      keepPdfBytes: true,
    });
    expect(printed.pdfBytesBase64).toBe(PRINTED_PDF.toString("base64"));
    const rows = await selectMany(stack.db, renderedPdfsTable, { tenantId: admin.tenantId });
    expect(rows).toMatchObject([{ fileRefId: printed.fileRefId }]);
    expect(await storedBy(admin)).toEqual(stored(1));
  });

  test("a print service answering 503 is puppeteer_unavailable and stores nothing", async () => {
    const admin = userOfNewTenant();
    service.answerUnavailable();
    expect(await printError("note", { number: "F-1" }, admin)).toMatchObject({
      code: "puppeteer_unavailable",
      httpStatus: 503,
    });
    expect(service.requests).toHaveLength(1);
    expect(await storedBy(admin)).toEqual(NOTHING);
  });

  test.each([
    [
      "a write that fails after storing",
      "print-then-fail",
      { details: { reason: "forced_rollback" } },
    ],
    ["a PDF row that fails to insert", "print-invalid-row", { code: "internal_error" }],
  ])("%s leaves no rows and no bytes", async (_case, handler, refusal) => {
    const admin = userOfNewTenant();
    const error = await stack.http.writeErr(`notes:write:${handler}`, { number: "X-1" }, admin);
    expect(error).toMatchObject(refusal);
    expect(service.requests).toHaveLength(1);
    expect(await storedBy(admin)).toEqual(NOTHING);
  });

  test("renderPdfBytes returns the printed bytes and writes no row and no file", async () => {
    const admin = userOfNewTenant();
    expect(await stack.http.writeOk("notes:write:render-only", { number: "R-1" }, admin)).toEqual({
      fileName: "Notiz-R-1.pdf",
      pdfBase64: PRINTED_PDF.toString("base64"),
    });
    expect(await storedBy(admin)).toEqual(NOTHING);
  });
});

describe("a batch of PDFs", () => {
  const PRINT_ALL = "notes:write:print-all";

  test("prints at most two at a time and keeps the input order", async () => {
    const admin = userOfNewTenant();
    service.hold();
    const batch = stack.http.writeOk(PRINT_ALL, { numbers: ["B-1", "B-2", "B-3"] }, admin);
    await waitFor(() => service.requests.length === 2);
    await stack.http.writeOk("notes:write:ping", {}, admin);
    expect(service.requests).toHaveLength(2);

    service.release();
    await waitFor(() => service.requests.length === 3);
    service.release();

    expect(await batch).toEqual({ fileNames: ["Notiz-B-1.pdf", "Notiz-B-2.pdf", "Notiz-B-3.pdf"] });
    expect(await storedBy(admin)).toEqual(stored(3));
  });

  test("a refused document removes the files the batch already uploaded", async () => {
    const admin = userOfNewTenant();
    const numbers = ["R-1", "R-2", REFUSED, "R-4"];
    expect(await stack.http.writeErr(PRINT_ALL, { numbers }, admin)).toMatchObject({
      httpStatus: 422,
      details: { reason: "rendered_pdf_invalid_request" },
    });
    expect(service.requests.length).toBeGreaterThan(2);
    expect(await storedBy(admin)).toEqual(NOTHING);
  });

  test("a write that fails after storing the batch leaves no rows and no bytes", async () => {
    const admin = userOfNewTenant();
    const numbers = ["X-1", "X-2"];
    const error = await stack.http.writeErr(`${PRINT_ALL}-then-fail`, { numbers }, admin);
    expect(error.details).toEqual({ reason: "forced_rollback" });
    expect(service.requests).toHaveLength(2);
    expect(await storedBy(admin)).toEqual(NOTHING);
  });

  test("an empty batch prints nothing", async () => {
    const answer = await stack.http.writeOk(PRINT_ALL, { numbers: [] }, userOfNewTenant());
    expect(answer).toEqual({ fileNames: [] });
    expect(service.requests).toEqual([]);
  });
});

describe("a variant of a template", () => {
  const owner = userOfNewTenant();
  const agreement = (slug: string, more: object = {}) =>
    pdf(slug, {
      content: '<p>Hallo <span data-variable="name"></span></p>',
      variableSchema: { name: { type: "text" } },
      ...more,
    });
  const variantOf = (base: string) => ({ meta: { variantOf: base } });

  beforeAll(async () => {
    await suite.saveSystem(agreement("agreement"));
    await suite.saveSystem(agreement("agreement:long", variantOf("agreement")));
    await suite.saveSystem(agreement("other-agreement:short", variantOf("other-agreement")));
    const own = agreement("agreement:short", { ...variantOf("agreement"), status: "active" });
    await suite.saveOwn(own, owner);
  });

  test.each([undefined, "agreement:short", "agreement:long"])("%s is printed", async (variant) => {
    const { renderedPdfId } = await print("agreement", { name: "Anna" }, owner, { variant });
    const [row] = await selectMany(stack.db, renderedPdfsTable, { id: renderedPdfId });
    expect(row).toMatchObject({ templateSlug: variant ?? "agreement" });
  });

  test.each([
    ["of another base", "other-agreement:short", owner],
    ["nobody stored", "agreement:missing", owner],
    ["that is the base itself", "agreement", owner],
    ["of another tenant", "agreement:short", userOfNewTenant()],
  ])("one %s is unknown", async (_case, variant, admin) => {
    const before = await storedBy(admin);
    const error = await printError("agreement", { name: "Anna" }, admin, { variant });
    expect(error.httpStatus).toBe(422);
    expect(error.details).toEqual({ reason: "template_variant_unknown" });
    expect(service.requests).toEqual([]);
    expect(await storedBy(admin)).toEqual(before);
  });
});

describe("finalizing a document draft", () => {
  subjectKeysForEachTest();

  test("prints the edited body with the layout of the template and stores the PDF", async () => {
    const admin = userOfNewTenant();
    const subjectId = crypto.randomUUID();
    const leaseRow = { id: subjectId, tenantId: admin.tenantId, name: "Lease" };
    await seedRowViaEventStore(stack.db, buildEntityTable(lease), leaseRow);
    await suite.saveSystem(pdfLayout("draft-layout", headed("Kopfzeile des Layouts")));
    await suite.saveSystem(
      pdf("lease-contract", {
        content: '<p>Mietvertrag fuer <span data-variable="partyName"></span></p><p>Ende</p>',
        variableSchema: { partyName: { type: "text" } },
        meta: { layoutSlug: "draft-layout" },
      }),
    );

    type Draft = { id: string; version: number };
    const { id, version } = await stack.http.writeOk<Draft>(
      DocumentDraftHandlers.create,
      {
        subjectType: lease.name,
        subjectId,
        templateSlug: "lease-contract",
        variables: { partyName: "Anna Beispiel" },
      },
      admin,
    );
    const clause = { type: "paragraph", text: "Haustiere sind erlaubt." };
    const ops = [{ op: "insertBlock", after: "b0", block: clause }];
    const patch = { id, base: version, ops };
    const patched = await stack.http.writeOk<Draft>(DocumentDraftHandlers.patch, patch, admin);
    const { fileRefId } = await stack.http.writeOk<{ fileRefId: string }>(
      DocumentDraftHandlers.finalize,
      { id, base: patched.version },
      admin,
    );

    const { html, options } = service.takePrint();
    expect(html).toContain("Haustiere sind erlaubt.");
    expect(html).toContain("Anna Beispiel");
    expect(options.headerTemplate).toContain("Kopfzeile des Layouts");
    const rows = await selectMany(stack.db, renderedPdfsTable, { tenantId: admin.tenantId });
    expect(rows).toMatchObject([{ fileRefId }]);
    expect(await stack.http.queryOk(DocumentDraftQueries.blocks, { id }, admin)).toMatchObject({
      status: "finalized",
      fileRefId,
    });
  });
});
