import { getTemporal } from "../time/index.ts";

// Pure-JS streaming ZIP builder without dependencies.
//
// **Format: STORE (no DEFLATE).** Avoiding compression keeps the implementation minimal:
//   - Storage providers (S3/R2) compress data on the wire (HTTP gzip).
//   - JSON snippets are small, and file binaries are often already compressed
//     (PNG/JPG/PDF/MP4/...).
//   - DEFLATE requires zlib and per-entry buffering, which defeats streaming.
//
// **Streaming:** The caller provides `AsyncIterable<ZipEntry>`. A `data` entry is collected in memory
// (one at a time); an `open` entry is written while it is read, with a data descriptor (bit 3).
// ZIP bytes are yielded chunk by chunk; the storage provider's writeStream consumes them directly.
//
// **ZIP standard:** APPNOTE.TXT v6.3.10 (April 2022). STORE method, no ZIP64
// (maximum 4 GB per entry and 65535 entries). ZIP64 support is needed before
// exporting a single file larger than 4 GB. The UTF-8 flag is enabled because
// filenames may contain non-ASCII characters.
//
// **CRC32:** Classic IEEE-802.3 polynomial (0xEDB88320), with a cached lookup table.

const ZIP_VERSION_NEEDED = 20; // 2.0 = STORE
const ZIP_METHOD_STORE = 0;

// Local file header signature: 0x04034b50 = "PK\x03\x04"
const LOCAL_FILE_HEADER_SIG = 0x04034b50;
// Central directory file header signature: 0x02014b50 = "PK\x01\x02"
const CENTRAL_DIR_HEADER_SIG = 0x02014b50;
// End of central directory record signature: 0x06054b50 = "PK\x05\x06"
const EOCD_SIG = 0x06054b50;

const VERSION_MADE_BY = 0x031e; // 0x03 = UNIX, 0x1e = ZIP 3.0

// General Purpose Flag Bit 11 (0x0800) enables UTF-8 encoding for filenames and comments.
// ASCII is valid UTF-8, while omitting the flag makes older ZIP tools interpret
// filenames as CP437, producing mojibake for non-ASCII characters such as umlauts.
const GENERAL_PURPOSE_FLAGS = 0x0800;

// Store UNIX file permissions in the high bytes of the external attributes.
// Without `(S_IFREG | 0644) << 16 = 0o100644 << 16 = 0x81a40000`, Info-ZIP
// extracts regular files with mode 0000, causing EACCES when they are read.
const UNIX_REGULAR_FILE_0644 = 0o100644 << 16; // 0x81a40000

// STORE without ZIP64 is limited to 4 GB per entry and 65535 entries.
// ZIP64 support is required before these limits can be exceeded.
const ZIP_MAX_ENTRY_SIZE = 0xffffffff; // uint32 → 4 GB
const ZIP_MAX_ENTRIES = 0xffff; // uint16 → 65535

// General Purpose Flag Bit 3 (0x0008): CRC32 and sizes are not in the local header
// but follow the data in a data descriptor, so a body can be written while it is read.
const STREAMED_FLAGS = GENERAL_PURPOSE_FLAGS | 0x0008;
const DATA_DESCRIPTOR_SIG = 0x08074b50;
const DATA_DESCRIPTOR_BYTES = 16;

type ZipEntryBase = {
  /** Path inside the ZIP, slash-separated and UTF-8 encoded (general-purpose flag bit 11). */
  readonly path: string;
  /**
   * Optional modification time. Defaults to the current time and uses the ZIP
   * MS-DOS format with two-second precision. Set the generation timestamp on
   * every entry when consistent audit-trail timestamps are required.
   */
  readonly mtime?: InstanceType<ReturnType<typeof getTemporal>["Instant"]>;
};

/** Body collected in memory (one entry at a time), CRC32 and sizes in the local header. */
export type ZipBufferedEntry = ZipEntryBase & {
  /** Body as an AsyncIterable; it may be generated lazily to avoid upfront memory use. */
  readonly data: AsyncIterable<Uint8Array>;
  readonly open?: never;
};

/** Body written while it is read: bit 3 plus data descriptor, nothing is buffered. */
export type ZipStreamedEntry = ZipEntryBase & {
  /**
   * Called when the entry's turn comes (entries are opened one after another, never
   * in parallel). A thrown error, or an error of the returned stream, aborts the whole archive.
   */
  readonly open: () => Promise<ReadableStream<Uint8Array>>;
  readonly data?: never;
};

export type ZipEntry = ZipBufferedEntry | ZipStreamedEntry;

