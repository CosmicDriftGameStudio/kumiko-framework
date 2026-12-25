// kumiko-feature-version: 1

import {
  AGENT_IMAGES_RESULT_KEY,
  countPdfPages,
  rasterizePdf,
} from "@cosmicdrift/kumiko-bundled-features/renderer-puppeteer-client";
import {
  defineFeature,
  defineWriteHandler,
  type FeatureDefinition,
  type SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  isKumikoError,
  type KumikoError,
  NotFoundError,
  UnprocessableError,
  writeFailure,
} from "@cosmicdrift/kumiko-framework/errors";
import {
  createFileRefFromUploadedBytes,
  type FileContext,
  type UploadedFileBytes,
  uploadFileBytesBeforeTransaction,
} from "@cosmicdrift/kumiko-framework/files";
import sharp from "sharp";
import * as z from "zod";
import {
  type AttachmentCopyCtx,
  type OwnAttachmentBytes,
  readOwnAttachmentBytes,
} from "../attachment-store.ts";
import { shownToolImageFlags } from "../tool-images.ts";
import { AGENT_REASONS } from "../types.ts";
import {
  TEMPLATE_IMPORT_FEATURE_NAME,
  TEMPLATE_IMPORT_MAX_PDF_BYTES,
  TEMPLATE_IMPORT_MAX_RESULT_LINE_LENGTH,
  TEMPLATE_IMPORT_MAX_RESULT_LINES,
  TemplateImportErrorKeys,
  TemplateImportReasons,
} from "./constants.ts";
import { TEMPLATE_IMPORT_I18N } from "./i18n.ts";

const ADMIN_ACCESS = { roles: ["TenantAdmin", "SystemAdmin"] } as const;
const ATTACHMENT_ENTITY = "ai-agent-attachment";
const RATE_LIMIT = { per: "user+handler", limit: 30, windowSeconds: 3600 } as const;
const PREVIEW_RATE_LIMIT = { per: "user+handler", limit: 300, windowSeconds: 3600 } as const;
const UUID = z.uuid();

const attachmentSchema = z.string().min(1);

const ATTACHMENT_PAGES_DESCRIPTION =
  "Shows the pages and embedded images of an attached PDF template as pictures so you can rebuild it. Steps: " +
  "1. Call this first, before any write, and again at the start of each follow-up run (images are not kept across runs). " +
  "2. Find the template via overview and document-blocks, read its placeholders. " +
  "3. Map values to template or company-data placeholders, never copy customer data as fixed text. " +
  '4. create-layout, put header, footer and setMeta into the layout: margins, fontFamily e.g. courier, textColor, tableStyle plain|lines|header|grid, tableLineColor, tableHeaderBackground, foldMarks none|din-a|din-b, cornerMarks true (corner angles or register marks in all four corners), paperColor "#rrggbb" (whole page tinted, e.g. cream paper; read the colour from the page margin, not from images), headerOnFirstPage/footerOnFirstPage false (header or footer only from page 2). Page numbers with the placeholders page and pages; layout regions take only page, pages and company-data placeholders, so a different header or footer on page 1 and on follow-up pages is rebuildable. ' +
  '4a. Building blocks: heading {level 1-3} for the document title and every section title (e.g. "§ 3 Miete", "Leistungen"), never a bold paragraph, so the template keeps its outline; match the original with textStyle {font, sizePt, color}; image {resource, widthMm 0.1-210, align left|center|right}, e.g. the logo right-aligned; bleed:true (header/footer of a layout only) runs an image edge to edge, e.g. a wave graphic with widthMm 210; frame {xMm, yMm, widthMm, heightMm, preset address, reserveFlow:false} for address field, sender and info block on page 1; table with repeat {each, row} for positions, rowsAfterRepeat for rows below them (totals), cell background, runs {hardBreak:true} for a second line in a cell or paragraph (e.g. a small grey detail line); table cellPaddingMm 0-10 for airy position rows; table widthMm 0.1-210 with align left|center|right for a narrow totals block on the right (its own table after the positions); row lineBelow under the table header and row lineAbove above the total, each {color #rrggbb, weightPt 0.25-4}, also on repeat and rowsAfterRepeat rows; run dateStyle short (15.01.2026) when the original shows dates numerically, default long (15. Januar 2026), applies to the placeholders in that run; divider {color #rrggbb, weightPt 0.25-4}; run styling (font, sizePt, color, bold, italic, underline). Table cells are top-aligned. ' +
  "4b. Before the final import-result list the striking features of the original (logo position and size, colored areas and graphics, font, table lines, date format, header and footer per page, fold or register marks) and check each against the preview; rebuild what is missing or put it under not reproducible, but never what headerOnFirstPage/footerOnFirstPage and the layout placeholders can do. Measure the logo in mm on the page image (page = 210 mm wide) and compare with the preview: correct widthMm, align or the region (header left/right) if it is too big, too high or on the wrong side. In a multi-column footer the columns start at the same height. No text overlaps another (e.g. the sender line over the address field) or is cut off. Do not invent text that is not in the original. Scan artifacts (skew, blur, grey speckle) are no feature of the template, a paper tone that covers the whole page is paperColor, do not list them; register marks are. " +
  "5. In the template format only deviations; give the imported draft its layout with setMeta layoutSlug in patch-draft, not with apply-layout (that is for applying it to further templates later). " +
  "6. Send patch-draft and preview-png in the same answer, compare with the original pages, at most three correction rounds in the whole conversation. " +
  "7. Logo last: attachment-image together with list (kind pdf-layout, gives the id), then in the next answer resource-upload with the id attachment-image returned as fileRefId and the layout id. If the logo is not among the embedded images (scan, vector logo), use attachment-image with crop instead. " +
  "8. Finish with import-result (templateId of the draft, kept as fixed text, not reproducible), publish nothing. " +
  "Input: attachment, the label of the PDF or of a PNG/JPEG image (for example attachment:1). Returns pageCount, the pixel size of each page and each embedded image, and whether an embedded image was shown (shown); the images themselves arrive as pictures. A PNG or JPEG counts as one page with the pixel size of the image; measure crop boxes in those pixels.";

