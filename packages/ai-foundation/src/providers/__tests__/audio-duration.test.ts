// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// Synthetic container fixtures built byte by byte: ffmpeg is not available in CI, and the
// expected seconds follow from the numbers put into the headers.

import { describe, expect, test } from "bun:test";
import {
  audioByteFloorSeconds,
  estimateAudioSecondsFromBytes,
  measureAudioSeconds,
} from "../audio-duration.ts";

const ascii = (text: string): Uint8Array => new TextEncoder().encode(text);
const concat = (...parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
};
const uint = (value: number | bigint, byteLength: number, littleEndian: boolean): Uint8Array => {
  const out = new Uint8Array(byteLength);
  let rest = BigInt(value);
  for (let index = 0; index < byteLength; index++) {
    out[littleEndian ? index : byteLength - 1 - index] = Number(rest & 0xffn);
    rest >>= 8n;
  }
  return out;
};
const le = (value: number | bigint, byteLength: number) => uint(value, byteLength, true);
const be = (value: number | bigint, byteLength: number) => uint(value, byteLength, false);

// =============================================================================
// WAV
// =============================================================================

function wav(options: {
  byteRate: number;
  dataBytes: number;
  declaredDataSize?: number;
}): Uint8Array {
  const fmt = concat(
    le(1, 2),
    le(1, 2),
    le(16_000, 4),
    le(options.byteRate, 4),
    le(2, 2),
    le(16, 2),
  );
  return concat(
    ascii("RIFF"),
    le(36 + options.dataBytes, 4),
    ascii("WAVE"),
    ascii("fmt "),
    le(fmt.length, 4),
    fmt,
    ascii("data"),
    le(options.declaredDataSize ?? options.dataBytes, 4),
    new Uint8Array(options.dataBytes),
  );
}

describe("wav", () => {
  test("data size over byte rate", () => {
    expect(measureAudioSeconds(wav({ byteRate: 32_000, dataBytes: 96_000 }), "audio/wav")).toBe(3);
  });

  test("audio/x-wav is the same format", () => {
    expect(measureAudioSeconds(wav({ byteRate: 32_000, dataBytes: 48_000 }), "audio/x-wav")).toBe(
      1.5,
    );
  });

  test("a streamed file with an unknown data size counts the bytes that are there", () => {
    const bytes = wav({ byteRate: 32_000, dataBytes: 64_000, declaredDataSize: 0xffff_ffff });
    expect(measureAudioSeconds(bytes, "audio/wav")).toBe(2);
  });

  test("a declared size beyond the file cannot claim more audio than exists", () => {
    const bytes = wav({ byteRate: 32_000, dataBytes: 32_000, declaredDataSize: 3_200_000 });
    expect(measureAudioSeconds(bytes, "audio/wav")).toBe(1);
  });

  test("a byte rate that disagrees with sampleRate * blockAlign is unknown, not trusted", () => {
    expect(
      measureAudioSeconds(wav({ byteRate: 32_000_000, dataBytes: 96_000 }), "audio/wav"),
    ).toBeUndefined();
    expect(
      measureAudioSeconds(wav({ byteRate: 1, dataBytes: 96_000 }), "audio/wav"),
    ).toBeUndefined();
  });

  test("a mime type parameter is ignored", () => {
    expect(
      measureAudioSeconds(wav({ byteRate: 32_000, dataBytes: 32_000 }), "Audio/WAV; codecs=1"),
    ).toBe(1);
  });
});

// =============================================================================
// Ogg
// =============================================================================

function oggPage(granule: bigint, body: Uint8Array): Uint8Array {
  return concat(
    ascii("OggS"),
    Uint8Array.of(0, 0),
    le(granule, 8),
    le(1, 4),
    le(0, 4),
    le(0, 4),
    Uint8Array.of(1, body.length),
    body,
  );
}

const ALL_ONES = 0xffff_ffff_ffff_ffffn;

