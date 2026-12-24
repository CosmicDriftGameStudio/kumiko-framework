import { afterAll, afterEach, beforeAll } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  type BeforeTransactionContext,
  defineFeature,
  defineWriteHandler,
  type FeatureDefinition,
  type SessionUser,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  createFilesFeature,
  createInMemoryFileProvider,
  fileRefsTable,
} from "@cosmicdrift/kumiko-framework/files";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import {
  buildMultipartBody,
  freeLoopbackPort,
  patchFileInstanceofForBunTest,
  setupTestStackForSuite,
  userOfNewTenant,
  withEnv,
  withEnvForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStackOptions } from "@cosmicdrift/kumiko-testing/stack";
import { PDFDocument } from "pdf-lib";
import * as z from "zod";
import { identityFeatures } from "../../__tests__/feature-bundles.ts";
import { createConfigAccessorFactory } from "../../config/feature.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { createRendererFoundationFeature } from "../../renderer-foundation/feature.ts";
import { layout, PNG_BASE64 } from "../../template-resolver/__tests__/template-stage.ts";
import {
  createTemplateResolverFeature,
  type TemplateResolverOptions,
} from "../../template-resolver/feature.ts";
import { TemplateResolverHandlers } from "../../template-resolver/web/qualified-names.ts";
import { renderedPdfsTable } from "../entity.ts";
import { createRendererPuppeteerClientFeature } from "../feature.ts";
import { renderPdfBeforeTransaction, storeRenderedPdf } from "../render-and-store.ts";
import { RendererPuppeteerClientQueries } from "../web/qualified-names.ts";

type Row = Record<string, unknown>;

type PrintRequest = {
  readonly kind: string;
  readonly html: string;
  readonly options: {
    readonly format?: string;
    readonly displayHeaderFooter?: boolean;
    readonly landscape?: boolean;
    readonly printBackground?: boolean;
    readonly headerTemplate?: string;
    readonly footerTemplate?: string;
    readonly pageRanges?: string;
    readonly marginMm?: { readonly top: number; readonly bottom: number; readonly left: number };
  };
};

export type PdfPreview = {
  fileName: string;
  pdfBase64: string;
  pageCount: number;
  sizeBytes: number;
  durationMs: number;
};

export type StoredPdf = {
  renderedPdfId: string;
  fileRefId: string;
  fileName: string;
  pageCount: number;
  pdfBytesBase64?: string;
};

const SERVICE_TOKEN = "fake-print-service-token";

// Two pages pdf-lib can load: fold marks and a header skipping page 1 make the client open it.
export const PRINTED_PDF = await (async () => {
  const doc = await PDFDocument.create();
  doc.addPage();
  doc.addPage();
  return Buffer.from(await doc.save({ useObjectStreams: false }));
})();
export const RASTERIZED_PAGES = [1, 2].map((widthPx) => ({
  mimeType: "image/png",
  data: PNG_BASE64,
  widthPx,
  heightPx: 1,
}));
/** A document whose text contains it is refused by the print service. */
export const REFUSED = "REFUSED-BY-SERVICE";

/** Stands in for the Chromium service, records what it is asked to print. */
function startPrintService() {
  const requests: PrintRequest[] = [];
  const rasterized: Buffer[] = [];
  const held: (() => void)[] = [];
  let mode: "answers" | "holds" | "unavailable" = "answers";

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const { pathname } = new URL(request.url);
      if (pathname === "/healthz") return new Response("ok");
      if (request.headers.get("Authorization") !== `Bearer ${SERVICE_TOKEN}`) {
        return new Response("unauthorized", { status: 401 });
      }
      if (pathname === "/rasterize") {
        const { pdfBase64 }: { pdfBase64: string } = await request.json();
        rasterized.push(Buffer.from(pdfBase64, "base64"));
        return Response.json({ pages: RASTERIZED_PAGES, images: [] });
      }
      if (pathname !== "/render") return new Response("not found", { status: 404 });
      const print: PrintRequest = await request.json();
      requests.push(print);
      if (print.html.includes(REFUSED)) return Response.json({ error: "refused" }, { status: 400 });
      if (mode === "unavailable") return new Response("down", { status: 503 });
      if (mode === "holds") await new Promise<void>((release) => held.push(release));
      return new Response(PRINTED_PDF, { headers: { "Content-Type": "application/pdf" } });
    },
  });
  const release = () => {
    for (const answer of held.splice(0)) answer();
  };
  afterEach(() => {
    release();
    mode = "answers";
    requests.length = 0;
    rasterized.length = 0;
  });
  afterAll(() => server.stop(true));

  return {
    url: `http://127.0.0.1:${server.port}`,
    requests,
    rasterized,
    /** Keeps every print waiting until `release`. */
    hold: () => {
      mode = "holds";
    },
    release,
    answerUnavailable: () => {
      mode = "unavailable";
    },
    /** The one print since the last call. */
    takePrint(): PrintRequest {
      const [print, ...more] = requests.splice(0);
      if (!print || more.length > 0) throw new Error(`${more.length + (print ? 1 : 0)} prints`);
      return print;
    },
  };
}

