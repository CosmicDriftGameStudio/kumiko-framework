---
status: reference
verified: 2026-12-31
evidence: "packages/framework/src/files/create-file-ref-from-bytes.ts (createFileRefFromStream, CreateFileRefInput.keyCategory), create-file-ref.ts, types.ts (tenantKeyCategoryPrefix, stream_unverifiable), zip-stream.ts, file-routes.ts (streamFileRef), index.ts; packages/types/src/file-storage-provider-types.ts (readsByteRanges); local-provider.ts, in-memory-provider.ts; packages/bundled-features/src/file-provider-s3/lib/s3-provider.ts; packages/framework/src/engine/boot-validator/boot-environment-rules.ts; packages/bundled-features/src/user-data-rights/run-export-jobs.ts; samples/recipes/pdf-audit-export; kumiko-framework#4478, #4481"
---

# Large files and streams

Create big exports, videos and ZIP archives piece by piece, so your server never holds the whole file in memory.

This excerpt from `src/features/document-export/feature.ts` is the handler (your server function for one action):

```ts illustration source="samples/recipes/large-files-and-streams/src/feature.ts#stream-to-file" {5,6}
handler: (event, ctx) =>
  createFileRefFromStream(ctx, {
    fileName: "export.zip",
    mimeType: "application/zip",
    stream: toReadableStream(createZipStream(entriesOf(event.payload.documents))),
    maxSize: 10 * 1024 * 1024,
    backup: false,
    keyCategory: "export",
  }),
```

