// Audio duration straight from container headers, so transcription can be metered in
// seconds without decoding. Pure and dependency-free; malformed or unsupported input
// yields undefined and never throws, because a bad header must not fail a request.

const OPUS_GRANULE_RATE = 48_000;
const NANOSECONDS_PER_SECOND = 1_000_000_000;
const DEFAULT_WEBM_TIMECODE_SCALE = 1_000_000;
const ALL_ONES_GRANULE = 0xffff_ffff_ffff_ffffn;
const WAV_UNKNOWN_DATA_SIZE = 0xffff_ffff;
const RECORDER_BYTES_PER_SECOND = 3_000;
// A header claiming more than about a year is forged or broken; the byte floor takes over.
const MAX_MEASURED_SECONDS = 366 * 24 * 3600;
const MAX_EBML_UINT_BYTES = 8;

// The highest bit rate a legitimate recording of the format plausibly reaches. Audio of N bytes
// cannot be shorter than N / rate, whatever its header says: uncompressed 48 kHz stereo 16 bit for
// wav and flac, 128 kbps for the compressed containers.
const MAX_PLAUSIBLE_BYTES_PER_SECOND: Readonly<Record<string, number>> = {
  "audio/wav": 192_000,
  "audio/flac": 192_000,
};
const MAX_PLAUSIBLE_COMPRESSED_BYTES_PER_SECOND = 16_000;

/** Lower bound of the audio length from its size alone; a forged header cannot go below it. */
export function audioByteFloorSeconds(byteLength: number, mimeType: string): number {
  const rate =
    MAX_PLAUSIBLE_BYTES_PER_SECOND[normalizeAudioMimeType(mimeType)] ??
    MAX_PLAUSIBLE_COMPRESSED_BYTES_PER_SECOND;
  return Math.ceil(byteLength / rate);
}

export function normalizeAudioMimeType(mimeType: string): string {
  const base = mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
  return base === "audio/x-wav" ? "audio/wav" : base;
}

/** Fallback when no header duration exists: the recorder's 24 kbps rate. */
export function estimateAudioSecondsFromBytes(byteLength: number): number {
  return Math.ceil(byteLength / RECORDER_BYTES_PER_SECOND);
}

export function measureAudioSeconds(bytes: Uint8Array, mimeType: string): number | undefined {
  try {
    const seconds = measureByFormat(bytes, normalizeAudioMimeType(mimeType));
    return seconds !== undefined &&
      Number.isFinite(seconds) &&
      seconds >= 0 &&
      seconds <= MAX_MEASURED_SECONDS
      ? seconds
      : undefined;
  } catch {
    return undefined;
  }
}

function measureByFormat(bytes: Uint8Array, mimeType: string): number | undefined {
  switch (mimeType) {
    case "audio/wav":
      return measureWav(bytes);
    case "audio/ogg":
      return measureOgg(bytes);
    case "audio/webm":
      return measureWebm(bytes);
    case "audio/mp4":
      return measureMp4(bytes);
    case "audio/flac":
      return measureFlac(bytes);
    default:
      return undefined;
  }
}

