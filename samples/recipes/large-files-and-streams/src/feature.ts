import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import {
  createFileRefFromStream,
  createZipStream,
  type ZipEntry,
} from "@cosmicdrift/kumiko-framework/files";
import { z } from "zod";

type ExportDocument = { readonly name: string; readonly text: string };

// #region zip-entries
async function* entriesOf(documents: readonly ExportDocument[]): AsyncIterable<ZipEntry> {
  for (const document of documents) {
    // A real app opens a stored file here.
    yield { path: document.name, open: async () => new Blob([document.text]).stream() };
  }
}
// #endregion zip-entries

function toReadableStream(source: AsyncIterable<Uint8Array>): ReadableStream<Uint8Array> {
  const chunks = source[Symbol.asyncIterator]();
  return new ReadableStream({
    async pull(controller) {
      const { done, value } = await chunks.next();
      if (done) controller.close();
      else controller.enqueue(value);
    },
    async cancel() {
      await chunks.return?.();
    },
  });
}

export const documentExportFeature = defineFeature("document-export", (r) => {
  r.writeHandler({
    name: "zip",
    schema: z.object({
      // No slashes and no leading dot: the name becomes a path inside the archive.
      documents: z.array(z.object({ name: z.string().regex(/^\w[\w .-]*$/), text: z.string() })),
    }),
    access: { roles: ["TenantAdmin", "User"] },
    // #region stream-to-file
    handler: (event, ctx) =>
      createFileRefFromStream(ctx, {
        fileName: "export.zip",
        mimeType: "application/zip",
        stream: toReadableStream(createZipStream(entriesOf(event.payload.documents))),
        maxSize: 10 * 1024 * 1024,
        backup: false,
        keyCategory: "export",
      }),
    // #endregion stream-to-file
  });
});
