import { describe, expect, test } from "bun:test";
import { validateBoot } from "@cosmicdrift/kumiko-framework/engine";
import { withBootValidatorFixture } from "@cosmicdrift/kumiko-testing/helpers";
import { ticketFeature } from "../feature";

describe("dashboard-stats recipe", () => {
  test("the screens, including the design options dashboard, pass boot validation", () => {
    expect(() => validateBoot(withBootValidatorFixture([ticketFeature]))).not.toThrow();
  });

  test("the design dashboard puts its range in the page header and draws a tall trend line", () => {
    const screen = ticketFeature.screens["ticket-design"];
    if (screen?.type !== "dashboard") throw new Error("ticket-design is not a dashboard screen");
    expect(screen.timeRange).toMatchObject({ id: "range", default: "7d", placement: "header" });
    expect(screen.panels.find((panel) => panel.id === "trend")).toMatchObject({
      chart: "timeseries",
      plotHeight: 150,
    });
  });

  test("the ticket list puts its plain toolbar action into the page header", () => {
    expect(ticketFeature.screens["ticket-list"]).toMatchObject({
      toolbarActionsPlacement: "header",
    });
  });
});
