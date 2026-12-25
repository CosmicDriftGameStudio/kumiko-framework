import { describe, expect, test } from "bun:test";
import { speechTextOf, splitSpeechChunks } from "../speech-text.ts";

describe("splitSpeechChunks", () => {
  test("keeps text within the limit as one chunk", () => {
    expect(splitSpeechChunks("Erster Satz. Zweiter Satz!", 100)).toEqual([
      "Erster Satz. Zweiter Satz!",
    ]);
  });

  test("packs sentences greedily and never exceeds the limit", () => {
    const chunks = splitSpeechChunks("Eins eins. Zwei zwei. Drei drei. Vier vier.", 22);

    expect(chunks).toEqual(["Eins eins. Zwei zwei.", "Drei drei. Vier vier."]);
    for (const chunk of chunks) expect(chunk.length).toBeLessThanOrEqual(22);
  });

  test("cuts a sentence longer than the limit hard, without losing text", () => {
    const sentence = "a".repeat(25);

    const chunks = splitSpeechChunks(`Kurz. ${sentence}. Danach.`, 10);

    expect(chunks.every((chunk) => chunk.length <= 10)).toBe(true);
    expect(chunks.join("")).toBe(`Kurz.${sentence}.Danach.`.replace(/\s/g, ""));
  });

  test("treats a line break as a sentence boundary", () => {
    expect(splitSpeechChunks("Erste Zeile\nZweite Zeile", 15)).toEqual([
      "Erste Zeile",
      "Zweite Zeile",
    ]);
  });

  test("a hard cut never splits a surrogate pair", () => {
    const chunks = splitSpeechChunks("ab\u{1F600}cd", 3);
    expect(chunks).toEqual(["ab", "\u{1F600}c", "d"]);
    for (const chunk of chunks) expect(chunk).toBe(chunk.toWellFormed());
  });

  test("returns no chunks for blank text", () => {
    expect(splitSpeechChunks("  \n ", 10)).toEqual([]);
  });

  test("a 1500 character answer stays within the 1000 character server limit", () => {
    const answer = Array.from({ length: 100 }, (_, index) => `Satz Nummer ${index}.`).join(" ");

    const chunks = splitSpeechChunks(answer, 1_000);

    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((chunk) => chunk.length <= 1_000)).toBe(true);
  });
});

describe("speechTextOf", () => {
  test("drops markdown markers, keeps list items on their own line and skips code blocks", () => {
    const markdown = "Das ist **wichtig** und `code`.\n\n- eins\n- zwei\n\n```\nrm -rf /\n```";

    expect(speechTextOf(markdown)).toBe("Das ist wichtig und code.\neins\nzwei");
  });
});