Copy the [whole file](#whole-file): it has the imports, `entriesOf` and `toReadableStream`. `maxSize` is your upper limit in bytes (here 10 MB). Raise it for bigger files; a ZIP stays under 4 GB. Over the limit, the write stops and the partial file is removed. The export is a [throwaway file you can find later](#find-and-clean-up).

## Switch it on

1. Save the [whole file](#whole-file) as `src/features/document-export/feature.ts`.
2. In `src/run-config.ts`, import `documentExportFeature` from `./features/document-export/feature` and add it to `APP_FEATURES`. The app already has `createFilesFeature()`.
3. Give the server a place for the files:

```ts illustration {4}
// bin/server.ts
import { createInMemoryFileProvider } from "@cosmicdrift/kumiko-framework/files";
await runDevApp({
  files: { storageProvider: createInMemoryFileProvider() }, // dev only, gone on restart
  // keep your other options
});
```

4. With `bun dev` running, create a ZIP and download it:

```bash
TOKEN=$(curl -s localhost:4173/api/auth/login -H 'Content-Type: application/json' \
  -d '{"email":"admin@my-app.local","password":"changeme"}' | bun -e 'console.log((await Bun.stdin.json()).token)')
ID=$(curl -s localhost:4173/api/write -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"type":"document-export:write:zip","payload":{"documents":[{"name":"first.txt","text":"alpha"}]}}' \
  | bun -e 'console.log((await Bun.stdin.json()).data.id)')
curl -s localhost:4173/api/files/$ID -H "Authorization: Bearer $TOKEN" -o export.zip
unzip -p export.zip
```

The terminal prints `alpha`, the text inside the ZIP. For production, [choose a storage provider](#choose-storage).

## Do you need this?

| Your file | Use |
| --- | --- |
| Small enough for memory: an upload, a PDF, an attachment | `createFileRefFromBytes`, see [the PDF example](../../samples/recipes/pdf-audit-export) |
| A large export (ZIP, CSV) or a video | `createFileRefFromStream` |
| Word (`.docx`) or `.m4a` audio over 64 KiB | `createFileRefFromBytes`: Kumiko cannot [check these](#size-and-type-checks) while streaming |
| Many files in one download | [`createZipStream`](#put-many-files-into-one-zip) |

All of them come from `@cosmicdrift/kumiko-framework/files`.

## Put many files into one ZIP

Yield one entry per file. Kumiko opens them one after another.

```ts illustration source="samples/recipes/large-files-and-streams/src/feature.ts#zip-entries" {4}
async function* entriesOf(documents: readonly ExportDocument[]): AsyncIterable<ZipEntry> {
  for (const document of documents) {
    // A real app opens a stored file here.
    yield { path: document.name, open: async () => new Blob([document.text]).stream() };
  }
}
```

Pass the result to `createZipStream`, as the first example does. The [complete example](../../samples/recipes/large-files-and-streams) includes the test that downloads the ZIP.

## Let users seek in a video

Nothing to do: downloads answer range requests, so players can jump to any position.

## Details

<a id="whole-file"></a>

<a id="create-a-file-from-a-stream"></a>

<details>
<summary>The whole file src/features/document-export/feature.ts</summary>

```ts illustration source="samples/recipes/large-files-and-streams/src/feature.ts"
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import {
  createFileRefFromStream,
  createZipStream,
  type ZipEntry,
} from "@cosmicdrift/kumiko-framework/files";
import { z } from "zod";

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
    access: { roles: ["TenantAdmin", "User"] },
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

</details>

<a id="size-and-type-checks"></a>

<details>
<summary>Size limit, checksums and file type checks</summary>

- Size and SHA-256 are counted while writing. The upload ledger tracks the bytes through `ctx.services.files.writeUploadStream(key, source, mimeType)`.
- `maxSize` is enforced during the write. A stream over the limit fails with `file_too_large`, and the partial bytes are removed.
- The accept, declared-type and magic-byte checks read only the first 64 KiB. A ZIP-based type such as `docx` keeps its entries at the end of the file. It fails with `stream_unverifiable`, unless the whole stream fits into the first 64 KiB. An `.m4a` recording fails the same way. For those types use `createFileRefFromBytes`. A plain `.zip` file is not checked this way and streams fine.
- `attachTo`, `backup: false` and `keyCategory` work as they do for `createFileRefFromBytes`.

</details>

<a id="find-and-clean-up"></a>

<a id="mark-your-own-files-with-a-key-category"></a>

<details>
<summary>Find and clean up your own exports</summary>

`backup: false` keeps a throwaway file out of the backup. `keyCategory` (kebab-case, no slash) puts a segment into the storage key. The key becomes `<tenant>/~cat/<category>/...`, or `nobackup/<tenant>/~cat/<category>/...` with `backup: false`. Without a category the key is unchanged, and sweeps and tenant destroy treat categorized keys like any other.

`tenantKeyCategoryPrefix(tenantId, keyCategory, { backup: false })` returns the prefix. List it on the provider to find the throwaway files of your feature, for example to clean up old exports. An invalid category throws.

</details>

<a id="stream-a-zip"></a>

<details>
<summary>ZIP entries and limits</summary>

`createZipStream(entries)` takes an `AsyncIterable<ZipEntry>` and yields the archive as `AsyncIterable<Uint8Array>`. Hand it to a provider's `writeStream`. An entry has a `path` (slash-separated, UTF-8), an optional `mtime` and one body:

- `data`: an `AsyncIterable<Uint8Array>`. The entry is collected in memory, one entry at a time, so the local header carries the CRC32 and the size.
- `open`: a function that returns `Promise<ReadableStream<Uint8Array>>`. The entry is written while it is read, with a data descriptor (general-purpose bit 3), and nothing is buffered. Entries are opened one after another, never in parallel. A thrown error, or an error in the returned stream, aborts the whole archive with that error.

Limits: the archive uses STORE without compression and without ZIP64. Each entry and the whole archive stay below 4 GB, with at most 65535 entries. Readers that use the central directory (unzip, Finder, Windows, Python `zipfile`) open streamed entries. Readers that parse forward only, such as Java `ZipInputStream`, do not accept STORE with a data descriptor.

The user data export (`packages/bundled-features/src/user-data-rights/run-export-jobs.ts`) builds its bundle with `createZipStream` and writes it with `writeStream`.

</details>

<a id="byte-ranges-on-downloads"></a>

<details>
<summary>Range requests with your own storage provider</summary>

`GET /api/files/:id` and the shared download links answer byte-range requests. They send `Accept-Ranges: bytes`, answer a single `Range` with `206` and an unsatisfiable one with `416`. A declared `audio/*` or `video/*` type is kept, so native players can stream and seek. Markup such as HTML or SVG still goes out as `application/octet-stream`.

A storage provider takes part by setting `readsByteRanges: true` and honoring the optional `range` argument of `readStream`. The local, in-memory and S3 providers do. For any other provider the route reads the full stream and slices it, so a provider that ignores `range` never serves wrong bytes.

</details>

<a id="choose-storage"></a>

<a id="choose-the-file-provider-in-code"></a>

<details>
<summary>Choose the storage provider for production</summary>

Pass `fileStorage: { provider: "s3-env" }` to `runProdApp` in `bin/main.ts` and set the [S3 variables](/en/platform/production-configuration/#file-storage). Any S3-compatible bucket works. Production refuses the in-memory provider.

Boot checks that an app with file or image fields has a provider (rule `file-storage/provider-env-missing`). `fileStorage` sets it. You can also set `FILE_STORAGE_PROVIDER` in the environment, or pass the config override `file-foundation:config:provider` as `appOverrides` to `runProdApp`, `runDevApp`, `runWorkerApp` or `runBootstrap`. A non-empty override counts like the variable. With neither, the rule still rejects.

</details>
