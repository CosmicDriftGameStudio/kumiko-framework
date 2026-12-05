---
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-framework": patch
---

`createFileRefFromStream(ctx, { fileName, mimeType, stream, maxSize?, attachTo?, backup? })` creates a fileRef from a `ReadableStream<Uint8Array>` without holding the file in memory; `ctx.services.files.writeUploadStream(key, source, mimeType)` is its ledger-tracked storage primitive.

<!-- kumiko-changes
feature: framework
type: improvement
title: createFileRefFromStream for files too big to buffer
detail: createFileRefFromStream (from @cosmicdrift/kumiko-framework/files) takes the same input as createFileRefFromBytes with `stream: ReadableStream<Uint8Array>` instead of `data`. The bytes go through the provider's writeStream (also tracked by the upload ledger, via the new FileContext.writeUploadStream); size and sha256 are counted while writing. The accept, declared-type and magic-byte checks read the first 64 KiB of the stream (a ZIP-based type like docx, whose entries sit at the end of the file, is rejected with stream_unverifiable unless the whole stream fits that head; use createFileRefFromBytes for those), and maxSize is enforced while writing: a stream over the limit is rejected with file_too_large and its partial bytes are removed. Handlers that build large exports no longer need the whole file in memory.
-->