const IMPORT_RESULT_DESCRIPTION =
  "Closes a PDF template import with a card that shows the original page next to the draft preview and the two lists. Input: attachment (label of the PDF, for example attachment:1), templateId (id of the draft, as returned by patch-draft), keptAsFixedText and notReproducible (short lines). Call it once, last.";

const resultLinesSchema = z
  .array(z.string().min(1).max(TEMPLATE_IMPORT_MAX_RESULT_LINE_LENGTH))
  .max(TEMPLATE_IMPORT_MAX_RESULT_LINES);

const ATTACHMENT_IMAGE_DESCRIPTION =
  "Takes an image of an attached file as a new unattached file and returns its file ref as id (pass it as fileRefId), for example the logo of a PDF template as input for resource-upload. attachment is the label of a PNG, JPEG or PDF (for example attachment:1); for a PDF imageIndex is the index of the embedded image as listed by attachment-pages (default 0). For a logo that is not an embedded image, such as in a scan or a vector logo, pass crop: page (1-based) and the logo's box (x, y, width, height) in pixels of that page image as listed by attachment-pages; for a PNG or JPEG attachment (for example a photographed letterhead) crop works too, with page 1 and pixels of that image; crop cannot be combined with imageIndex. The image bytes never pass through the conversation.";

const cropSchema = z.object({
  page: z.number().int().min(1),
  x: z.number().int().min(0),
  y: z.number().int().min(0),
  width: z.number().int().min(1),
  height: z.number().int().min(1),
});

type PixelBox = {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
};

export function clampCropToPage(
  crop: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
  page: { readonly widthPx: number; readonly heightPx: number },
): PixelBox | undefined {
  const width = Math.min(crop.width, page.widthPx - crop.x);
  const height = Math.min(crop.height, page.heightPx - crop.y);
  if (width < 1 || height < 1) return undefined;
  return { left: crop.x, top: crop.y, width, height };
}

async function cropToPng(
  bytes: Uint8Array,
  crop: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
): Promise<{ readonly data: Buffer; readonly box: PixelBox } | undefined> {
  // The box is measured on the picture as shown, so EXIF orientation is applied first.
  const image = sharp(bytes).autoOrient();
  const { width, height } = (await image.metadata()).autoOrient;
  const box = clampCropToPage(crop, { widthPx: width, heightPx: height });
  if (box === undefined) return undefined;
  return { data: await image.extract(box).png().toBuffer(), box };
}
function isRasterImageMimeType(mimeType: string): mimeType is "image/png" | "image/jpeg" {
  return mimeType === "image/png" || mimeType === "image/jpeg";
}