describe("ogg", () => {
  const opusHead = (preSkip: number) =>
    concat(
      ascii("OpusHead"),
      Uint8Array.of(1, 1),
      le(preSkip, 2),
      le(48_000, 4),
      le(0, 2),
      Uint8Array.of(0),
    );
  const vorbisHead = (sampleRate: number) =>
    concat(Uint8Array.of(1), ascii("vorbis"), le(0, 4), Uint8Array.of(1), le(sampleRate, 4));

  test("opus: last granule minus pre-skip at 48 kHz", () => {
    const bytes = concat(
      oggPage(0n, opusHead(312)),
      oggPage(48_000n, new Uint8Array(4)),
      oggPage(96_312n, new Uint8Array(4)),
    );
    expect(measureAudioSeconds(bytes, "audio/ogg")).toBe(2);
  });

  test("opus: a final page without a granule position falls back to the page before", () => {
    const bytes = concat(
      oggPage(0n, opusHead(0)),
      oggPage(72_000n, new Uint8Array(4)),
      oggPage(ALL_ONES, new Uint8Array(4)),
    );
    expect(measureAudioSeconds(bytes, "audio/ogg")).toBe(1.5);
  });

  test("vorbis: granule over the identification header's sample rate", () => {
    const bytes = concat(oggPage(0n, vorbisHead(44_100)), oggPage(88_200n, new Uint8Array(4)));
    expect(measureAudioSeconds(bytes, "audio/ogg")).toBe(2);
  });

  test("an ogg stream that is neither opus nor vorbis is unknown", () => {
    const bytes = concat(oggPage(0n, ascii("\x7fFLAC....")), oggPage(1000n, new Uint8Array(4)));
    expect(measureAudioSeconds(bytes, "audio/ogg")).toBeUndefined();
  });
});

// =============================================================================
// WebM
// =============================================================================

const ebmlId = (id: number): Uint8Array => {
  const length = id > 0xffffff ? 4 : id > 0xffff ? 3 : id > 0xff ? 2 : 1;
  return be(id, length);
};
const ebmlSize = (size: number): Uint8Array => {
  if (size < 0x7f) return Uint8Array.of(0x80 | size);
  return concat(Uint8Array.of(0x40 | (size >> 8)), Uint8Array.of(size & 0xff));
};
const UNKNOWN_SIZE_8 = Uint8Array.of(0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff);
const element = (id: number, ...children: Uint8Array[]): Uint8Array => {
  const body = concat(...children);
  return concat(ebmlId(id), ebmlSize(body.length), body);
};
const unknownSizeElement = (id: number, ...children: Uint8Array[]): Uint8Array =>
  concat(ebmlId(id), UNKNOWN_SIZE_8, ...children);
const uintElement = (id: number, value: number): Uint8Array =>
  element(id, value > 0xff ? be(value, 2) : be(value, 1));
const simpleBlock = (relativeTimecode: number): Uint8Array =>
  element(
    0xa3,
    Uint8Array.of(0x81),
    be(relativeTimecode & 0xffff, 2),
    Uint8Array.of(0x80),
    new Uint8Array(3),
  );

const EBML_HEADER = element(0x1a45dfa3, element(0x4282, ascii("webm")));

describe("webm", () => {
  test("uses the Info Duration scaled by TimecodeScale when present", () => {
    const info = element(
      0x1549a966,
      element(0x2ad7b1, be(1_000_000, 4)),
      element(0x4489, new Uint8Array(new Float32Array([2500]).buffer).reverse()),
    );
    const bytes = concat(EBML_HEADER, element(0x18538067, info));
    expect(measureAudioSeconds(bytes, "audio/webm")).toBe(2.5);
  });

  test("honours a non-default TimecodeScale", () => {
    const info = element(
      0x1549a966,
      element(0x2ad7b1, be(500_000, 4)),
      element(0x4489, new Uint8Array(new Float64Array([6000]).buffer).reverse()),
    );
    const bytes = concat(EBML_HEADER, element(0x18538067, info));
    expect(measureAudioSeconds(bytes, "audio/webm")).toBe(3);
  });

  test("recorder output: unknown-size Segment and Clusters, no Duration, takes the last block", () => {
    const firstCluster = unknownSizeElement(
      0x1f43b675,
      uintElement(0xe7, 0),
      simpleBlock(0),
      simpleBlock(20),
      simpleBlock(40),
    );
    const secondCluster = unknownSizeElement(
      0x1f43b675,
      uintElement(0xe7, 1000),
      simpleBlock(0),
      simpleBlock(20),
    );
    const bytes = concat(
      EBML_HEADER,
      unknownSizeElement(
        0x18538067,
        element(0x1549a966, element(0x2ad7b1, be(1_000_000, 4))),
        firstCluster,
        secondCluster,
      ),
    );
    expect(measureAudioSeconds(bytes, "audio/webm;codecs=opus")).toBe(1.02);
  });

  test("blocks inside a BlockGroup count too, and a Cues element ends an unknown-size Cluster", () => {
    const cluster = unknownSizeElement(
      0x1f43b675,
      uintElement(0xe7, 300),
      element(
        0xa0,
        element(0xa1, Uint8Array.of(0x81), be(50, 2), Uint8Array.of(0x00), new Uint8Array(2)),
      ),
    );
    const cues = element(0x1c53bb6b, new Uint8Array(4));
    const bytes = concat(EBML_HEADER, element(0x18538067, cluster, cues));
    expect(measureAudioSeconds(bytes, "audio/webm")).toBe(0.35);
  });

  test("a file cut in the middle of a block still measures what precedes it", () => {
    const cluster = unknownSizeElement(
      0x1f43b675,
      uintElement(0xe7, 0),
      simpleBlock(0),
      simpleBlock(40),
    );
    const bytes = concat(EBML_HEADER, unknownSizeElement(0x18538067, cluster));
    expect(measureAudioSeconds(bytes.subarray(0, bytes.length - 6), "audio/webm")).toBe(0);
  });

  test("no Info and no blocks is unknown", () => {
    const bytes = concat(EBML_HEADER, element(0x18538067, element(0x1654ae6b, new Uint8Array(6))));
    expect(measureAudioSeconds(bytes, "audio/webm")).toBeUndefined();
  });
});

