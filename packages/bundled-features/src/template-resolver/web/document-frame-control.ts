import { isOneOf } from "@cosmicdrift/kumiko-types/type-guards";
import type { Editor, JSONContent } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { Selection } from "@tiptap/pm/state";
import { type DocumentFrameAttributes, FRAME_PRESETS } from "./document-print-attributes.ts";
import {
  type DocumentFrameBox,
  FRAME_FLOW_GAP_MM,
  SENDER_LINE_SIZE_PT,
} from "./document-style-css.ts";

export type DocumentFrameControl = {
  readonly attrs: DocumentFrameAttributes;
  readonly update: (patch: Partial<DocumentFrameAttributes>) => void;
  readonly remove: () => void;
  readonly senderLine: boolean;
  readonly setSenderLine: (on: boolean) => void;
  /** Variable name of the placeholder in the last paragraph, null without one. */
  readonly recipient: string | null;
  readonly setRecipient: (variableName: string | null) => void;
};

export const FRAME_NODE_NAME = "documentFrame";
export const FRAME_SELECTED_ATTRIBUTE = "data-frame-selected";
export const FRAME_STEP_MM = 0.5;
export const FRAME_MIN_SIZE_MM = 10;
export const FRAME_HANDLES = ["nw", "n", "ne", "e", "se", "s", "sw", "w"] as const;
export type FrameHandle = (typeof FRAME_HANDLES)[number];

const TEXT_STYLE_MARK = "documentTextStyle";
const DIN_5008_FORM_A_Y_MM = 27;
const DIN_5008_FORM_B_Y_MM = 45;

const ADDRESS_FRAME_BOX: DocumentFrameBox = { xMm: 20, yMm: 45, widthMm: 85, heightMm: 45 };
const TEXT_FRAME_BOX: DocumentFrameBox = { xMm: 125, yMm: 50, widthMm: 65, heightMm: 34 };

export function roundToHalfMm(value: number): number {
  return Math.round(value / FRAME_STEP_MM) * FRAME_STEP_MM;
}

export function moveFrameBox(box: DocumentFrameBox, dxMm: number, dyMm: number): DocumentFrameBox {
  return {
    ...box,
    xMm: Math.max(0, roundToHalfMm(box.xMm + dxMm)),
    yMm: Math.max(0, roundToHalfMm(box.yMm + dyMm)),
  };
}

// The edge opposite the dragged corner stays put, so a clamp never shifts the whole frame.
export function resizeFrameBox(
  box: DocumentFrameBox,
  handle: FrameHandle,
  dxMm: number,
  dyMm: number,
): DocumentFrameBox {
  const right = box.xMm + box.widthMm;
  const bottom = box.yMm + box.heightMm;
  // A handle names the edges it moves by compass direction.
  const left = handle.includes("w")
    ? Math.min(Math.max(0, roundToHalfMm(box.xMm + dxMm)), right - FRAME_MIN_SIZE_MM)
    : box.xMm;
  const top = handle.includes("n")
    ? Math.min(Math.max(0, roundToHalfMm(box.yMm + dyMm)), bottom - FRAME_MIN_SIZE_MM)
    : box.yMm;
  const newRight = handle.includes("e")
    ? Math.max(left + FRAME_MIN_SIZE_MM, roundToHalfMm(right + dxMm))
    : right;
  const newBottom = handle.includes("s")
    ? Math.max(top + FRAME_MIN_SIZE_MM, roundToHalfMm(bottom + dyMm))
    : bottom;
  return { xMm: left, yMm: top, widthMm: newRight - left, heightMm: newBottom - top };
}

export const FRAME_SNAP_TOLERANCE_MM = 1.5;

export type FrameSnapTargets = {
  readonly xLinesMm: readonly number[];
  readonly yLinesMm: readonly number[];
  readonly widthsMm: readonly number[];
  readonly heightsMm: readonly number[];
};

export type FrameGuides = { readonly xMm: number | null; readonly yMm: number | null };

type AxisMode = "move" | "low" | "high" | "none";
type AxisSpan = { readonly start: number; readonly size: number };
type AxisSnap = AxisSpan & { readonly guide: number | null };
type AxisCandidates = {
  readonly lines: readonly number[];
  readonly sizes: readonly number[];
  readonly toleranceMm: number;
};