const printArguments = z.object({
  slug: z.string(),
  variant: z.string().optional(),
  variables: z.record(z.string(), z.unknown()),
  postal: z.boolean().optional(),
  keepPdfBytes: z.boolean().optional(),
});
type PrintArguments = z.infer<typeof printArguments>;

export const renderGerman = (ctx: BeforeTransactionContext, args: PrintArguments) =>
  renderPdfBeforeTransaction(ctx, { locale: "de", ...args });

const printHost = defineFeature("print-host", (r) => {
  r.writeHandler(
    defineWriteHandler({
      name: "print",
      schema: printArguments,
      access: { roles: ["TenantAdmin"] },
      beforeTransaction: (event, ctx) => renderGerman(ctx, event.payload),
      handler: async (event, ctx) => {
        const stored = await storeRenderedPdf(ctx, event.prepared);
        const { pdfBytes } = event.prepared;
        if (!stored.isSuccess || !pdfBytes) return stored;
        const pdfBytesBase64 = Buffer.from(pdfBytes).toString("base64");
        return { isSuccess: true as const, data: { ...stored.data, pdfBytesBase64 } };
      },
    }),
  );
});
const PRINT = "print-host:write:print";

/** Letterhead and footer of the layout every suite stores as "letterhead". */
export const LETTERHEAD = [
  '<div data-header><p>Briefkopf Test GmbH</p><img data-resource="logo" alt="Logo"></div>',
  "<div data-content></div>",
  '<div data-footer><p>Seite <span data-variable="page"></span> von ',
  '<span data-variable="pages"></span></p></div>',
].join("");

export const pdfLayout = (slug: string, content: string, more: Row = {}) =>
  layout("pdf-layout", slug, { content, meta: {}, ...more });
export const headed = (heading: string) =>
  `<div data-header><p>${heading}</p></div><div data-content></div><div data-footer></div>`;

/** An unsaved version of the invoice template. */
export const draft = (changes: Row = {}) => ({
  slug: "invoice",
  locale: "de",
  content: '<p>ENTWURF <span data-variable="number"></span></p>',
  meta: { layoutSlug: "letterhead", fileName: "Entwurf-{{number}}.pdf" },
  variableSchema: { number: { type: "text", example: "R-77" } },
  ...changes,
});

type PdfSuiteOptions = Pick<TemplateResolverOptions, "tenantEditable"> &
  Pick<TestStackOptions, "dbPoolMax" | "jobs"> & {
    readonly features?: readonly FeatureDefinition[];
    readonly extraContext?: Extract<
      TestStackOptions["extraContext"],
      (...args: never[]) => unknown
    >;
  };