const RASTER_FORMAT_MIME_TYPES: Readonly<Record<string, "image/png" | "image/jpeg">> = {
  png: "image/png",
  jpeg: "image/jpeg",
};

async function rasterImagePages(found: OwnAttachmentBytes & { readonly mimeType: string }) {
  const detected = await sharp(found.bytes)
    .metadata()
    .then(({ autoOrient, format, orientation }) =>
      format === undefined
        ? undefined
        : { ...autoOrient, orientation, mimeType: RASTER_FORMAT_MIME_TYPES[format] },
    )
    .catch(() => undefined);
  if (detected?.mimeType === undefined) {
    throw unprocessable(TemplateImportReasons.notImage, TemplateImportErrorKeys.notImage);
  }
  const { width, height, mimeType, orientation } = detected;
  // Not every provider reads EXIF; the model has to see the pixels that crop boxes refer to.
  const bytes =
    orientation !== undefined && orientation > 1
      ? await sharp(found.bytes)
          .autoOrient()
          .toBuffer()
          .catch(() => {
            throw unprocessable(TemplateImportReasons.notImage, TemplateImportErrorKeys.notImage);
          })
      : found.bytes;
  const image = { mimeType, data: Buffer.from(bytes).toString("base64") };
  const shown = shownToolImageFlags([image]);
  return {
    pageCount: 1,
    pages: [{ page: 1, widthPx: width, heightPx: height, shown: shown[0] === true }],
    images: [],
    [AGENT_IMAGES_RESULT_KEY]: [image],
  };
}

function notFoundAttachment(value: string): NotFoundError {
  return new NotFoundError(ATTACHMENT_ENTITY, value);
}

function unprocessable(reason: string, i18nKey: string): UnprocessableError {
  return new UnprocessableError(reason, { i18nKey });
}

type OwnReadScope = Pick<AttachmentCopyCtx, "db" | "registry"> & {
  readonly services: { readonly files?: FileContext | undefined };
};

async function readOwnAttachment(
  ctx: OwnReadScope,
  user: SessionUser,
  attachment: string,
): Promise<OwnAttachmentBytes | KumikoError> {
  const files = ctx.services.files;
  if (files === undefined) return new UnprocessableError(AGENT_REASONS.attachmentsDisabled);
  // Labels are resolved by the agent's dispatcher; whatever is not an id here is unknown.
  if (!UUID.safeParse(attachment).success) return notFoundAttachment(attachment);
  const found = await readOwnAttachmentBytes(
    { db: ctx.db, registry: ctx.registry, files, user },
    attachment,
  );
  return found ?? notFoundAttachment(attachment);
}

function pdfTooLargeError(found: OwnAttachmentBytes): UnprocessableError | undefined {
  return found.bytes.byteLength > TEMPLATE_IMPORT_MAX_PDF_BYTES
    ? unprocessable(TemplateImportReasons.pdfTooLarge, TemplateImportErrorKeys.pdfTooLarge)
    : undefined;
}

// The query and attachment-image must rasterize with the same options, or the image index would drift.
function rasterizeWithEmbeddedImages(bytes: Uint8Array) {
  return rasterizePdf(bytes, { images: true });
}

function imageExtension(mimeType: string): string {
  return mimeType === "image/jpeg" ? "jpg" : "png";
}

type PreparedImage = {
  readonly upload: UploadedFileBytes;
  readonly widthPx?: number;
  readonly heightPx?: number;
};

type CropBox = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

type PageCrop = CropBox & { readonly page: number };

type SelectedImage = {
  readonly data: Uint8Array;
  readonly mimeType: string;
  readonly size?: { readonly widthPx: number; readonly heightPx: number };
};

async function croppedImage(
  bytes: Uint8Array | undefined,
  crop: CropBox,
): Promise<SelectedImage | UnprocessableError> {
  let cropped: Awaited<ReturnType<typeof cropToPng>>;
  try {
    cropped = bytes === undefined ? undefined : await cropToPng(bytes, crop);
  } catch {
    // sharp throws for bytes that are no image of the declared type
    return unprocessable(TemplateImportReasons.notImage, TemplateImportErrorKeys.notImage);
  }
  if (cropped === undefined) {
    return unprocessable(
      TemplateImportReasons.cropOutsidePage,
      TemplateImportErrorKeys.cropOutsidePage,
    );
  }
  return {
    data: cropped.data,
    mimeType: "image/png",
    size: { widthPx: cropped.box.width, heightPx: cropped.box.height },
  };
}

