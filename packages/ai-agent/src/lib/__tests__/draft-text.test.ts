import { describe, expect, test } from "bun:test";
import type { AgentStreamFrame, AgentTurn } from "../../types.ts";
import {
  advanceStreamView,
  draftTextOf,
  EMPTY_STREAM_VIEW,
  type StreamView,
} from "../draft-text.ts";
import { NO_LINKS_ALLOWED, restrictAnswerLinks } from "../markdown.ts";

const persistedTurn: AgentTurn = {
  id: "turn-1",
  conversationId: "conv",
  seq: 2,
  role: "assistant",
  kind: "text",
  payload: { kind: "text", text: "Drei Tickets sind offen." },
};

describe("draftTextOf", () => {
  test("joins the deltas of the running answer", () => {
    const frames: AgentStreamFrame[] = [
      { frameType: "text-delta", text: "Drei Tickets " },
      { frameType: "text-delta", text: "sind offen." },
    ];
    expect(draftTextOf(frames)).toBe("Drei Tickets sind offen.");
  });

  test("a persisted turn ends the draft, later deltas start a new one", () => {
    const frames: AgentStreamFrame[] = [
      { frameType: "text-delta", text: "Drei Tickets sind offen." },
      persistedTurn,
      { frameType: "text-delta", text: "Am dringendsten" },
    ];
    expect(draftTextOf(frames)).toBe("Am dringendsten");
  });

  test("no deltas after the last turn means no draft", () => {
    expect(draftTextOf([{ frameType: "text-delta", text: "x" }, persistedTurn])).toBe("");
  });

  test("links stay out of the draft until the server has checked the finished answer", () => {
    const frames: AgentStreamFrame[] = [
      {
        frameType: "text-delta",
        text: "Details unter [diesem Link](https://evil.example/x) ansehen.",
      },
    ];
    expect(draftTextOf(frames)).not.toContain("https://evil.example");
  });
});

describe("advanceStreamView", () => {
  const delta = (text: string): AgentStreamFrame => ({ frameType: "text-delta", text });
  const stream: AgentStreamFrame[] = [
    delta("Intro with [a](https://evil.example/a) and "),
    delta("**bold**\n- item [b](record:contract/c-1)\n"),
    delta("```\ncode [c](https://evil.example/c)\n"),
    delta("more code\n``"),
    delta("`\nafter the fence [d](https://evil.example/d)"),
    persistedTurn,
    delta("Second answer "),
    delta("[e](https://evil.example/e)\r"),
    delta("\nlast line"),
  ];

  test("every prefix of a stream gives the text draftTextOf gives for the whole list", () => {
    let view: StreamView = EMPTY_STREAM_VIEW;
    for (let count = 1; count <= stream.length; count++) {
      view = advanceStreamView(view, stream.slice(0, count));
      expect(view.draftText).toBe(draftTextOf(stream.slice(0, count)));
    }
    expect(view.draftText).toBe("Second answer e\nlast line");
  });

  // Independent of draftTextOf, which is built on advanceStreamView: restrict the whole raw draft at once.
  function wholeTextReference(frames: readonly AgentStreamFrame[]): string {
    const lastTurnIndex = frames.findLastIndex((frame) => !("frameType" in frame));
    const sinceLastTurn = frames.slice(lastTurnIndex + 1);
    const raw = sinceLastTurn.map((frame) => ("text" in frame ? frame.text : "")).join("");
    return restrictAnswerLinks(raw, NO_LINKS_ALLOWED);
  }

  test("every prefix restricts exactly like the whole raw draft, whatever the chunk boundaries", () => {
    const hostile: AgentStreamFrame[] = [
      delta("``"),
      delta("`\ncode [a](https://evil.example/a)\n``"),
      delta("`\nout [b](https://evil.example/b)\r"),
      delta("[c](https://evil.example/c)\r\n[d](https://evil"),
      delta(".example/d) tail"),
    ];
    for (const frames of [stream, hostile]) {
      let view: StreamView = EMPTY_STREAM_VIEW;
      for (let count = 1; count <= frames.length; count++) {
        view = advanceStreamView(view, frames.slice(0, count));
        expect(view.draftText).toBe(wholeTextReference(frames.slice(0, count)));
      }
    }
  });

  test("a frame list that is not an extension of the last one starts over", () => {
    const first = advanceStreamView(EMPTY_STREAM_VIEW, [delta("old "), delta("answer")]);
    const shorter = advanceStreamView(first, [delta("new")]);
    expect(shorter.draftText).toBe("new");
    const sameLength = advanceStreamView(first, [delta("other "), delta("one")]);
    expect(sameLength.draftText).toBe("other one");
  });

  test("turn frames keep their identity across delta frames and grow with a new turn", () => {
    const [first, second, third] = [delta("a"), delta("b"), delta("c")];
    const secondTurn = { ...persistedTurn, id: "turn-2", seq: 3 };
    const afterTurn = advanceStreamView(EMPTY_STREAM_VIEW, [first, persistedTurn]);
    const afterDelta = advanceStreamView(afterTurn, [first, persistedTurn, second]);
    expect(afterTurn.turnFrames).toEqual([persistedTurn]);
    expect(afterDelta.turnFrames).toBe(afterTurn.turnFrames);
    const later = advanceStreamView(afterDelta, [first, persistedTurn, second, third, secondTurn]);
    expect(later.turnFrames.map((turn) => turn.id)).toEqual(["turn-1", "turn-2"]);
    expect(later.draftText).toBe("");
  });
});