/** Templates, files and the PDF client on a print service that never needs Chromium. */
export function pdfSuite(options: PdfSuiteOptions = {}) {
  const { features = [], tenantEditable = [], extraContext, ...stackOptions } = options;
  const service = startPrintService();
  const storage = createInMemoryFileProvider();
  const letterhead = { id: "" };
  patchFileInstanceofForBunTest();

  const stack = setupTestStackForSuite(() => ({
    ...stackOptions,
    features: [
      createFilesFeature(),
      ...identityFeatures(),
      createTemplateResolverFeature({ tenantEditable }),
      createRendererFoundationFeature(),
      createRendererPuppeteerClientFeature(),
      printHost,
      ...features,
    ],
    files: { storageProvider: storage },
    extraContext: (deps) => {
      const configResolver = createConfigResolver();
      const configAccessorFactory = createConfigAccessorFactory(deps.registry, configResolver);
      return { ...extraContext?.(deps), configResolver, configAccessorFactory };
    },
  }));
  withEnvForSuite({
    PUPPETEER_SERVICE_URL: service.url,
    PUPPETEER_AUTH_TOKEN: SERVICE_TOKEN,
    PUPPETEER_CLIENT_MAX_RETRIES: "0",
  });

  const saveSystem = (template: Row) =>
    stack.http.writeOk<{ id: string }>(
      TemplateResolverHandlers.upsertSystem,
      template,
      TestUsers.systemAdmin,
    );

  async function upload(
    user: SessionUser,
    bytes: Uint8Array = Buffer.from(PNG_BASE64, "base64"),
    file = { name: "photo.png", type: "image/png" },
  ): Promise<string> {
    const form = new FormData();
    form.append("file", new File([Buffer.from(bytes)], file.name, { type: file.type }));
    const { body, contentType } = await buildMultipartBody(form);
    const headers = {
      Authorization: `Bearer ${await stack.jwt.sign(user)}`,
      "Content-Type": contentType,
    };
    const response = await stack.app.request("/api/files", { method: "POST", headers, body });
    if (response.status !== 201) throw new Error(`upload answered ${response.status}`);
    const uploaded: { id: string } = await response.json();
    return uploaded.id;
  }

  /** Uploads an image and links it to the template; without a user to one of the system. */
  async function linkImage(templateId: string, key: string, owner?: SessionUser): Promise<void> {
    const user = owner ?? TestUsers.systemAdmin;
    const sourceFileRefId = await upload(user);
    const image = { sourceFileRefId, templateId, key };
    await stack.http.writeOk(
      TemplateResolverHandlers.resourceUpload,
      owner ? image : { ...image, tenantIdOverride: SYSTEM_TENANT_ID },
      user,
    );
  }

  beforeAll(async () => {
    letterhead.id = (await saveSystem(pdfLayout("letterhead", LETTERHEAD))).id;
    await linkImage(letterhead.id, "logo");
  });

  const previewPdf = (changes: Row = {}, user: SessionUser = userOfNewTenant()) =>
    stack.http.queryOk<PdfPreview>(RendererPuppeteerClientQueries.previewPdf, draft(changes), user);

  return {
    stack,
    service,
    storage,
    letterhead,
    saveSystem,
    saveOwn: (template: Row, admin: SessionUser) =>
      stack.http.writeOk<{ id: string }>(TemplateResolverHandlers.upsertTenant, template, admin),
    upload,
    linkImage,
    configure: (key: string, value: string, admin: SessionUser) =>
      stack.http.writeOk("config:write:set", { key, value, scope: "tenant" }, admin),

    /** Prints a stored template and stores the PDF, as an app's write handler does. */
    print: (slug: string, variables: Row, admin: SessionUser, more: Partial<PrintArguments> = {}) =>
      stack.http.writeOk<StoredPdf>(PRINT, { slug, variables, ...more }, admin),
    printError: (
      slug: string,
      variables: Row,
      admin: SessionUser,
      more: Partial<PrintArguments> = {},
    ) => stack.http.writeErr(PRINT, { slug, variables, ...more }, admin),
    previewPdf,
    /** What the service is asked to print for the draft. */
    async printedDraft(changes: Row = {}, user?: SessionUser): Promise<PrintRequest> {
      await previewPdf(changes, user);
      return service.takePrint();
    },

    /** Runs `run` with the client pointed at an address nobody listens on. */
    async withServiceDown<T>(run: (address: string) => Promise<T>): Promise<T> {
      const address = `127.0.0.1:${await freeLoopbackPort()}`;
      return withEnv({ PUPPETEER_SERVICE_URL: `http://${address}` }, () => run(address));
    },

    /** How many PDF rows, file rows and stored files the tenant has. */
    async storedBy({ tenantId }: SessionUser) {
      const pdfs = await selectMany(stack.db, renderedPdfsTable, { tenantId });
      const files = await selectMany(stack.db, fileRefsTable, { tenantId });
      const blobs = storage.keys().filter((key) => key.startsWith(`${tenantId}/`));
      return { pdfs: pdfs.length, files: files.length, blobs: blobs.length };
    },
  };
}
