// Options for `getSignedUrl`. `contentDisposition` lets the caller hint the
// browser to download-with-name vs inline-display (maps to ResponseContent-
// Disposition on S3). Keep the option-bag small and additive; provider impls
// that don't support a given hint should ignore it rather than error.
export type SignedUrlOptions = {
  readonly contentDisposition?: string;
};

// Options for `writeStream`. `mimeType` is a Content-Type hint analogous to
// `write`. `contentLength` is optional for providers that need a Length
// header (S3 multipart has a TransferManager and can work without it);
// local providers ignore both.
export type WriteStreamOptions = {
  readonly mimeType?: string;
  readonly contentLength?: number;
};

// Inclusive byte bounds, already validated against the object size by the caller.
export type ReadStreamRange = {
  readonly start: number;
  readonly end: number;
};

// Primitive storage contract: key+bytes in, bytes out. Metadata (fileName,
// mimeType, size) lives on the FileRef row — the provider only needs to
// shuttle bytes. `mimeType` on write() is a hint for providers that need a
// Content-Type header (S3/R2/…); local filesystems can ignore it.
//
// writeStream/readStream are required, not optional: user-data-export jobs
// need streams for large files, and providers can satisfy the contract with
// a single-chunk yield if they don't have a native stream API — an optional
// type here would let a provider skip them and fail silently in production
// the first time an export job hits it.
//
// list is required for the same reason: GDPR forget/tenant-destroy erasure
// needs to find derived/variant keys that were never tracked anywhere else
// (see derivatives-context) — an optional `list` would let a provider skip
// it and erasure would silently leave those binaries behind.
//
// getSignedUrl is optional — providers without native presigned-URL support
// (filesystem) leave it undefined; the route then returns 501 and the
// client falls back to streaming via GET /files/:id. Callers must
// feature-detect via `typeof provider.getSignedUrl === "function"`.
export type FileStorageProvider = {
  write(key: string, data: Uint8Array, mimeType?: string): Promise<void>;
  writeStream(
    key: string,
    source: AsyncIterable<Uint8Array>,
    options?: WriteStreamOptions,
  ): Promise<void>;
  read(key: string): Promise<Uint8Array>;
  // Declares that readStream honors `range`. Callers pass a range only to providers that set this
  // and otherwise slice the full stream, because an ignored range would serve wrong bytes.
  readonly readsByteRanges?: true;
  readStream(key: string, range?: ReadStreamRange): AsyncIterable<Uint8Array>;
  delete(key: string): Promise<void>;
  exists(key: string): Promise<boolean>;
  // Keys currently stored under `prefix` (prefix-match, not glob). Paginates
  // internally — callers get the full result set for however many pages the
  // backend needs, never a silently-truncated first page.
  list(prefix: string): Promise<readonly string[]>;
  getSignedUrl?(key: string, expiresInSeconds: number, options?: SignedUrlOptions): Promise<string>;
};
