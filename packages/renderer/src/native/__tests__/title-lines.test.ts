import { describe, expect, test } from "bun:test";
import { breakableTitle, titleLines } from "../title-lines.ts";

describe("an address as a title", () => {
  test("may take a second line, broken behind the @", () => {
    expect(titleLines("petra@bergmann-druck.example")).toBe(2);
    expect(breakableTitle("petra@bergmann-druck.example")).toBe(
      "petra@\u200bbergmann-druck.example",
    );
  });

  test("other names stay as they are", () => {
    expect(titleLines("Telefonie")).toBe(1);
    expect(breakableTitle("Team @ Berlin")).toBe("Team @ Berlin");
  });
});