function nearestWithin(
  value: number,
  candidates: readonly number[],
  toleranceMm: number,
): number | null {
  let best: number | null = null;
  for (const candidate of candidates) {
    const distance = Math.abs(candidate - value);
    if (distance <= toleranceMm && (best === null || distance < Math.abs(best - value))) {
      best = candidate;
    }
  }
  return best;
}

function snapMove(span: AxisSpan, { lines, toleranceMm }: AxisCandidates): AxisSnap {
  const { start, size } = span;
  const unchanged: AxisSnap = { start, size, guide: null };
  const end = start + size;
  const leading = nearestWithin(start, lines, toleranceMm);
  const trailing = nearestWithin(end, lines, toleranceMm);
  const leadingDistance = leading === null ? Infinity : Math.abs(leading - start);
  const trailingDistance = trailing === null ? Infinity : Math.abs(trailing - end);
  if (leading !== null && leadingDistance <= trailingDistance) {
    return { start: leading, size, guide: leading };
  }
  if (trailing !== null) {
    const snappedStart = trailing - size;
    return snappedStart >= 0 ? { start: snappedStart, size, guide: trailing } : unchanged;
  }
  return unchanged;
}

// The dragged edge snaps to a line or the size to another frame's size; the fixed edge stays.
function snapResize(
  { start, size }: AxisSpan,
  mode: "low" | "high",
  { lines, sizes, toleranceMm }: AxisCandidates,
): AxisSnap {
  const unchanged: AxisSnap = { start, size, guide: null };
  const end = start + size;
  const dragged = mode === "low" ? start : end;
  const fixed = mode === "low" ? end : start;
  const line = nearestWithin(dragged, lines, toleranceMm);
  const matchedSize = nearestWithin(size, sizes, toleranceMm);
  const lineDistance = line === null ? Infinity : Math.abs(line - dragged);
  const sizeDistance = matchedSize === null ? Infinity : Math.abs(matchedSize - size);
  const resolve = (candidateSize: number, guide: number | null): AxisSnap => {
    const candidateStart = mode === "low" ? fixed - candidateSize : start;
    return candidateSize >= FRAME_MIN_SIZE_MM && candidateStart >= 0
      ? { start: candidateStart, size: candidateSize, guide }
      : unchanged;
  };
  if (line !== null && lineDistance <= sizeDistance) {
    return resolve(mode === "low" ? fixed - line : line - fixed, line);
  }
  if (matchedSize !== null) return resolve(matchedSize, null);
  return unchanged;
}

function snapAxis(span: AxisSpan, mode: AxisMode, candidates: AxisCandidates): AxisSnap {
  if (mode === "none") return { ...span, guide: null };
  if (mode === "move") return snapMove(span, candidates);
  return snapResize(span, mode, candidates);
}

function axisMode(
  gesture: FrameHandle | "move",
  lowEdge: "w" | "n",
  highEdge: "e" | "s",
): AxisMode {
  if (gesture === "move") return "move";
  if (gesture.includes(lowEdge)) return "low";
  return gesture.includes(highEdge) ? "high" : "none";
}

export function snapFrameBox(
  box: DocumentFrameBox,
  gesture: FrameHandle | "move",
  targets: FrameSnapTargets,
  toleranceMm: number = FRAME_SNAP_TOLERANCE_MM,
): { readonly box: DocumentFrameBox; readonly guides: FrameGuides } {
  const x = snapAxis({ start: box.xMm, size: box.widthMm }, axisMode(gesture, "w", "e"), {
    lines: targets.xLinesMm,
    sizes: targets.widthsMm,
    toleranceMm,
  });
  const y = snapAxis({ start: box.yMm, size: box.heightMm }, axisMode(gesture, "n", "s"), {
    lines: targets.yLinesMm,
    sizes: targets.heightsMm,
    toleranceMm,
  });
  return {
    box: { xMm: x.start, yMm: y.start, widthMm: x.size, heightMm: y.size },
    guides: { xMm: x.guide, yMm: y.guide },
  };
}

export type PageEdgesMm = {
  readonly marginLeftMm: number;
  readonly marginRightMm: number;
  readonly marginTopMm: number;
  readonly widthMm: number;
};

function framesOf(
  doc: ProseMirrorNode,
): { readonly offset: number; readonly attrs: DocumentFrameAttributes }[] {
  const frames: { offset: number; attrs: DocumentFrameAttributes }[] = [];
  doc.forEach((child, offset) => {
    if (child.type.name === FRAME_NODE_NAME) {
      frames.push({ offset, attrs: frameAttributesOf(child) });
    }
  });
  return frames;
}

