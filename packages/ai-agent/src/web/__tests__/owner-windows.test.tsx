import { describe, expect, test } from "bun:test";
import { listenOnWindows, windowsOf } from "../owner-windows.ts";

describe("windowsOf", () => {
  test("an element of the main document maps to the main window only", () => {
    expect(windowsOf(document.createElement("div"))).toEqual([window]);
    expect(windowsOf(null)).toEqual([window]);
  });

  test("an element of another document adds that document's window", () => {
    const otherDocument = document.implementation.createHTMLDocument("other");
    const otherWindow = new EventTarget() as unknown as Window; // @cast-boundary stand-in for a PiP window
    Object.defineProperty(otherDocument, "defaultView", { value: otherWindow });
    expect(windowsOf(otherDocument.createElement("div"))).toEqual([window, otherWindow]);
  });
});

describe("listenOnWindows", () => {
  test("reaches every window and stops after cleanup", () => {
    const first = new EventTarget() as unknown as Window; // @cast-boundary stand-in for a window
    const second = new EventTarget() as unknown as Window; // @cast-boundary stand-in for a window
    let calls = 0;
    const stop = listenOnWindows([first, second], "keydown", () => calls++);
    first.dispatchEvent(new Event("keydown"));
    second.dispatchEvent(new Event("keydown"));
    expect(calls).toBe(2);
    stop();
    first.dispatchEvent(new Event("keydown"));
    expect(calls).toBe(2);
  });
});
