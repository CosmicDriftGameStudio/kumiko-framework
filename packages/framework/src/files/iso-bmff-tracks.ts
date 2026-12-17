const BOX_HEADER_BYTES = 8;
const LARGE_BOX_HEADER_BYTES = 16;
// version and flags (4 bytes) plus pre_defined (4 bytes) come before handler_type in an hdlr box.
const HANDLER_TYPE_OFFSET = 8;
const FOUR_CC_BYTES = 4;

const CHILD_CONTAINER: Readonly<Record<string, string>> = { moov: "trak", trak: "mdia" };
const SOUND_HANDLER = "soun";
// Not a handler type: marks a container that reaches past the available bytes, so its tracks are unknown.
const CUT_OFF_CONTAINER = "cut-off";

type Box = {
  readonly type: string;
  readonly bodyStart: number;
  readonly end: number;
  readonly cutOff: boolean;
};

function* boxesBetween(view: DataView, start: number, end: number): Generator<Box> {
  let offset = start;
  while (offset + BOX_HEADER_BYTES <= end) {
    const size32 = view.getUint32(offset);
    const isLarge = size32 === 1;
    const headerBytes = isLarge ? LARGE_BOX_HEADER_BYTES : BOX_HEADER_BYTES;
    if (offset + headerBytes > end) return;
    // Size 0 means "to the end of the file", size 1 a 64-bit size after the type.
    const size =
      size32 === 0 ? end - offset : isLarge ? Number(view.getBigUint64(offset + 8)) : size32;
    if (size < headerBytes) return;
    const boxEnd = Math.min(offset + size, end);
    yield {
      type: fourCcAt(view, offset + 4),
      bodyStart: offset + headerBytes,
      end: boxEnd,
      cutOff: size32 !== 0 && offset + size > end,
    };
    offset = boxEnd;
  }
}

function fourCcAt(view: DataView, offset: number): string {
  let text = "";
  for (let i = 0; i < FOUR_CC_BYTES; i++) text += String.fromCharCode(view.getUint8(offset + i));
  return text;
}

function* boxesOfType(view: DataView, start: number, end: number, type: string): Generator<Box> {
  for (const box of boxesBetween(view, start, end)) if (box.type === type) yield box;
}

function* trackHandlers(view: DataView, container: Box): Generator<string> {
  if (container.cutOff) {
    yield CUT_OFF_CONTAINER;
    return;
  }
  const childType = CHILD_CONTAINER[container.type];
  if (childType !== undefined) {
    for (const child of boxesOfType(view, container.bodyStart, container.end, childType)) {
      yield* trackHandlers(view, child);
    }
    return;
  }
  for (const handler of boxesOfType(view, container.bodyStart, container.end, "hdlr")) {
    const typeStart = handler.bodyStart + HANDLER_TYPE_OFFSET;
    if (typeStart + FOUR_CC_BYTES <= handler.end) yield fourCcAt(view, typeStart);
  }
}

/** Whether every track of an ISO-BMFF file (mp4, mov, m4a) is a sound track. Needs the whole file: the index often sits at its end. A track directory cut off by the end of `bytes` counts as not sound-only. */
export function hasOnlySoundTracks(bytes: Uint8Array): boolean {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let soundTracks = 0;
  for (const movie of boxesOfType(view, 0, bytes.length, "moov")) {
    for (const handler of trackHandlers(view, movie)) {
      if (handler !== SOUND_HANDLER) return false;
      soundTracks++;
    }
  }
  return soundTracks > 0;
}