export function collectSnapTargets(
  doc: ProseMirrorNode,
  ownPos: number,
  page: PageEdgesMm,
): FrameSnapTargets {
  const others = framesOf(doc).flatMap(({ offset, attrs }) => (offset === ownPos ? [] : [attrs]));
  return {
    xLinesMm: [
      page.marginLeftMm,
      page.widthMm - page.marginRightMm,
      ...others.flatMap((other) => [other.xMm, other.xMm + other.widthMm]),
    ],
    yLinesMm: [
      page.marginTopMm,
      ...others.flatMap((other) => [other.yMm, other.yMm + other.heightMm]),
    ],
    widthsMm: others.map((other) => other.widthMm),
    heightsMm: others.map((other) => other.heightMm),
  };
}

export type FrameTagKind = "addressFormA" | "addressFormB" | "address" | "text";

export function frameTagKind(preset: DocumentFrameAttributes["preset"], yMm: number): FrameTagKind {
  if (preset !== "address") return "text";
  if (Math.abs(yMm - DIN_5008_FORM_A_Y_MM) < FRAME_STEP_MM) return "addressFormA";
  if (Math.abs(yMm - DIN_5008_FORM_B_Y_MM) < FRAME_STEP_MM) return "addressFormB";
  return "address";
}

export function frameFlowBottomMm(doc: ProseMirrorNode): number {
  const bottoms = framesOf(doc).flatMap(({ attrs }) =>
    attrs.reserveFlow ? [attrs.yMm + attrs.heightMm + FRAME_FLOW_GAP_MM] : [],
  );
  return Math.max(0, ...bottoms);
}

function numberAttr(value: unknown): number {
  return typeof value === "number" ? value : 0;
}

export function frameAttributesOf(node: ProseMirrorNode): DocumentFrameAttributes {
  const { xMm, yMm, widthMm, heightMm, preset, reserveFlow } = node.attrs;
  return {
    xMm: numberAttr(xMm),
    yMm: numberAttr(yMm),
    widthMm: numberAttr(widthMm),
    heightMm: numberAttr(heightMm),
    preset: isOneOf(FRAME_PRESETS, preset) ? preset : null,
    reserveFlow: reserveFlow !== false,
  };
}

const EMPTY_PARAGRAPH: JSONContent = { type: "paragraph" };

function senderLineParagraph(): JSONContent {
  const marks = [{ type: TEXT_STYLE_MARK, attrs: { sizePt: SENDER_LINE_SIZE_PT } }];
  return {
    type: "paragraph",
    content: [
      { type: "variable", attrs: { name: "tenantName" }, marks },
      { type: "text", text: " · ", marks },
      { type: "variable", attrs: { name: "companyAddress" }, marks },
    ],
  };
}

function frameNode(
  box: DocumentFrameBox,
  preset: DocumentFrameAttributes["preset"],
  content: JSONContent[],
  reserveFlow: boolean,
): JSONContent {
  return { type: FRAME_NODE_NAME, attrs: { ...box, preset, reserveFlow }, content };
}

export function addressFrameContent(): JSONContent {
  return frameNode(ADDRESS_FRAME_BOX, "address", [senderLineParagraph(), EMPTY_PARAGRAPH], true);
}

export function textFrameContent(): JSONContent {
  return frameNode(TEXT_FRAME_BOX, "text", [EMPTY_PARAGRAPH], false);
}

export function columnsTableContent(): JSONContent {
  return {
    type: "table",
    attrs: { borders: "none" },
    content: [
      {
        type: "tableRow",
        content: [1, 2, 3, 4].map(() => ({ type: "tableCell", content: [EMPTY_PARAGRAPH] })),
      },
    ],
  };
}

// Frames are only valid as top-level body nodes, ahead of the flowing text.
export function insertFrame(editor: Editor, frame: JSONContent): void {
  let pos = 0;
  const { doc } = editor.state;
  for (let index = 0; index < doc.childCount; index++) {
    const child = doc.child(index);
    if (child.type.name !== FRAME_NODE_NAME) break;
    pos += child.nodeSize;
  }
  editor.chain().focus().insertContentAt(pos, frame).setNodeSelection(pos).run();
}

export type FrameLocation = { readonly pos: number; readonly node: ProseMirrorNode };

