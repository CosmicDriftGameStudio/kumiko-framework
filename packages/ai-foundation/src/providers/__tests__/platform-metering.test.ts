import { describe, expect, test } from "bun:test";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { currentIsoWeekStartIso } from "../platform-metering.ts";

const at = (iso: string) => currentIsoWeekStartIso(Temporal.Instant.from(iso));

describe("currentIsoWeekStartIso", () => {
  test("Monday 00:00 UTC is its own week start", () => {
    expect(at("2026-09-28T00:00:00Z")).toBe("2026-09-28T00:00:00Z");
  });

  test("Sunday late UTC still belongs to the week that started the previous Monday", () => {
    expect(at("2026-09-27T23:59:59Z")).toBe("2026-09-21T00:00:00Z");
  });

  test("mid-week resolves to that week's Monday", () => {
    expect(at("2026-09-30T13:45:00Z")).toBe("2026-09-28T00:00:00Z");
  });

  test("crosses a month and year boundary", () => {
    expect(at("2027-01-01T10:00:00Z")).toBe("2026-12-28T00:00:00Z");
  });
});