/**
 * Creates a ZIP stream as `AsyncIterable<Uint8Array>`. The caller, such as
 * `FileStorageProvider.writeStream`, consumes the output chunk by chunk.
 *
 * Entries with `data` are collected in memory (one at a time) so the local header
 * carries CRC32 and size. Entries with `open` are streamed with a data descriptor
 * (bit 3), which needs no seeking in the output and no buffering; use them for
 * large bodies. Without ZIP64 each entry and the whole archive stay below 4 GB.
 *
 * Streamed entries are STORE with a data descriptor. Readers that use the central
 * directory (unzip, Finder, Windows, Python zipfile) handle them; readers that parse
 * forward only (e.g. Java ZipInputStream) do not accept STORE with a data descriptor.
 */
export async function* createZipStream(
  entries: AsyncIterable<ZipEntry>,
): AsyncIterable<Uint8Array> {
  const centralDirRecords: Uint8Array[] = [];
  let offset = 0; // Tracks the local-header offset for each central-directory entry

  for await (const entry of entries) {
    if (centralDirRecords.length >= ZIP_MAX_ENTRIES) {
      throw new Error(
        `ZIP archive exceeds ${ZIP_MAX_ENTRIES}-entry limit. ` +
          `Add ZIP64-support before exporting >${ZIP_MAX_ENTRIES} entries.`,
      );
    }
    const filenameBytes = new TextEncoder().encode(entry.path);
    const dosTime = toDosTime(entry.mtime ?? getTemporal().Now.instant());
    const entryOffset = offset;
    assertZipOffset(entry.path, entryOffset);
    let crc: number;
    let size: number;
    let flags: number;

    if (entry.open !== undefined) {
      flags = STREAMED_FLAGS;
      const lfh = localHeader(filenameBytes, dosTime, flags, 0, 0);
      yield lfh;
      offset += lfh.byteLength;
      let state = CRC32_INIT;
      size = 0;
      for await (const chunk of chunksOf(await entry.open())) {
        size += chunk.byteLength;
        assertEntrySize(entry.path, size);
        state = crc32Update(state, chunk);
        offset += chunk.byteLength;
        yield chunk;
      }
      crc = crc32Final(state);
      const descriptor = new Uint8Array(DATA_DESCRIPTOR_BYTES);
      const descriptorView = new DataView(descriptor.buffer);
      descriptorView.setUint32(0, DATA_DESCRIPTOR_SIG, true);
      descriptorView.setUint32(4, crc, true);
      descriptorView.setUint32(8, size, true);
      descriptorView.setUint32(12, size, true);
      yield descriptor;
      offset += descriptor.byteLength;
    } else {
      flags = GENERAL_PURPOSE_FLAGS;
      const body = await collectBody(entry.data);
      size = body.byteLength;
      // STORE without ZIP64 uses uint32 sizes. Fail early instead of allowing integer
      // wraparound to produce a corrupt ZIP with incorrect sizes.
      assertEntrySize(entry.path, size);
      crc = crc32Final(crc32Update(CRC32_INIT, body));
      const lfh = localHeader(filenameBytes, dosTime, flags, crc, size);
      yield lfh;
      yield body;
      offset += lfh.byteLength + body.byteLength;
    }

    // Keep central-directory entries until all file bodies have been emitted.
    const cdh = new Uint8Array(46 + filenameBytes.byteLength);
    const cdhView = new DataView(cdh.buffer);
    cdhView.setUint32(0, CENTRAL_DIR_HEADER_SIG, true);
    cdhView.setUint16(4, VERSION_MADE_BY, true);
    cdhView.setUint16(6, ZIP_VERSION_NEEDED, true);
    cdhView.setUint16(8, flags, true);
    cdhView.setUint16(10, ZIP_METHOD_STORE, true);
    cdhView.setUint16(12, dosTime.time, true);
    cdhView.setUint16(14, dosTime.date, true);
    cdhView.setUint32(16, crc, true);
    cdhView.setUint32(20, size, true);
    cdhView.setUint32(24, size, true);
    cdhView.setUint16(28, filenameBytes.byteLength, true);
    cdhView.setUint16(30, 0, true); // extra field length
    cdhView.setUint16(32, 0, true); // comment length
    cdhView.setUint16(34, 0, true); // disk number start
    cdhView.setUint16(36, 0, true); // internal file attrs
    cdhView.setUint32(38, UNIX_REGULAR_FILE_0644, true);
    cdhView.setUint32(42, entryOffset, true); // local-header-offset
    cdh.set(filenameBytes, 46);
    centralDirRecords.push(cdh);
  }

  // Central directory: all entries back to back.
  const centralDirStart = offset;
  assertZipOffset("central directory", centralDirStart);
  let centralDirSize = 0;
  for (const record of centralDirRecords) {
    yield record;
    centralDirSize += record.byteLength;
  }

  // EOCD (End Of Central Directory)
  const eocd = new Uint8Array(22);
  const eocdView = new DataView(eocd.buffer);
  eocdView.setUint32(0, EOCD_SIG, true);
  eocdView.setUint16(4, 0, true); // disk number
  eocdView.setUint16(6, 0, true); // disk where central-dir starts
  eocdView.setUint16(8, centralDirRecords.length, true); // entries on this disk
  eocdView.setUint16(10, centralDirRecords.length, true); // total entries
  eocdView.setUint32(12, centralDirSize, true);
  eocdView.setUint32(16, centralDirStart, true);
  eocdView.setUint16(20, 0, true); // .zip comment length
  yield eocd;
}