// =============================================================================
// MP4
// =============================================================================

const box = (type: string, ...children: Uint8Array[]): Uint8Array => {
  const body = concat(...children);
  return concat(be(8 + body.length, 4), ascii(type), body);
};
const fullBox = (
  type: string,
  version: number,
  flags: number,
  ...children: Uint8Array[]
): Uint8Array => box(type, Uint8Array.of(version), be(flags, 3), ...children);
const mvhd = (timescale: number, duration: number) =>
  fullBox("mvhd", 0, 0, be(0, 4), be(0, 4), be(timescale, 4), be(duration, 4), new Uint8Array(80));
const tkhd = (trackId: number) =>
  fullBox("tkhd", 0, 3, be(0, 4), be(0, 4), be(trackId, 4), new Uint8Array(68));
const mdhd = (timescale: number, duration: number) =>
  fullBox("mdhd", 0, 0, be(0, 4), be(0, 4), be(timescale, 4), be(duration, 4), be(0, 4));
const trak = (trackId: number, timescale: number) =>
  box("trak", tkhd(trackId), box("mdia", mdhd(timescale, 0)));

describe("mp4", () => {
  test("an all-ones mvhd duration means unknown, not 49 days of audio", () => {
    const bytes = concat(
      box("ftyp", ascii("isom"), be(0, 4)),
      box("mdat", new Uint8Array(20)),
      box("moov", mvhd(1000, 0xffff_ffff)),
    );
    expect(measureAudioSeconds(bytes, "audio/mp4") ?? 0).toBeLessThan(1);
  });

  test("progressive: mvhd duration over timescale", () => {
    const bytes = concat(
      box("ftyp", ascii("isom"), be(0, 4)),
      box("mdat", new Uint8Array(20)),
      box("moov", mvhd(1000, 4500)),
    );
    expect(measureAudioSeconds(bytes, "audio/mp4")).toBe(4.5);
  });

  const trex = (trackId: number, defaultDuration: number) =>
    fullBox("trex", 0, 0, be(trackId, 4), be(1, 4), be(defaultDuration, 4), be(0, 4), be(0, 4));
  const trun = (durations: readonly number[]) =>
    fullBox(
      "trun",
      0,
      0x100 | 0x200,
      be(durations.length, 4),
      ...durations.flatMap((d) => [be(d, 4), be(100, 4)]),
    );
  const tfhd = (trackId: number) => fullBox("tfhd", 0, 0x020000, be(trackId, 4));
  const tfdt = (time: number) => fullBox("tfdt", 0, 0, be(time, 4));

  test("fragmented: sums trun sample durations over the mdhd timescale when mvhd has none", () => {
    const moov = box("moov", mvhd(1000, 0), trak(1, 48_000), box("mvex", trex(1, 1024)));
    const fragment = (durations: readonly number[]) =>
      box("moof", fullBox("mfhd", 0, 0, be(1, 4)), box("traf", tfhd(1), trun(durations)));
    const bytes = concat(
      box("ftyp", ascii("iso5"), be(0, 4)),
      moov,
      fragment([24_000, 24_000]),
      box("mdat", new Uint8Array(8)),
      fragment([48_000]),
      box("mdat", new Uint8Array(8)),
    );
    expect(measureAudioSeconds(bytes, "audio/mp4")).toBe(2);
  });

  test("fragmented: a trun without durations takes the trex default", () => {
    const moov = box("moov", mvhd(1000, 0), trak(1, 48_000), box("mvex", trex(1, 1024)));
    const trunNoDurations = fullBox("trun", 0, 0, be(47, 4));
    const bytes = concat(
      moov,
      box("moof", box("traf", tfhd(1), trunNoDurations)),
      box("mdat", new Uint8Array(8)),
    );
    expect(measureAudioSeconds(bytes, "audio/mp4")).toBe((47 * 1024) / 48_000);
  });

  test("fragmented: the last tfdt plus its own durations wins over a sum from the start", () => {
    const moov = box("moov", mvhd(1000, 0), trak(1, 1000), box("mvex", trex(1, 0)));
    const bytes = concat(
      moov,
      box("moof", box("traf", tfhd(1), tfdt(0), trun([1000]))),
      box("moof", box("traf", tfhd(1), tfdt(5000), trun([1000, 500]))),
    );
    expect(measureAudioSeconds(bytes, "audio/mp4")).toBe(6.5);
  });

  test("fragmented: a second track's fragments are ignored", () => {
    const moov = box("moov", mvhd(1000, 0), trak(1, 1000), box("mvex", trex(1, 0)));
    const bytes = concat(
      moov,
      box("moof", box("traf", tfhd(1), trun([2000])), box("traf", tfhd(2), trun([9000]))),
    );
    expect(measureAudioSeconds(bytes, "audio/mp4")).toBe(2);
  });
});

