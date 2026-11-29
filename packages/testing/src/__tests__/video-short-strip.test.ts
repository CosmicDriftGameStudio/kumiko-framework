import { describe, expect, test } from "bun:test";
import { stripFontPx, titleLines } from "../e2e/video/short-definition";

describe("stripFontPx", () => {
  test("short headlines keep the default size", () => {
    expect(stripFontPx("Schlüssel vernichtet")).toBe(66);
  });

  test("longer text shrinks so it fits one line", () => {
    const long = "Der neue Wert wartet sichtbar unter dem Feld und lange mehr";
    expect(stripFontPx(long)).toBeLessThan(66);
    expect(stripFontPx(long) * 0.58 * long.length).toBeLessThanOrEqual(1120);
  });

  test("never drops below the minimum", () => {
    expect(stripFontPx("x".repeat(500))).toBe(32);
  });
});

describe("titleLines", () => {
  test("short titles stay on one line", () => {
    expect(titleLines("Vier Augen")).toEqual(["Vier Augen"]);
  });

  test("long titles split at the space nearest the middle", () => {
    expect(titleLines("Vier Augen Prinzip Freigabe")).toEqual(["Vier Augen", "Prinzip Freigabe"]);
  });

  test("a long title without spaces stays one line", () => {
    expect(titleLines("Datenschutzgrundverordnung")).toEqual(["Datenschutzgrundverordnung"]);
  });
});