// ponytail: local-header and central-directory offsets are uint32, so the archive caps at 4 GiB; upgrade path is ZIP64.
export function assertZipOffset(what: string, offset: number): void {
  if (offset > ZIP_MAX_ENTRY_SIZE) {
    throw new Error(
      `ZIP archive exceeds 4 GB at "${what}" (offset ${offset}). ` +
        `Without ZIP64 the archive caps at uint32 offsets. Add ZIP64-support before exporting more.`,
    );
  }
}

function assertEntrySize(path: string, size: number): void {
  if (size > ZIP_MAX_ENTRY_SIZE) {
    throw new Error(
      `ZIP-Entry "${path}" exceeds 4 GB limit (${size} bytes). ` +
        `STORE-mode without ZIP64-extension caps at uint32. ` +
        `Add ZIP64-support before exporting >4 GB single-files.`,
    );
  }
}

function localHeader(
  filenameBytes: Uint8Array,
  dosTime: { date: number; time: number },
  flags: number,
  crc: number,
  size: number,
): Uint8Array {
  const lfh = new Uint8Array(30 + filenameBytes.byteLength);
  const view = new DataView(lfh.buffer);
  view.setUint32(0, LOCAL_FILE_HEADER_SIG, true);
  view.setUint16(4, ZIP_VERSION_NEEDED, true);
  view.setUint16(6, flags, true);
  view.setUint16(8, ZIP_METHOD_STORE, true);
  view.setUint16(10, dosTime.time, true);
  view.setUint16(12, dosTime.date, true);
  view.setUint32(14, crc, true);
  view.setUint32(18, size, true); // compressed size = uncompressed (STORE)
  view.setUint32(22, size, true);
  view.setUint16(26, filenameBytes.byteLength, true);
  view.setUint16(28, 0, true); // extra field length
  lfh.set(filenameBytes, 30);
  return lfh;
}

async function* chunksOf(source: ReadableStream<Uint8Array>): AsyncGenerator<Uint8Array> {
  const reader = source.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      yield value;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

async function collectBody(source: AsyncIterable<Uint8Array>): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of source) {
    chunks.push(chunk);
    total += chunk.byteLength;
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out;
}

// CRC32 — IEEE-802.3-Polynom (0xEDB88320, reversed). Lookup-Table einmal.
let CRC32_TABLE: Uint32Array | null = null;
function buildCrcTable(): Uint32Array {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
}

const CRC32_INIT = 0xffffffff;

function crc32Update(state: number, data: Uint8Array): number {
  if (!CRC32_TABLE) CRC32_TABLE = buildCrcTable();
  let crc = state;
  for (let i = 0; i < data.byteLength; i++) {
    const byte = data[i] ?? 0;
    const idx = (crc ^ byte) & 0xff;
    crc = ((CRC32_TABLE[idx] ?? 0) ^ (crc >>> 8)) >>> 0;
  }
  return crc;
}

function crc32Final(state: number): number {
  return (state ^ 0xffffffff) >>> 0;
}

// MS-DOS date and time encoding for ZIP headers.
// Date: bits 9-15 = year - 1980, 5-8 = month, 0-4 = day.
// Time: bits 11-15 = hour, 5-10 = minute, 0-4 = second / 2.
//
// **UTC** instead of the local time zone: in a GDPR context the ZIP mtime is
// part of the data-access export. Different server time zones would otherwise produce
// different values for the same generation instant, causing audit drift. UTC is
// used for server-side timestamps throughout the repository.
function toDosTime(i: InstanceType<ReturnType<typeof getTemporal>["Instant"]>): {
  date: number;
  time: number;
} {
  const dt = i.toZonedDateTimeISO("UTC");
  const year = dt.year;
  const date =
    (((Math.max(year - 1980, 0) & 0x7f) << 9) | ((dt.month & 0x0f) << 5) | (dt.day & 0x1f)) >>> 0;
  const time =
    (((dt.hour & 0x1f) << 11) | ((dt.minute & 0x3f) << 5) | ((dt.second >> 1) & 0x1f)) >>> 0;
  return { date, time };
}
