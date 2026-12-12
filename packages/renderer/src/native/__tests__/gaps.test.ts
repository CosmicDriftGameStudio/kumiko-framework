import { afterEach, describe, expect, mock, test } from "bun:test";
import { createGapBoard, createGapCollector, formatGapLine, isDevelopmentBuild } from "../gaps.ts";

describe("gap collector", () => {
  test("names are unique and sorted", () => {
    const collector = createGapCollector();
    collector.report("Text");
    collector.report("Banner");
    collector.report("Text");
    expect(collector.names()).toEqual(["Banner", "Text"]);
  });

  test("the snapshot only changes when the list changes", () => {
    const collector = createGapCollector();
    collector.report("Banner");
    const first = collector.names();
    collector.report("Banner");
    expect(collector.names()).toBe(first);
  });

  test("reset empties the list and tells listeners", () => {
    const collector = createGapCollector();
    const listener = mock(() => {});
    collector.report("Banner");
    collector.subscribe(listener);
    collector.reset();
    expect(collector.names()).toEqual([]);
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe("gap board", () => {
  test("keeps one list per screen and announces which screen changed", () => {
    const board = createGapBoard();
    const changed: string[] = [];
    board.subscribe((screen) => changed.push(screen));
    board.collectorFor("incident-open-list").report("PageHeader");
    board.collectorFor("monitor-list").report("Text");
    expect(board.namesFor("incident-open-list")).toEqual(["PageHeader"]);
    expect(board.namesFor("monitor-list")).toEqual(["Text"]);
    expect(changed).toEqual(["incident-open-list", "monitor-list"]);
  });

  test("the log line is a marker followed by one JSON object", () => {
    const line = formatGapLine("monitor-list", ["Banner", "custom:x"]);
    expect(line).toBe(
      'KUMIKO_NATIVE_GAPS {"screen":"monitor-list","missing":["Banner","custom:x"]}',
    );
  });
});

describe("isDevelopmentBuild", () => {
  afterEach(() => {
    Reflect.deleteProperty(globalThis, "__DEV__");
  });

  test("is true only while React Native reports a development build", () => {
    expect(isDevelopmentBuild()).toBe(false);
    Reflect.set(globalThis, "__DEV__", true);
    expect(isDevelopmentBuild()).toBe(true);
    Reflect.set(globalThis, "__DEV__", false);
    expect(isDevelopmentBuild()).toBe(false);
  });
});