function viewOf(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function tagAt(bytes: Uint8Array, position: number, length = 4): string {
  return String.fromCharCode(...bytes.subarray(position, position + length));
}

// =============================================================================
// WAV
// =============================================================================

function measureWav(bytes: Uint8Array): number | undefined {
  if (tagAt(bytes, 0) !== "RIFF" || tagAt(bytes, 8) !== "WAVE") return undefined;
  const view = viewOf(bytes);
  let byteRate = 0;
  let position = 12;
  while (position + 8 <= bytes.length) {
    const id = tagAt(bytes, position);
    const size = view.getUint32(position + 4, true);
    const body = position + 8;
    if (id === "fmt ") {
      // The client's byteRate is not trusted: it must agree with sampleRate * blockAlign.
      const sampleRate = view.getUint32(body + 4, true);
      const blockAlign = view.getUint16(body + 12, true);
      byteRate =
        view.getUint32(body + 8, true) === sampleRate * blockAlign ? sampleRate * blockAlign : 0;
    } else if (id === "data") {
      if (byteRate === 0) return undefined;
      const available = bytes.length - body;
      const declaredUnknown = size === 0 || size === WAV_UNKNOWN_DATA_SIZE;
      return (declaredUnknown ? available : Math.min(size, available)) / byteRate;
    }
    position = body + size + (size & 1);
  }
  return undefined;
}

// =============================================================================
// Ogg (Opus, Vorbis)
// =============================================================================

type OggStream =
  | { readonly codec: "opus"; readonly preSkip: number }
  | { readonly codec: "vorbis"; readonly sampleRate: number };

function readOggStream(bytes: Uint8Array): OggStream | undefined {
  if (tagAt(bytes, 0) !== "OggS") return undefined;
  const view = viewOf(bytes);
  const body = 27 + view.getUint8(26);
  if (tagAt(bytes, body, 8) === "OpusHead") {
    return { codec: "opus", preSkip: view.getUint16(body + 10, true) };
  }
  if (view.getUint8(body) === 1 && tagAt(bytes, body + 1, 6) === "vorbis") {
    return { codec: "vorbis", sampleRate: view.getUint32(body + 12, true) };
  }
  return undefined;
}

// An Ogg page is at most 27 + 255 + 255 * 255 bytes. The last page that completes a packet sits
// within a few pages of the end, so the search never scans a whole (hostile) file. Audio with no
// such page in the tail measures as undefined and the byte floor takes over.
const OGG_MAX_PAGE_BYTES = 65_307;
const OGG_TAIL_PAGES = 4;

// Byte compare: the backward scan visits ~260 kB, and allocating a string per position was slow.
function isOggPageStart(bytes: Uint8Array, position: number): boolean {
  return (
    bytes[position] === 0x4f &&
    bytes[position + 1] === 0x67 &&
    bytes[position + 2] === 0x67 &&
    bytes[position + 3] === 0x53
  );
}

function lastOggGranule(bytes: Uint8Array): number | undefined {
  const view = viewOf(bytes);
  const lowest = Math.max(0, bytes.length - OGG_TAIL_PAGES * OGG_MAX_PAGE_BYTES);
  for (let page = bytes.length - 27; page >= lowest; page--) {
    if (!isOggPageStart(bytes, page) || bytes[page + 4] !== 0) continue;
    const granule = view.getBigUint64(page + 6, true);
    if (granule !== ALL_ONES_GRANULE) return Number(granule);
  }
  return undefined;
}

function measureOgg(bytes: Uint8Array): number | undefined {
  const stream = readOggStream(bytes);
  const granule = lastOggGranule(bytes);
  if (stream === undefined || granule === undefined) return undefined;
  if (stream.codec === "opus") {
    return Math.max(0, granule - stream.preSkip) / OPUS_GRANULE_RATE;
  }
  return stream.sampleRate > 0 ? granule / stream.sampleRate : undefined;
}

// =============================================================================
// WebM (EBML)
// =============================================================================

const EBML_HEADER_ID = 0x1a45dfa3;
const EBML_SEGMENT_ID = 0x18538067;
const EBML_INFO_ID = 0x1549a966;
const EBML_CLUSTER_ID = 0x1f43b675;
const EBML_TIMECODE_SCALE_ID = 0x2ad7b1;
const EBML_DURATION_ID = 0x4489;
const EBML_CLUSTER_TIMECODE_ID = 0xe7;
const EBML_SIMPLE_BLOCK_ID = 0xa3;
const EBML_BLOCK_GROUP_ID = 0xa0;
const EBML_BLOCK_ID = 0xa1;
// Children of a Segment. An unknown-size Cluster ends where the next one of these begins.
const EBML_SEGMENT_CHILD_IDS: ReadonlySet<number> = new Set([
  0x114d9b74,
  EBML_INFO_ID,
  0x1654ae6b,
  EBML_CLUSTER_ID,
  0x1c53bb6b,
  0x1254c367,
  0x1043a770,
  0x1941a469,
]);
const UNKNOWN_SIZE = -1;

type EbmlElement = {
  readonly id: number;
  /** UNKNOWN_SIZE for the all-ones size MediaRecorder writes for live streams. */
  readonly size: number;
  readonly dataStart: number;
};

function leadingLength(firstByte: number): number {
  return Math.clz32(firstByte) - 24 + 1;
}

function readEbmlElement(bytes: Uint8Array, position: number): EbmlElement | undefined {
  const idFirst = bytes[position];
  if (idFirst === undefined || idFirst === 0) return undefined;
  const idLength = leadingLength(idFirst);
  if (idLength > 4) return undefined;
  let id = 0;
  for (let offset = 0; offset < idLength; offset++) {
    const byte = bytes[position + offset];
    if (byte === undefined) return undefined;
    id = id * 256 + byte;
  }
  const sizeStart = position + idLength;
  const sizeFirst = bytes[sizeStart];
  if (sizeFirst === undefined || sizeFirst === 0) return undefined;
  const sizeLength = leadingLength(sizeFirst);
  let size = sizeFirst & (0xff >> sizeLength);
  for (let offset = 1; offset < sizeLength; offset++) {
    const byte = bytes[sizeStart + offset];
    if (byte === undefined) return undefined;
    size = size * 256 + byte;
  }
  const allOnes = 2 ** (7 * sizeLength) - 1;
  return { id, size: size === allOnes ? UNKNOWN_SIZE : size, dataStart: sizeStart + sizeLength };
}

function elementEnd(element: EbmlElement, limit: number): number {
  return element.size === UNKNOWN_SIZE ? limit : Math.min(element.dataStart + element.size, limit);
}

// The length comes from the header: never loop on it unchecked, or one element claiming 2^40
// bytes keeps the event loop busy.
function readEbmlUint(bytes: Uint8Array, start: number, length: number): number | undefined {
  if (length > MAX_EBML_UINT_BYTES || start + length > bytes.length) return undefined;
  let value = 0;
  for (let offset = 0; offset < length; offset++)
    value = value * 256 + (bytes[start + offset] ?? 0);
  return value;
}

type WebmScan = {
  timecodeScale: number;
  infoDuration: number | undefined;
  maxTicks: number | undefined;
};

function scanWebmInfo(bytes: Uint8Array, start: number, end: number, scan: WebmScan): void {
  const view = viewOf(bytes);
  let position = start;
  while (position < end) {
    const child = readEbmlElement(bytes, position);
    // skip: unknown-size or malformed child: cannot walk further
    if (!child || child.size === UNKNOWN_SIZE) return;
    if (child.id === EBML_TIMECODE_SCALE_ID) {
      scan.timecodeScale = readEbmlUint(bytes, child.dataStart, child.size) ?? scan.timecodeScale;
    } else if (child.id === EBML_DURATION_ID) {
      if (child.size === 4) scan.infoDuration = view.getFloat32(child.dataStart, false);
      else if (child.size === 8) scan.infoDuration = view.getFloat64(child.dataStart, false);
    }
    position = child.dataStart + child.size;
  }
}

function noteBlockTicks(
  bytes: Uint8Array,
  start: number,
  end: number,
  clusterTimecode: number,
  scan: WebmScan,
): void {
  const first = bytes[start];
  // skip: no valid block header
  if (first === undefined || first === 0) return;
  const relativeAt = start + leadingLength(first);
  // skip: block too short to carry a timecode
  if (relativeAt + 2 > end) return;
  const ticks = clusterTimecode + viewOf(bytes).getInt16(relativeAt, false);
  if (scan.maxTicks === undefined || ticks > scan.maxTicks) scan.maxTicks = ticks;
}

// Returns where the Segment loop continues.
function scanWebmCluster(
  bytes: Uint8Array,
  cluster: EbmlElement,
  segmentEnd: number,
  scan: WebmScan,
): number {
  const end = elementEnd(cluster, segmentEnd);
  let clusterTimecode = 0;
  let position = cluster.dataStart;
  while (position < end) {
    const child = readEbmlElement(bytes, position);
    if (!child) return end;
    if (cluster.size === UNKNOWN_SIZE && EBML_SEGMENT_CHILD_IDS.has(child.id)) return position;
    if (child.size === UNKNOWN_SIZE) return end;
    const childEnd = Math.min(child.dataStart + child.size, end);
    if (child.id === EBML_CLUSTER_TIMECODE_ID) {
      clusterTimecode = readEbmlUint(bytes, child.dataStart, child.size) ?? clusterTimecode;
    } else if (child.id === EBML_SIMPLE_BLOCK_ID) {
      noteBlockTicks(bytes, child.dataStart, childEnd, clusterTimecode, scan);
    } else if (child.id === EBML_BLOCK_GROUP_ID) {
      let groupPosition = child.dataStart;
      while (groupPosition < childEnd) {
        const grandchild = readEbmlElement(bytes, groupPosition);
        if (!grandchild || grandchild.size === UNKNOWN_SIZE) break;
        const grandchildEnd = Math.min(grandchild.dataStart + grandchild.size, childEnd);
        if (grandchild.id === EBML_BLOCK_ID) {
          noteBlockTicks(bytes, grandchild.dataStart, grandchildEnd, clusterTimecode, scan);
        }
        groupPosition = grandchildEnd;
      }
    }
    position = childEnd;
  }
  return end;
}

function findWebmSegment(bytes: Uint8Array): EbmlElement | undefined {
  const header = readEbmlElement(bytes, 0);
  if (header?.id !== EBML_HEADER_ID || header.size === UNKNOWN_SIZE) return undefined;
  const segment = readEbmlElement(bytes, header.dataStart + header.size);
  return segment?.id === EBML_SEGMENT_ID ? segment : undefined;
}

function measureWebm(bytes: Uint8Array): number | undefined {
  const segment = findWebmSegment(bytes);
  if (!segment) return undefined;
  const segmentEnd = elementEnd(segment, bytes.length);
  const scan: WebmScan = {
    timecodeScale: DEFAULT_WEBM_TIMECODE_SCALE,
    infoDuration: undefined,
    maxTicks: undefined,
  };
  let position = segment.dataStart;
  while (position < segmentEnd) {
    const child = readEbmlElement(bytes, position);
    if (!child) break;
    if (child.id === EBML_CLUSTER_ID) {
      position = scanWebmCluster(bytes, child, segmentEnd, scan);
      continue;
    }
    if (child.size === UNKNOWN_SIZE) break;
    const childEnd = Math.min(child.dataStart + child.size, segmentEnd);
    if (child.id === EBML_INFO_ID) scanWebmInfo(bytes, child.dataStart, childEnd, scan);
    position = childEnd;
  }
  const ticks =
    scan.infoDuration !== undefined && scan.infoDuration > 0 ? scan.infoDuration : scan.maxTicks;
  return ticks === undefined ? undefined : (ticks * scan.timecodeScale) / NANOSECONDS_PER_SECOND;
}

// =============================================================================
// MP4 (progressive and fragmented)
// =============================================================================

type Mp4Box = { readonly type: string; readonly bodyStart: number; readonly end: number };

function* mp4Boxes(bytes: Uint8Array, start: number, end: number): Generator<Mp4Box> {
  const view = viewOf(bytes);
  let position = start;
  while (position + 8 <= end) {
    const size = view.getUint32(position, false);
    const type = tagAt(bytes, position + 4);
    const headerLength = size === 1 ? 16 : 8;
    const boxEnd =
      size === 0
        ? end
        : size === 1
          ? position + Number(view.getBigUint64(position + 8, false))
          : position + size;
    // skip: box size smaller than its own header: malformed
    if (boxEnd < position + headerLength) return;
    const clamped = Math.min(boxEnd, end);
    yield { type, bodyStart: position + headerLength, end: clamped };
    position = clamped;
  }
}

function findMp4Box(
  bytes: Uint8Array,
  parent: Mp4Box | undefined,
  type: string,
): Mp4Box | undefined {
  const start = parent ? parent.bodyStart : 0;
  const end = parent ? parent.end : bytes.length;
  for (const box of mp4Boxes(bytes, start, end)) if (box.type === type) return box;
  return undefined;
}

// mvhd and mdhd share the layout: timescale at +12 (v0) or +20 (v1), then the duration.
function readTimescaleAndDuration(
  view: DataView,
  body: number,
): { readonly timescale: number; readonly duration: number } {
  const version = view.getUint8(body);
  // All ones means "duration unknown" (ISO 14496-12), not a length.
  if (version === 1) {
    const duration = view.getBigUint64(body + 24, false);
    return {
      timescale: view.getUint32(body + 20, false),
      duration: duration === 0xffff_ffff_ffff_ffffn ? 0 : Number(duration),
    };
  }
  const duration = view.getUint32(body + 16, false);
  return {
    timescale: view.getUint32(body + 12, false),
    duration: duration === 0xffff_ffff ? 0 : duration,
  };
}

type Mp4Track = {
  readonly trackId: number;
  readonly timescale: number;
  readonly trexDefaultDuration: number;
};

function readFirstTrack(bytes: Uint8Array, moov: Mp4Box): Mp4Track | undefined {
  const view = viewOf(bytes);
  const trak = findMp4Box(bytes, moov, "trak");
  if (!trak) return undefined;
  const tkhd = findMp4Box(bytes, trak, "tkhd");
  const mdia = findMp4Box(bytes, trak, "mdia");
  const mdhd = mdia ? findMp4Box(bytes, mdia, "mdhd") : undefined;
  if (!tkhd || !mdhd) return undefined;
  const trackId = view.getUint32(
    tkhd.bodyStart + (view.getUint8(tkhd.bodyStart) === 1 ? 20 : 12),
    false,
  );
  const { timescale } = readTimescaleAndDuration(view, mdhd.bodyStart);
  let trexDefaultDuration = 0;
  const mvex = findMp4Box(bytes, moov, "mvex");
  if (mvex) {
    for (const box of mp4Boxes(bytes, mvex.bodyStart, mvex.end)) {
      if (box.type === "trex" && view.getUint32(box.bodyStart + 4, false) === trackId) {
        trexDefaultDuration = view.getUint32(box.bodyStart + 12, false);
      }
    }
  }
  return { trackId, timescale, trexDefaultDuration };
}

type TrackFragment = { readonly decodeTime: number | undefined; readonly duration: number };

/** The track-fragment header's default sample duration, or undefined when it belongs to another track. */
function readTfhdDefaultDuration(
  view: DataView,
  body: number,
  track: Mp4Track,
  inherited: number,
): number | undefined {
  if (view.getUint32(body + 4, false) !== track.trackId) return undefined;
  const flags = view.getUint32(body, false) & 0xff_ffff;
  let offset = body + 8;
  if (flags & 0x1) offset += 8;
  if (flags & 0x2) offset += 4;
  return flags & 0x8 ? view.getUint32(offset, false) : inherited;
}

function readTfdtDecodeTime(view: DataView, body: number): number {
  return view.getUint8(body) === 1
    ? Number(view.getBigUint64(body + 4, false))
    : view.getUint32(body + 4, false);
}

function readTrunDuration(view: DataView, box: Mp4Box, defaultDuration: number): number {
  const body = box.bodyStart;
  const flags = view.getUint32(body, false) & 0xff_ffff;
  const sampleCount = view.getUint32(body + 4, false);
  let offset = body + 8;
  if (flags & 0x1) offset += 4;
  if (flags & 0x4) offset += 4;
  if (!(flags & 0x100)) return sampleCount * defaultDuration;
  const stride = 4 + (flags & 0x200 ? 4 : 0) + (flags & 0x400 ? 4 : 0) + (flags & 0x800 ? 4 : 0);
  const samples = Math.min(sampleCount, Math.floor((box.end - offset) / stride));
  let duration = 0;
  for (let sample = 0; sample < samples; sample++) {
    duration += view.getUint32(offset + sample * stride, false);
  }
  return duration;
}

function readTrackFragment(
  bytes: Uint8Array,
  traf: Mp4Box,
  track: Mp4Track,
): TrackFragment | undefined {
  const view = viewOf(bytes);
  let defaultDuration = track.trexDefaultDuration;
  let decodeTime: number | undefined;
  let duration = 0;
  for (const box of mp4Boxes(bytes, traf.bodyStart, traf.end)) {
    if (box.type === "tfhd") {
      const headerDuration = readTfhdDefaultDuration(view, box.bodyStart, track, defaultDuration);
      if (headerDuration === undefined) return undefined;
      defaultDuration = headerDuration;
    } else if (box.type === "tfdt") {
      decodeTime = readTfdtDecodeTime(view, box.bodyStart);
    } else if (box.type === "trun") {
      duration += readTrunDuration(view, box, defaultDuration);
    }
  }
  return { decodeTime, duration };
}

function measureFragmentedMp4(
  bytes: Uint8Array,
  moov: Mp4Box,
  fragments: readonly Mp4Box[],
): number | undefined {
  const track = readFirstTrack(bytes, moov);
  if (!track || track.timescale <= 0) return undefined;
  let cursor = 0;
  for (const moof of fragments) {
    for (const box of mp4Boxes(bytes, moof.bodyStart, moof.end)) {
      if (box.type !== "traf") continue;
      const fragment = readTrackFragment(bytes, box, track);
      if (!fragment) continue;
      if (fragment.decodeTime !== undefined) cursor = fragment.decodeTime;
      cursor += fragment.duration;
    }
  }
  return cursor > 0 ? cursor / track.timescale : undefined;
}

function measureMp4(bytes: Uint8Array): number | undefined {
  const view = viewOf(bytes);
  let moov: Mp4Box | undefined;
  const fragments: Mp4Box[] = [];
  for (const box of mp4Boxes(bytes, 0, bytes.length)) {
    if (box.type === "moov") moov = box;
    else if (box.type === "moof") fragments.push(box);
  }
  if (!moov) return undefined;
  const mvhd = findMp4Box(bytes, moov, "mvhd");
  if (mvhd) {
    const { timescale, duration } = readTimescaleAndDuration(view, mvhd.bodyStart);
    if (timescale > 0 && duration > 0) return duration / timescale;
  }
  return fragments.length > 0 ? measureFragmentedMp4(bytes, moov, fragments) : undefined;
}

// =============================================================================
// FLAC
// =============================================================================

function measureFlac(bytes: Uint8Array): number | undefined {
  if (tagAt(bytes, 0) !== "fLaC") return undefined;
  if ((bytes[4] ?? 0xff) & 0x7f) return undefined;
  const view = viewOf(bytes);
  const info = 8;
  const sampleRate = (view.getUint16(info + 10, false) << 4) | (view.getUint8(info + 12) >> 4);
  const totalSamples =
    (view.getUint8(info + 13) & 0x0f) * 2 ** 32 + view.getUint32(info + 14, false);
  return sampleRate > 0 && totalSamples > 0 ? totalSamples / sampleRate : undefined;
}
