---
status: reference
verified: 2026-12-12
evidence: "packages/framework/src/files/create-file-ref-from-bytes.ts (createFileRefFromStream, CreateFileRefInput.keyCategory), create-file-ref.ts, types.ts (tenantKeyCategoryPrefix, stream_unverifiable), zip-stream.ts, file-routes.ts (streamFileRef), index.ts; packages/types/src/file-storage-provider-types.ts (readsByteRanges); local-provider.ts, in-memory-provider.ts; packages/bundled-features/src/file-provider-s3/lib/s3-provider.ts; packages/framework/src/engine/boot-validator/boot-environment-rules.ts; packages/bundled-features/src/user-data-rights/run-export-jobs.ts; samples/recipes/pdf-audit-export; kumiko-framework#4478, #4481"
---

# Large files and streams

Most files fit into memory: an upload, a generated PDF, an e-mail attachment. For those, `createFileRefFromBytes` is the right call. This guide covers the cases where the bytes are too big to hold at once: a large export, a video, a ZIP of many files.

All names below are exported from `@cosmicdrift/kumiko-framework/files`.

## Create a file from a stream

`createFileRefFromStream(ctx, input)` takes the same input as `createFileRefFromBytes`, with `stream: ReadableStream<Uint8Array>` instead of `data`. It validates, writes through the provider's `writeStream`, creates the file reference and returns `WriteResult<CreatedFileRef>`.

```ts illustration source="samples/recipes/large-files-and-streams/src/feature.ts#zip-export"
type ExportDocument = { readonly name: string; readonly text: string };

async function* entriesOf(documents: readonly ExportDocument[]): AsyncIterable<ZipEntry> {
  for (const document of documents) {
    // A real app opens a stored file here.
    yield { path: document.name, open: async () => new Blob([document.text]).stream() };
  }
}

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
    access: { roles: ["User"] },
    handler: (event, ctx) =>
      createFileRefFromStream(ctx, {
        fileName: "export.zip",
        mimeType: "application/zip",
        stream: toReadableStream(createZipStream(entriesOf(event.payload.documents))),
        maxSize: 10 * 1024 * 1024,
        backup: false,
        keyCategory: "export",
      }),
  });
});
```

The handler above is [`samples/recipes/large-files-and-streams`](../../samples/recipes/large-files-and-streams): it feeds a ZIP (see [Stream a ZIP](#stream-a-zip)) into a file, and its test downloads the result. The handler returns the `WriteResult`, so `id`, `size` and `contentSha256` reach the caller.

- Size and SHA-256 are counted while writing. The upload ledger tracks the bytes through `ctx.services.files.writeUploadStream(key, source, mimeType)`.
- `maxSize` is enforced during the write. A stream over the limit fails with `file_too_large`, and the partial bytes are removed.
- The accept, declared-type and magic-byte checks read only the first 64 KiB. A ZIP-based type such as `docx` keeps its entries at the end of the file. It fails with `stream_unverifiable`, unless the whole stream fits into the first 64 KiB. For those types use `createFileRefFromBytes`.
- `attachTo`, `backup: false` and `keyCategory` work as they do for `createFileRefFromBytes`.

For a file that is built in memory, `samples/recipes/pdf-audit-export` shows `createFileRefFromBytes` in a handler.

## Mark your own files with a key category

`keyCategory` (kebab-case, no slash) puts a segment into the storage key. The key becomes `<tenant>/~cat/<category>/...`, or `nobackup/<tenant>/~cat/<category>/...` with `backup: false`. Without a category the key is unchanged, and sweeps and tenant destroy treat categorized keys like any other.

`tenantKeyCategoryPrefix(tenantId, keyCategory, { backup: false })` returns the prefix. List it on the provider to find the throwaway files of your feature, for example to clean up old exports. An invalid category throws.

## Stream a ZIP

`createZipStream(entries)` takes an `AsyncIterable<ZipEntry>` and yields the archive as `AsyncIterable<Uint8Array>`. Hand it to a provider's `writeStream`. An entry has a `path` (slash-separated, UTF-8), an optional `mtime` and one body:

- `data`: an `AsyncIterable<Uint8Array>`. The entry is collected in memory, one entry at a time, so the local header carries the CRC32 and the size.
- `open`: a function that returns `Promise<ReadableStream<Uint8Array>>`. The entry is written while it is read, with a data descriptor (general-purpose bit 3), and nothing is buffered. Entries are opened one after another, never in parallel. A thrown error, or an error in the returned stream, aborts the whole archive with that error.

```ts illustration
async function* entriesOf(files: readonly StoredFile[]): AsyncIterable<ZipEntry> {
  for (const file of files) {
    yield { path: file.name, open: async () => openStoredFile(file) };
  }
}

const zipBytes = createZipStream(entriesOf(files));
```

Limits: the archive uses STORE without compression and without ZIP64. Each entry and the whole archive stay below 4 GB, with at most 65535 entries. Readers that use the central directory (unzip, Finder, Windows, Python `zipfile`) open streamed entries. Readers that parse forward only, such as Java `ZipInputStream`, do not accept STORE with a data descriptor.

The user data export (`packages/bundled-features/src/user-data-rights/run-export-jobs.ts`) builds its bundle with `createZipStream` and writes it with `writeStream`.

## Byte ranges on downloads

`GET /api/files/:id` and the shared download links answer byte-range requests. They send `Accept-Ranges: bytes`, answer a single `Range` with `206` and an unsatisfiable one with `416`. A declared `audio/*` or `video/*` type is kept, so native players can stream and seek. Markup such as HTML or SVG still goes out as `application/octet-stream`.

A storage provider takes part by setting `readsByteRanges: true` and honoring the optional `range` argument of `readStream`. The local, in-memory and S3 providers do. For any other provider the route reads the full stream and slices it, so a provider that ignores `range` never serves wrong bytes.

## Choose the file provider in code

Boot checks that an app with file or image fields has a provider (rule `file-storage/provider-env-missing`). You can set `FILE_STORAGE_PROVIDER` in the environment, or pass the config override `file-foundation:config:provider` as `appOverrides` to `runProdApp`, `runDevApp`, `runWorkerApp` or `runBootstrap`. A non-empty override counts like the variable. With neither, the rule still rejects.