async function selectPdfImage(
  found: OwnAttachmentBytes,
  imageIndex: number | undefined,
  crop: PageCrop | undefined,
): Promise<SelectedImage | UnprocessableError> {
  const tooLarge = pdfTooLargeError(found);
  if (tooLarge !== undefined) return tooLarge;
  const raster = await rasterizeWithEmbeddedImages(found.bytes);
  if (crop !== undefined) {
    const page = raster.pages[crop.page - 1];
    return croppedImage(page === undefined ? undefined : Buffer.from(page.data, "base64"), crop);
  }
  const image = raster.images[imageIndex ?? 0];
  if (image === undefined) {
    return unprocessable(
      TemplateImportReasons.imageNotFound,
      TemplateImportErrorKeys.imageNotFound,
    );
  }
  return {
    data: Buffer.from(image.data, "base64"),
    mimeType: image.mimeType,
    size: { widthPx: image.widthPx, heightPx: image.heightPx },
  };
}

async function selectAttachmentImage(
  found: OwnAttachmentBytes,
  imageIndex: number | undefined,
  crop: PageCrop | undefined,
): Promise<SelectedImage | KumikoError> {
  if (found.mimeType === "application/pdf") return selectPdfImage(found, imageIndex, crop);
  if (found.mimeType !== "image/png" && found.mimeType !== "image/jpeg") {
    return unprocessable(TemplateImportReasons.notImage, TemplateImportErrorKeys.notImage);
  }
  if (crop === undefined) return { data: found.bytes, mimeType: found.mimeType };
  return croppedImage(crop.page === 1 ? found.bytes : undefined, crop);
}