// =============================================================================
// FLAC
// =============================================================================

function flac(sampleRate: number, totalSamples: number): Uint8Array {
  const packed = (BigInt(sampleRate) << 44n) | (0n << 41n) | (15n << 36n) | BigInt(totalSamples);
  return concat(
    ascii("fLaC"),
    Uint8Array.of(0x80, 0, 0, 34),
    be(4096, 2),
    be(4096, 2),
    be(0, 3),
    be(0, 3),
    be(packed, 8),
    new Uint8Array(16),
  );
}

describe("flac", () => {
  test("STREAMINFO total samples over sample rate", () => {
    expect(measureAudioSeconds(flac(44_100, 441_000), "audio/flac")).toBe(10);
  });

  test("a stream with an unknown total sample count is unknown", () => {
    expect(measureAudioSeconds(flac(44_100, 0), "audio/flac")).toBeUndefined();
  });
});

// =============================================================================
// Garbage in
// =============================================================================

describe("unparsable input", () => {
  const formats = ["audio/wav", "audio/ogg", "audio/webm", "audio/mp4", "audio/flac"] as const;
  const validFixtures: Readonly<Record<(typeof formats)[number], Uint8Array>> = {
    "audio/wav": wav({ byteRate: 32_000, dataBytes: 320 }),
    "audio/ogg": concat(
      oggPage(0n, ascii("OpusHead\x01\x01\x00\x00")),
      oggPage(48_000n, new Uint8Array(4)),
    ),
    "audio/webm": concat(
      EBML_HEADER,
      element(0x18538067, element(0x1549a966, element(0x4489, be(0, 4)))),
    ),
    "audio/mp4": concat(box("moov", mvhd(1000, 1000))),
    "audio/flac": flac(44_100, 44_100),
  };

  test("empty input is unknown for every format", () => {
    for (const format of formats)
      expect(measureAudioSeconds(new Uint8Array(0), format)).toBeUndefined();
  });

  test("random bytes are unknown for every format", () => {
    let seed = 12_345;
    const noise = Uint8Array.from({ length: 512 }, () => {
      seed = (seed * 1_103_515_245 + 12_345) & 0x7fff_ffff;
      return seed & 0xff;
    });
    for (const format of formats) expect(measureAudioSeconds(noise, format)).toBeUndefined();
  });

  test("every truncation of a valid file returns a number or undefined and never throws", () => {
    for (const format of formats) {
      const valid = validFixtures[format];
      for (let length = 0; length < valid.length; length++) {
        const result = measureAudioSeconds(valid.subarray(0, length), format);
        expect(result === undefined || Number.isFinite(result)).toBe(true);
      }
    }
  });

  test("a truncated header that cannot hold the duration is unknown", () => {
    expect(
      measureAudioSeconds(wav({ byteRate: 32_000, dataBytes: 320 }).subarray(0, 30), "audio/wav"),
    ).toBeUndefined();
    expect(measureAudioSeconds(flac(44_100, 44_100).subarray(0, 20), "audio/flac")).toBeUndefined();
  });

  test("mp3 and unknown mime types are unknown", () => {
    expect(measureAudioSeconds(new Uint8Array(100), "audio/mpeg")).toBeUndefined();
    expect(
      measureAudioSeconds(wav({ byteRate: 32_000, dataBytes: 320 }), "video/x-unknown"),
    ).toBeUndefined();
  });

  test("an EBML element that claims a huge size does not loop or throw", () => {
    const bytes = concat(
      EBML_HEADER,
      concat(ebmlId(0x18538067), Uint8Array.of(0x01, 0x00, 0xff, 0xff, 0xff, 0xff, 0xff, 0xfe)),
    );
    expect(measureAudioSeconds(bytes, "audio/webm")).toBeUndefined();
  });
});