export function frameLocationOf(selection: Selection): FrameLocation | null {
  const { $from, from, to } = selection;
  const after = $from.nodeAfter;
  if (after?.type.name === FRAME_NODE_NAME && from + after.nodeSize === to) {
    return { pos: from, node: after };
  }
  for (let depth = $from.depth; depth > 0; depth--) {
    const node = $from.node(depth);
    if (node.type.name === FRAME_NODE_NAME) return { pos: $from.before(depth), node };
  }
  return null;
}

function childrenOf(node: ProseMirrorNode): ProseMirrorNode[] {
  const children: ProseMirrorNode[] = [];
  node.forEach((child) => {
    children.push(child);
  });
  return children;
}

export function isSenderLine(paragraph: ProseMirrorNode | null | undefined): boolean {
  if (paragraph?.type.name !== "paragraph" || paragraph.childCount === 0) return false;
  return childrenOf(paragraph).every((child) =>
    child.marks.some(
      (mark) => mark.type.name === TEXT_STYLE_MARK && mark.attrs["sizePt"] === SENDER_LINE_SIZE_PT,
    ),
  );
}

// The last paragraph takes the recipient, unless it is the frame's only one and the sender line.
function holdsRecipient(frame: ProseMirrorNode, last: ProseMirrorNode): boolean {
  return last.type.name === "paragraph" && !(frame.childCount === 1 && isSenderLine(last));
}

function recipientOf(frame: ProseMirrorNode): string | null {
  const last = frame.lastChild;
  if (last === null || !holdsRecipient(frame, last)) return null;
  const names = childrenOf(last).flatMap((child) => {
    const value: unknown = child.attrs["name"];
    return child.type.name === "variable" && typeof value === "string" ? [value] : [];
  });
  return names[0] ?? null;
}

function setFrameSenderLine(editor: Editor, { pos, node }: FrameLocation, on: boolean): void {
  const first = node.firstChild;
  // skip: an empty frame, or the sender line is already as asked
  if (first === null || on === isSenderLine(first)) return;
  const { tr, schema } = editor.state;
  const end = pos + 1 + first.nodeSize;
  if (on) tr.insert(pos + 1, schema.nodeFromJSON(senderLineParagraph()));
  else if (node.childCount === 1) {
    tr.replaceWith(pos + 1, end, schema.nodeFromJSON(EMPTY_PARAGRAPH));
  } else tr.delete(pos + 1, end);
  editor.view.dispatch(tr);
}

function setFrameRecipient(
  editor: Editor,
  { pos, node }: FrameLocation,
  variableName: string | null,
): void {
  const last = node.lastChild;
  // skip: an empty frame has no place for a recipient
  if (last === null) return;
  const { tr, schema } = editor.state;
  const variable =
    variableName === null ? undefined : schema.nodes["variable"]?.create({ name: variableName });
  const frameEnd = pos + node.nodeSize - 1;
  if (!holdsRecipient(node, last)) {
    const paragraph = schema.nodes["paragraph"]?.create(null, variable);
    // skip: the schema has no paragraph node
    if (paragraph === undefined) return;
    tr.insert(frameEnd, paragraph);
  } else {
    const from = frameEnd - last.nodeSize + 1;
    const to = frameEnd - 1;
    if (variable === undefined) tr.delete(from, to);
    else tr.replaceWith(from, to, variable);
  }
  editor.view.dispatch(tr);
}

export function buildFrameControl(editor: Editor, location: FrameLocation): DocumentFrameControl {
  const { pos } = location;
  // The frame as it is now: the control may outlive the document state it was built from.
  const withFrame = (apply: (frame: ProseMirrorNode) => void): void => {
    const node = editor.state.doc.nodeAt(pos);
    if (node?.type.name === FRAME_NODE_NAME) apply(node);
  };
  return {
    attrs: frameAttributesOf(location.node),
    update: (patch) =>
      withFrame((frame) =>
        editor.view.dispatch(
          editor.state.tr.setNodeMarkup(pos, undefined, { ...frame.attrs, ...patch }),
        ),
      ),
    remove: () =>
      withFrame((frame) => editor.view.dispatch(editor.state.tr.delete(pos, pos + frame.nodeSize))),
    senderLine: isSenderLine(location.node.firstChild),
    setSenderLine: (on) => withFrame((node) => setFrameSenderLine(editor, { pos, node }, on)),
    recipient: recipientOf(location.node),
    setRecipient: (variableName) =>
      withFrame((node) => setFrameRecipient(editor, { pos, node }, variableName)),
  };
}
