// The images a document prints: resources linked to template and layout, and the record's own pictures.

import {
  FileRefTooLargeError,
  readFileRefContent,
} from "@cosmicdrift/kumiko-bundled-features/file-foundation";
import type { RendererContext } from "@cosmicdrift/kumiko-bundled-features/renderer-foundation";
import {
  collectDocumentImageVariables,
  collectDocumentResourceKeys,
  type DocumentRecordImage,
  documentImageEntriesOf,
  isResourceImageContentType,
  readTemplateResourceMaxBytes,
  type TemplateResolverApi,
  type TemplateResource,
  toResourceDataUri,
} from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import { SYSTEM_TENANT_ID, type TemplateVariables } from "@cosmicdrift/kumiko-framework/engine";
import {
  collectRegionResourceKeys,
  mergeResourceFileRefs,
  resolveResourceFileRefs,
} from "../renderer-mail-html/index.ts";
import type { ResolvedPdfLayout } from "./document-pdf-template.ts";

const IMAGE_CONTENT_TYPE_PREFIX = "image/";
const MAX_RECORD_IMAGES = 24;
const MAX_RECORD_IMAGE_LOOKUPS = 100;
const MAX_RECORD_IMAGES_TOTAL_BYTES = 20 * 1024 * 1024;

// Only the server render path resolves the record's images. Preview and draft paths take
// variables a TenantAdmin can choose, so they must not read files by those ids.
export type RecordImages = "resolve" | "placeholder";

async function loadResourceDataUris(
  ctx: RendererContext,
  fileRefIds: ReadonlyMap<string, string>,
): Promise<ReadonlyMap<string, string>> {
  const { filesForTenant } = ctx;
  const dataUris = new Map<string, string>();
  if (filesForTenant === undefined || fileRefIds.size === 0) return dataUris;
  const maxBytes = await readTemplateResourceMaxBytes(ctx.config, ctx.registry);
  for (const [key, fileRefId] of fileRefIds) {
    let found: Awaited<ReturnType<typeof readFileRefContent>>;
    try {
      found = await readFileRefContent({
        db: ctx.db,
        filesForTenant,
        fileRefId,
        allowedTenantIds: [ctx.tenantId, SYSTEM_TENANT_ID],
        maxBytes,
      });
    } catch (e) {
      // An oversized image drops out like a missing one; the document still renders.
      if (e instanceof FileRefTooLargeError) continue;
      throw e;
    }
    if (found === null || !found.contentType.startsWith(IMAGE_CONTENT_TYPE_PREFIX)) continue;
    dataUris.set(key, toResourceDataUri(found.contentType, found.content));
  }
  return dataUris;
}

export async function loadLinkedImages(
  tplApi: TemplateResolverApi,
  ctx: RendererContext,
  template: TemplateResource,
  layout: ResolvedPdfLayout,
) {
  const bodyKeys = collectDocumentResourceKeys(template.content);
  const layoutKeys = collectRegionResourceKeys(layout.regions);
  const bodyRefs = await resolveResourceFileRefs(tplApi, ctx, template, bodyKeys);
  const layoutRefs =
    layout.template === null
      ? new Map<string, string>()
      : await resolveResourceFileRefs(tplApi, ctx, layout.template, layoutKeys);
  const dataUris = await loadResourceDataUris(ctx, mergeResourceFileRefs(bodyRefs, layoutRefs));
  return {
    resourceSrc: (key: string) => dataUris.get(key),
    missingResourceKeys: [...new Set([...bodyKeys, ...layoutKeys])].filter(
      (key) => !dataUris.has(key),
    ),
  };
}

type RecordImage = { readonly dataUri: string; readonly size: number };

// Own tenant only (no system files): the ids come from the app's record, so a foreign or
// unreadable id drops silently like a missing image instead of failing the document.
async function readRecordImage(
  ctx: RendererContext,
  filesForTenant: NonNullable<RendererContext["filesForTenant"]>,
  fileRefId: string,
  maxBytes: number,
): Promise<RecordImage | null> {
  try {
    const found = await readFileRefContent({
      db: ctx.db,
      filesForTenant,
      fileRefId,
      allowedTenantIds: [ctx.tenantId],
      maxBytes,
    });
    if (found === null || !isResourceImageContentType(found.contentType)) return null;
    return { dataUri: toResourceDataUri(found.contentType, found.content), size: found.size };
  } catch (e) {
    if (e instanceof FileRefTooLargeError) return null;
    throw e;
  }
}

async function loadRecordImageDataUris(
  ctx: RendererContext,
  variables: Readonly<Record<string, unknown>>,
  imageVariableNames: readonly string[],
): Promise<ReadonlyMap<string, readonly DocumentRecordImage[]>> {
  const dataUrisByVariable = new Map<string, readonly DocumentRecordImage[]>();
  const { filesForTenant } = ctx;
  if (filesForTenant === undefined || imageVariableNames.length === 0) return dataUrisByVariable;
  const maxBytes = await readTemplateResourceMaxBytes(ctx.config, ctx.registry);
  const seenIds = new Set<string>();
  let loadedCount = 0;
  let loadedBytes = 0;
  for (const name of imageVariableNames) {
    const images: DocumentRecordImage[] = [];
    for (const { fileRefId, caption } of documentImageEntriesOf(variables[name])) {
      if (seenIds.has(fileRefId)) continue;
      if (seenIds.size >= MAX_RECORD_IMAGE_LOOKUPS) break;
      seenIds.add(fileRefId);
      if (loadedCount >= MAX_RECORD_IMAGES || loadedBytes >= MAX_RECORD_IMAGES_TOTAL_BYTES) break;
      const image = await readRecordImage(
        ctx,
        filesForTenant,
        fileRefId,
        Math.min(maxBytes, MAX_RECORD_IMAGES_TOTAL_BYTES - loadedBytes),
      );
      if (image === null) continue;
      loadedCount += 1;
      loadedBytes += image.size;
      images.push({ src: image.dataUri, ...(caption !== undefined && { caption }) });
    }
    dataUrisByVariable.set(name, images);
  }
  return dataUrisByVariable;
}

// An images variable's value is file ids, which no placeholder, title or file name pattern
// may print; the text context carries only whether images exist, so a condition on it works.
export async function resolveImageVariables(
  ctx: RendererContext,
  args: {
    readonly content: string;
    readonly variables: Readonly<Record<string, unknown>>;
    readonly definitions: TemplateVariables;
    readonly recordImages: RecordImages;
  },
) {
  const { content, variables, definitions, recordImages } = args;
  const isImagesVariable = (name: string): boolean =>
    Object.hasOwn(definitions, name) && definitions[name]?.type === "images";
  const recordImageUris =
    recordImages === "resolve"
      ? await loadRecordImageDataUris(
          ctx,
          variables,
          collectDocumentImageVariables(content).filter(isImagesVariable),
        )
      : new Map<string, readonly DocumentRecordImage[]>();
  const hasImages = (name: string): boolean => {
    if (recordImages === "placeholder") return true;
    const resolved = recordImageUris.get(name);
    return resolved !== undefined
      ? resolved.length > 0
      : documentImageEntriesOf(variables[name]).length > 0;
  };
  const textVariables = Object.fromEntries(
    Object.entries(variables).map(([name, value]) => [
      name,
      isImagesVariable(name) ? hasImages(name) : value,
    ]),
  );
  return { recordImageUris, textVariables };
}