export function createTemplateImportFeature(): FeatureDefinition {
  return defineFeature(TEMPLATE_IMPORT_FEATURE_NAME, (r) => {
    r.describe(
      "Lets the AI agent rebuild a PDF template from an attached PDF. `attachment-pages` rasterizes the attached PDF through the puppeteer service and shows its pages and embedded images to the model as pictures; `attachment-image` stores one embedded image (or an attached PNG/JPEG) as an unattached file, so a logo reaches the template resource upload without its bytes passing through the conversation. Both name the attachment by its `attachment:N` label, which the agent's dispatchers resolve to the attachment id. Requires ai-agent-attachments, template-resolver and renderer-puppeteer-client.",
    );
    r.uiHints({
      displayLabel: "Template import from a PDF",
      category: "ai",
      recommended: false,
    });
    r.requires({
      features: ["ai-agent-attachments", "template-resolver", "renderer-puppeteer-client"],
    });
    r.translations({ keys: TEMPLATE_IMPORT_I18N });

    r.queryHandler({
      name: "attachment-pages",
      schema: z.object({ attachment: attachmentSchema }),
      access: ADMIN_ACCESS,
      agent: { risk: "low" },
      rateLimit: RATE_LIMIT,
      description: ATTACHMENT_PAGES_DESCRIPTION,
      handler: async (event, ctx) => {
        const found = await readOwnAttachment(ctx, event.user, event.payload.attachment);
        if (isKumikoError(found)) throw found;
        if (isRasterImageMimeType(found.mimeType)) return rasterImagePages(found);
        if (found.mimeType !== "application/pdf") {
          throw unprocessable(TemplateImportReasons.notPdf, TemplateImportErrorKeys.notPdf);
        }
        const tooLarge = pdfTooLargeError(found);
        if (tooLarge !== undefined) throw tooLarge;
        const raster = await rasterizeWithEmbeddedImages(found.bytes);
        const shownWithPages = [...raster.pages, ...raster.images];
        const shown = shownToolImageFlags(shownWithPages);
        return {
          pageCount: countPdfPages(found.bytes),
          pages: raster.pages.map((page, index) => ({
            page: index + 1,
            widthPx: page.widthPx,
            heightPx: page.heightPx,
            shown: shown[index] === true,
          })),
          images: raster.images.map((image, index) => ({
            index,
            widthPx: image.widthPx,
            heightPx: image.heightPx,
            shown: shown[raster.pages.length + index] === true,
          })),
          [AGENT_IMAGES_RESULT_KEY]: shownWithPages,
        };
      },
    });

    // Hidden from the agent, so the card's reads do not use up the 30/h budget of attachment-pages.
    r.queryHandler({
      name: "attachment-preview",
      description:
        "Returns the first page of an attached PDF, or the attached image, for the result card.",
      schema: z.object({ attachment: attachmentSchema }),
      access: ADMIN_ACCESS,
      agent: { expose: false },
      rateLimit: PREVIEW_RATE_LIMIT,
      handler: async (event, ctx) => {
        const found = await readOwnAttachment(ctx, event.user, event.payload.attachment);
        if (isKumikoError(found)) throw found;
        if (isRasterImageMimeType(found.mimeType)) {
          const { [AGENT_IMAGES_RESULT_KEY]: images } = await rasterImagePages(found);
          return { [AGENT_IMAGES_RESULT_KEY]: images };
        }
        if (found.mimeType !== "application/pdf") {
          throw unprocessable(TemplateImportReasons.notPdf, TemplateImportErrorKeys.notPdf);
        }
        const tooLarge = pdfTooLargeError(found);
        if (tooLarge !== undefined) throw tooLarge;
        const raster = await rasterizePdf(found.bytes, { maxPages: 1 });
        return { [AGENT_IMAGES_RESULT_KEY]: raster.pages.slice(0, 1) };
      },
    });

    r.queryHandler({
      name: "import-result",
      schema: z.object({
        attachment: attachmentSchema,
        templateId: UUID,
        keptAsFixedText: resultLinesSchema,
        notReproducible: resultLinesSchema,
      }),
      access: ADMIN_ACCESS,
      agent: { risk: "low" },
      rateLimit: RATE_LIMIT,
      description: IMPORT_RESULT_DESCRIPTION,
      handler: async (event, ctx) => {
        const { attachment, templateId, keptAsFixedText, notReproducible } = event.payload;
        const found = await readOwnAttachment(ctx, event.user, attachment);
        if (isKumikoError(found)) throw found;
        return { attachmentId: attachment, templateId, keptAsFixedText, notReproducible };
      },
    });

    r.writeHandler(
      defineWriteHandler({
        name: "attachment-image",
        schema: z
          .object({
            attachment: attachmentSchema,
            imageIndex: z.number().int().min(0).optional(),
            crop: cropSchema.optional(),
          })
          .refine((payload) => payload.crop === undefined || payload.imageIndex === undefined, {
            path: ["crop"],
            message: "crop cannot be combined with imageIndex",
          }),
        access: ADMIN_ACCESS,
        agent: { risk: "low" },
        rateLimit: RATE_LIMIT,
        description: ATTACHMENT_IMAGE_DESCRIPTION,
        beforeTransaction: async (event, ctx) => {
          const { attachment, imageIndex, crop } = event.payload;
          const found = await readOwnAttachment(ctx, event.user, attachment);
          if (isKumikoError(found)) return writeFailure(found);

          const selected = await selectAttachmentImage(found, imageIndex, crop);
          if (isKumikoError(selected)) return writeFailure(selected);
          const { data, mimeType, size } = selected;

          const uploaded = await uploadFileBytesBeforeTransaction(
            { db: ctx.db, services: ctx.services, registry: ctx.registry, user: event.user },
            { fileName: `logo.${imageExtension(mimeType)}`, mimeType, data },
          );
          if (!uploaded.isSuccess) return uploaded;
          const prepared: PreparedImage = { upload: uploaded.data, ...size };
          return {
            isSuccess: true,
            data: prepared,
            ...(uploaded.release && { release: uploaded.release }),
          };
        },
        handler: async (event, ctx) => {
          const created = await createFileRefFromUploadedBytes(
            { db: ctx.db, user: event.user },
            event.prepared.upload,
          );
          if (!created.isSuccess) return created;
          const { widthPx, heightPx } = event.prepared;
          return {
            isSuccess: true,
            // The agent's tool result keeps only id and version of a write, so the file ref goes out as id.
            data: {
              id: created.data.id,
              ...(widthPx !== undefined && { widthPx }),
              ...(heightPx !== undefined && { heightPx }),
            },
          };
        },
      }),
    );
  });
}
