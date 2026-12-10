// Dashboard Stats Sample, integration test.
// Proves: the dashboard screen boots, its panels point at a registered query,
// and that query counts per status in the database.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { SaveContext } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import {
  TICKET_CAPABILITIES_QUERY,
  TICKET_LIST_QUERY,
  TICKET_OVERVIEW_QUERY,
  TICKET_STATS_QUERY,
  ticketFeature,
} from "../feature";

let stack: TestStack;

const admin = createTestUser({ roles: ["Admin"], tenantId: testTenantId(31) });

beforeAll(async () => {
  stack = await setupTestStack({ features: [ticketFeature] });
});

afterAll(async () => {
  await stack.cleanup();
});

describe("dashboard screen", () => {
  test("boots, and every stat reads a field the stats query returns", async () => {
    const screen = ticketFeature.screens["ticket-dashboard"];
    if (screen?.type !== "dashboard") throw new Error("ticket-dashboard is not a dashboard screen");

    const stats = screen.panels.flatMap((panel) =>
      panel.kind === "stat-group" ? panel.stats : panel.kind === "stat" ? [panel] : [],
    );
    expect(stats.map((s) => s.valueField)).toEqual(["open", "closed", "total", "total"]);
    const statsQueryStats = stats.filter((s) => s.query === TICKET_STATS_QUERY);

    const result = await stack.http.queryOk<Record<string, unknown>>(TICKET_STATS_QUERY, {}, admin);
    for (const stat of statsQueryStats) expect(result).toHaveProperty(stat.valueField);
  });
});

describe("ticket:stats", () => {
  test("counts open and closed tickets in the database", async () => {
    for (const [title, status] of [
      ["a", "open"],
      ["b", "open"],
      ["c", "open"],
      ["d", "closed"],
      ["e", "closed"],
    ] as const) {
      await stack.http.writeOk<SaveContext>(
        "tickets:write:ticket:create",
        { title, status },
        admin,
      );
    }

    const result = await stack.http.queryOk<Record<string, unknown>>(TICKET_STATS_QUERY, {}, admin);

    expect(result).toEqual({ open: 3, closed: 2, total: 5 });
  });
});

describe("panel icon keys", () => {
  test("the stat-group and the list panel carry an icon key, and the list panel's query answers over HTTP", async () => {
    const screen = ticketFeature.screens["ticket-dashboard"];
    if (screen?.type !== "dashboard") throw new Error("ticket-dashboard is not a dashboard screen");
    const group = screen.panels.find((panel) => panel.kind === "stat-group");
    const recent = screen.panels.find((panel) => panel.kind === "list");
    if (group?.kind !== "stat-group" || recent?.kind !== "list") throw new Error("panels missing");
    expect(group.iconKey).toBe("clipboard-list");
    expect(recent.iconKey).toBe("list");

    const result = await stack.http.queryOk<{ rows: unknown[] }>(recent.query, {}, admin);
    expect(Array.isArray(result.rows)).toBe(true);
  });
});

describe("overview dashboard", () => {
  test("overview: every panel's resultField is a field of the one overview answer over HTTP", async () => {
    const screen = ticketFeature.screens["ticket-overview"];
    if (screen?.type !== "dashboard") throw new Error("ticket-overview is not a dashboard screen");
    await stack.http.writeOk<SaveContext>(
      "tickets:write:ticket:create",
      { title: "overview", status: "open" },
      admin,
    );

    const result = await stack.http.queryOk<Record<string, { open?: number }>>(
      TICKET_OVERVIEW_QUERY,
      {},
      admin,
    );
    const panels = screen.panels.flatMap((panel) =>
      panel.kind === "stat-group" ? [...panel.stats] : [panel],
    );
    for (const panel of panels) {
      expect(panel.kind === "custom" || panel.kind === "screen").toBe(false);
      if (panel.kind === "custom" || panel.kind === "screen") continue;
      expect(panel.query).toBe(TICKET_OVERVIEW_QUERY);
      expect(result).toHaveProperty(panel.resultField ?? "");
    }
    expect(result["stats"]?.open).toBeGreaterThanOrEqual(1);
  });
});

describe("record-bound dashboard with a gated detail panel", () => {
  test("the dashboard embeds the detail screen and the gate answers per role", async () => {
    const dashboard = ticketFeature.screens["ticket-record-dashboard"];
    if (dashboard?.type !== "dashboard") throw new Error("ticket-record-dashboard missing");
    expect(dashboard.record).toEqual({ param: "ticketId", payloadKey: "id" });
    expect(dashboard.panels.map((panel) => panel.kind)).toEqual(["screen"]);

    const card = ticketFeature.screens["ticket-card"];
    expect(card?.fallback).toEqual({ forbidden: "ticket-list", notFound: "ticket-list" });

    const adminGate = await stack.http.queryOk<{ canClose: boolean }>(
      TICKET_CAPABILITIES_QUERY,
      {},
      admin,
    );
    expect(adminGate.canClose).toBe(true);
    const user = createTestUser({ roles: ["User"], tenantId: testTenantId(31) });
    const userGate = await stack.http.queryOk<{ canClose: boolean }>(
      TICKET_CAPABILITIES_QUERY,
      {},
      user,
    );
    expect(userGate.canClose).toBe(false);
  });

  test("the toolbar button carries the same gate", () => {
    const list = ticketFeature.screens["ticket-list"];
    if (list?.type !== "projectionList") throw new Error("ticket-list missing");
    expect(list.toolbarActions?.[0]?.visibleWhen).toEqual({
      query: TICKET_CAPABILITIES_QUERY,
      field: "canClose",
      eq: true,
    });
  });
});

describe("named filter shared by the dashboard tile and the list", () => {
  test("the tile total equals the filtered list total over HTTP", async () => {
    const dashboard = ticketFeature.screens["ticket-dashboard"];
    if (dashboard?.type !== "dashboard") throw new Error("ticket-dashboard missing");
    const tile = dashboard.panels.find(
      (panel) => panel.kind === "stat" && panel.id === "open-work",
    );
    if (tile?.kind !== "stat") throw new Error("open-work tile missing");
    expect(tile.navigate).toEqual({ screen: "ticket-queue", namedFilter: "open-work" });

    const counted = await stack.http.queryOk<{ total: number }>(tile.query, tile.params, admin);
    const listed = await stack.http.queryOk<{ rows: unknown[]; total: number }>(
      TICKET_LIST_QUERY,
      { namedFilter: "open-work", totalCount: true, limit: 50 },
      admin,
    );
    expect(counted.total).toBe(listed.total);
    expect(listed.rows).toHaveLength(listed.total);
    expect(listed.total).toBeGreaterThan(0);
  });
});
