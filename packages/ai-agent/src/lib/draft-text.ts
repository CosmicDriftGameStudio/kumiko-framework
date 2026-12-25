// @runtime client
import { stripControlCharsKeepingLayout } from "../label.ts";
import {
  type AgentStreamFrame,
  type AgentTurn,
  isAgentTextDeltaFrame,
  isAgentTurnFrame,
} from "../types.ts";
import { NO_LINKS_ALLOWED, restrictAnswerLinks } from "./markdown.ts";

const FENCE_OPENER = "```";
const LINE_BREAK = /\r\n|\r|\n/;

/** What `advanceStreamView` carries from one chunk list to the next, so a new delta costs its own line, not the whole answer. */
export type StreamView = {
  readonly frameCount: number;
  readonly firstFrame: AgentStreamFrame | undefined;
  readonly turnFrames: readonly AgentTurn[];
  readonly rawDraft: string;
  /** Characters of `rawDraft` that end in a line break and were already restricted. */
  readonly closedChars: number;
  readonly closedText: string;
  readonly insideFence: boolean;
  readonly draftText: string;
};

export const EMPTY_STREAM_VIEW: StreamView = {
  frameCount: 0,
  firstFrame: undefined,
  turnFrames: [],
  rawDraft: "",
  closedChars: 0,
  closedText: "",
  insideFence: false,
  draftText: "",
};

const EMPTY_DRAFT = {
  rawDraft: "",
  closedChars: 0,
  closedText: "",
  insideFence: false,
} as const;

// restrictAnswerLinks works line by line and only carries the code-fence state, so a segment that
// starts inside a fence is restricted behind a synthetic opener that is cut off again.
function restrictSegment(segment: string, insideFence: boolean): string {
  if (!insideFence) return restrictAnswerLinks(segment, NO_LINKS_ALLOWED);
  const prefix = `${FENCE_OPENER}\n`;
  return restrictAnswerLinks(prefix + segment, NO_LINKS_ALLOWED).slice(prefix.length);
}

function fenceStateAfter(segment: string, insideFence: boolean): boolean {
  const toggles = stripControlCharsKeepingLayout(segment)
    .split(LINE_BREAK)
    .filter((line) => line.startsWith(FENCE_OPENER)).length;
  return toggles % 2 === 0 ? insideFence : !insideFence;
}

function isContinuationOf(view: StreamView, frames: readonly AgentStreamFrame[]): boolean {
  return (
    frames.length >= view.frameCount && (view.frameCount === 0 || frames[0] === view.firstFrame)
  );
}

/** Folds only the frames added since `previous`; a shorter or different list is a new stream and starts over.
 *  The draft is the text streamed since the last persisted turn, which replaces it. The server checks the
 *  finished answer's links against the conversation; the draft has no such check yet, so it shows none. */
export function advanceStreamView(
  previous: StreamView,
  frames: readonly AgentStreamFrame[],
): StreamView {
  const base = isContinuationOf(previous, frames) ? previous : EMPTY_STREAM_VIEW;
  if (frames.length === base.frameCount) return base;

  let draft: Pick<StreamView, keyof typeof EMPTY_DRAFT> = base;
  let turnFrames = base.turnFrames;
  for (const frame of frames.slice(base.frameCount)) {
    if (isAgentTextDeltaFrame(frame)) {
      draft = { ...draft, rawDraft: draft.rawDraft + frame.text };
      continue;
    }
    draft = EMPTY_DRAFT;
    if (isAgentTurnFrame(frame)) turnFrames = [...turnFrames, frame];
  }

  const closedEnd = draft.rawDraft.lastIndexOf("\n") + 1;
  if (closedEnd > draft.closedChars) {
    const segment = draft.rawDraft.slice(draft.closedChars, closedEnd);
    draft = {
      ...draft,
      closedChars: closedEnd,
      closedText: draft.closedText + restrictSegment(segment, draft.insideFence),
      insideFence: fenceStateAfter(segment, draft.insideFence),
    };
  }
  const openLine = draft.rawDraft.slice(draft.closedChars);
  return {
    ...draft,
    frameCount: frames.length,
    firstFrame: frames[0],
    turnFrames,
    draftText: draft.closedText + restrictSegment(openLine, draft.insideFence),
  };
}

export function draftTextOf(frames: readonly AgentStreamFrame[]): string {
  return advanceStreamView(EMPTY_STREAM_VIEW, frames).draftText;
}
