import { describe, expect, test } from "bun:test";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import type { TenantId } from "../../engine/types/identifiers.ts";
import type { StoredEvent } from "../../event-store/index.ts";
import {
  bundleLiveSignalFrames,
  LIVE_SIGNAL_MAX_BUNDLED_IDS,
  LIVE_SIGNAL_MAX_IDS,
} from "../live-signal-consumer.ts";

const TENANT_A = "00000000-0000-4000-8000-00000000000a" as TenantId;
const TENANT_B = "00000000-0000-4000-8000-00000000000b" as TenantId;

function eventOf(
  aggregateId: string,
  version: number,
  tenantId: TenantId = TENANT_A,
  aggregateType = "note",
): StoredEvent {
  return {
    id: `${aggregateId}-${version}`,
    aggregateId,
    aggregateType,
    tenantId,
    version,
    type: "note.updated",
    eventVersion: 1,
    payload: {},
    metadata: { userId: "test" },
    createdAt: Temporal.Instant.fromEpochMilliseconds(version),
    createdBy: "test",
  };
}

const distinctEvents = (count: number, tenantId: TenantId = TENANT_A) =>
  Array.from({ length: count }, (_, index) => eventOf(`agg-${index}`, 1, tenantId));

describe("bundleLiveSignalFrames", () => {
  test("21 distinct rows become one frame listing all 21 ids, without id and version", () => {
    const frames = bundleLiveSignalFrames(distinctEvents(21));
    expect(frames).toHaveLength(1);
    const data = frames[0]?.data ?? {};
    expect(frames[0]?.type).toBe("source.changed");
    expect(data["aggregateType"]).toBe("note");
    expect(data["ids"]).toHaveLength(21);
    expect("id" in data).toBe(false);
    expect("version" in data).toBe(false);
  });

  test("200 rows still list their ids, 201 drop them", () => {
    expect(LIVE_SIGNAL_MAX_BUNDLED_IDS).toBe(200);
    const at200 = bundleLiveSignalFrames(distinctEvents(200));
    expect(at200).toHaveLength(1);
    expect(at200[0]?.data["ids"]).toHaveLength(200);
    const at201 = bundleLiveSignalFrames(distinctEvents(201));
    expect(at201).toHaveLength(1);
    expect("ids" in (at201[0]?.data ?? {})).toBe(false);
    expect("id" in (at201[0]?.data ?? {})).toBe(false);
  });

  test("three updates of one row become one frame with the newest version", () => {
    const frames = bundleLiveSignalFrames([
      eventOf("row", 1),
      eventOf("row", 2),
      eventOf("row", 3),
    ]);
    expect(frames).toHaveLength(1);
    expect(frames[0]?.data["id"]).toBe("row");
    expect(frames[0]?.data["version"]).toBe(3);
  });

  test("exactly the maximum keeps one frame per row, one more collapses", () => {
    expect(bundleLiveSignalFrames(distinctEvents(LIVE_SIGNAL_MAX_IDS))).toHaveLength(
      LIVE_SIGNAL_MAX_IDS,
    );
    expect(bundleLiveSignalFrames(distinctEvents(LIVE_SIGNAL_MAX_IDS + 1))).toHaveLength(1);
  });

  test("the threshold is 20", () => {
    expect(LIVE_SIGNAL_MAX_IDS).toBe(20);
  });

  test("two tenants stay apart, each with its own frames", () => {
    const frames = bundleLiveSignalFrames([
      ...distinctEvents(LIVE_SIGNAL_MAX_IDS + 1, TENANT_A),
      ...distinctEvents(2, TENANT_B),
    ]);
    expect(frames.filter((frame) => frame.tenantId === TENANT_A)).toHaveLength(1);
    expect(frames.filter((frame) => frame.tenantId === TENANT_B)).toHaveLength(2);
  });

  test("entity types are counted separately", () => {
    const frames = bundleLiveSignalFrames([
      ...distinctEvents(LIVE_SIGNAL_MAX_IDS + 1),
      eventOf("other", 1, TENANT_A, "task"),
    ]);
    expect(frames.map((frame) => frame.data["aggregateType"]).sort()).toEqual(["note", "task"]);
  });
});