describe("hostile headers", () => {
  const eightByteSize = (value: number) => concat(Uint8Array.of(0x01), be(value, 7));
  const HUGE = 2 ** 40;

  test("a TimecodeScale claiming 2^40 bytes returns at once instead of looping over them", () => {
    const info = concat(ebmlId(0x1549a966), ebmlSize(64), ebmlId(0x2ad7b1), eightByteSize(HUGE));
    const bytes = concat(EBML_HEADER, element(0x18538067, info));
    const seconds = measureAudioSeconds(bytes, "audio/webm");
    expect(seconds).toBeUndefined();
  });

  test("a Cluster timecode claiming 2^40 bytes returns at once", () => {
    const cluster = unknownSizeElement(0x1f43b675, concat(ebmlId(0xe7), eightByteSize(HUGE)));
    const bytes = concat(EBML_HEADER, unknownSizeElement(0x18538067, cluster));
    const seconds = measureAudioSeconds(bytes, "audio/webm");
    expect(seconds).toBeUndefined();
  });

  test("a timecode wider than 8 bytes is dropped, the default scale stays", () => {
    const info = element(0x1549a966, element(0x2ad7b1, new Uint8Array(9).fill(1)));
    const cluster = unknownSizeElement(0x1f43b675, uintElement(0xe7, 0), simpleBlock(1000));
    const bytes = concat(EBML_HEADER, unknownSizeElement(0x18538067, info, cluster));
    expect(measureAudioSeconds(bytes, "audio/webm")).toBe(1);
  });

  test("a header claiming more than a year of audio is unknown", () => {
    const info = element(
      0x1549a966,
      element(0x2ad7b1, be(1_000_000, 4)),
      element(0x4489, new Uint8Array(new Float64Array([1e18]).buffer).reverse()),
    );
    const bytes = concat(EBML_HEADER, element(0x18538067, info));
    expect(measureAudioSeconds(bytes, "audio/webm")).toBeUndefined();
  });

  test("a large file without any Ogg page only searches the tail", () => {
    const bytes = new Uint8Array(40_000_000).fill(0x4f);
    const started = performance.now();
    const seconds = measureAudioSeconds(bytes, "audio/ogg");
    const ms = performance.now() - started;
    expect(seconds).toBeUndefined();
    // Whole-file scanning of 40 MB takes seconds; the tail search takes well under a millisecond.
    expect(ms).toBeLessThan(250);
  });
});

describe("audioByteFloorSeconds", () => {
  test("wav and flac allow 192 kB/s, everything else 16 kB/s, rounded up", () => {
    expect(audioByteFloorSeconds(192_000, "audio/wav")).toBe(1);
    expect(audioByteFloorSeconds(192_001, "audio/x-wav")).toBe(2);
    expect(audioByteFloorSeconds(384_000, "audio/flac")).toBe(2);
    expect(audioByteFloorSeconds(160_000, "audio/webm;codecs=opus")).toBe(10);
    expect(audioByteFloorSeconds(160_000, "audio/mpeg")).toBe(10);
    expect(audioByteFloorSeconds(0, "audio/webm")).toBe(0);
  });
});

describe("estimateAudioSecondsFromBytes", () => {
  test("is the byte count over the recorder's 24 kbps, rounded up", () => {
    expect(estimateAudioSecondsFromBytes(0)).toBe(0);
    expect(estimateAudioSecondsFromBytes(3_000)).toBe(1);
    expect(estimateAudioSecondsFromBytes(3_001)).toBe(2);
  });
});
