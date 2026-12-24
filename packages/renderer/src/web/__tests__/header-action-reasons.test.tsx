// A locked header action says why: once under the shell header, or under each button without one.
import { describe, expect, test } from "bun:test";
import type {
  DashboardScreenDefinition,
  ProjectionDetailScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactNode } from "react";
import { HeaderActionReasons } from "../../app/header-action-reasons.tsx";
import { headerButtonReasons } from "../../app/header-actions.ts";
import { HeaderActionsBar } from "../../app/header-actions-bar.tsx";
import { RenderEditActionButton } from "../../components/render-edit-action-button.tsx";
import type { RenderEditAction } from "../../components/render-edit-types.ts";
import { DashboardBodyProvider } from "../../index.ts";
import { WebDashboardBody } from "../app/dashboard-body.tsx";
import { DefaultButton } from "../primitives/button.tsx";
import {
  inShell,
  type MountScreenOptions,
  mountScreen,
  render,
  screen,
  within,
} from "./test-utils.tsx";

const REASON = "Confirm the address first";
const reasonLines = () =>
  screen.queryAllByTestId(/^render-edit-action-(pay|send)-disabled-reason$/);

describe("HeaderActionsBar with locked actions", () => {
  const locked = { onPress: () => {}, disabled: true, disabledReason: REASON } as const;
  const pay: RenderEditAction = { id: "pay", label: "Pay now", ...locked };
  const send: RenderEditAction = { id: "send", label: "Send", ...locked };
  const payButton = () => screen.getByTestId("render-edit-action-pay");

  const bar = (actions: readonly RenderEditAction[], reasonBelow = false) => (
    <HeaderActionsBar
      actions={actions}
      Button={DefaultButton}
      Dialog={() => null}
      ActionOverflowMenu={() => null}
      onError={() => {}}
      reasonBelow={reasonBelow}
    />
  );

  test("a locked button has a tooltip and a screen-reader description, no line by default", () => {
    render(bar([pay]));
    expect(reasonLines()).toEqual([]);
    expect(payButton().closest("span[title]")?.getAttribute("title")).toBe(REASON);
    const description = document.getElementById(payButton().getAttribute("aria-describedby") ?? "");
    expect(description?.textContent).toBe(REASON);
    expect(description?.className).toContain("sr-only");
  });

  test("outside the shell header each locked button shows its reason in a line under it", () => {
    render(bar([pay, send], true));
    expect(reasonLines().map((line) => line.textContent)).toEqual([REASON, REASON]);
  });

  test("an icon-only button has no room for the line, the description stays", () => {
    render(
      <RenderEditActionButton
        action={{ ...pay, icon: "pencil" }}
        Button={DefaultButton}
        Dialog={() => null}
        iconOnly
        reasonBelow
        onError={() => {}}
      />,
    );
    expect(reasonLines()).toEqual([]);
    expect(payButton().getAttribute("aria-describedby")).not.toBeNull();
  });

  test("an enabled action has no description", () => {
    render(bar([{ id: "go", label: "Go", onPress: () => {} }]));
    expect(screen.getByTestId("render-edit-action-go").getAttribute("aria-describedby")).toBeNull();
  });

  test("reasons collect without repeats; a phone's icon-only primary has none", () => {
    const other = { ...send, disabledReason: "Add a payment method" };
    const reasons = headerButtonReasons({ actions: [pay, send], compact: false });
    render(<HeaderActionReasons testId="reasons" reasons={reasons} />);
    expect(within(screen.getByTestId("reasons")).getAllByText(REASON)).toHaveLength(1);
    expect(headerButtonReasons({ actions: [pay, other], compact: false })).toEqual([
      REASON,
      "Add a payment method",
    ]);
    const phone = {
      actions: [{ ...pay, icon: "pencil" as const }],
      preferredPrimaryId: "pay",
      compact: true,
    };
    expect(headerButtonReasons(phone)).toEqual([]);
  });
});

describe("locked header actions of a screen", () => {
  const actions = ["pay", "send"].map((id) => ({
    kind: "writeHandler" as const,
    id,
    label: id,
    handler: `app:write:${id}`,
    disabled: { field: "state", eq: "open" },
    disabledReason: REASON,
  }));
  const detail: ProjectionDetailScreenDefinition = {
    id: "order",
    type: "projectionDetail",
    query: "app:query:order",
    layout: { sections: [{ id: "main", title: "Order", fields: ["name"] }] },
    actions,
  };
  const dashboard: DashboardScreenDefinition = {
    id: "order-board",
    type: "dashboard",
    showUpdatedAt: false,
    panels: [],
    record: { param: "orderId", query: "app:query:order" },
    actions,
  };

  const mount = (definition: typeof detail | typeof dashboard, shell: MountScreenOptions = {}) =>
    mountScreen(definition, {
      ...shell,
      entityId: "r1",
      data: { id: "r1", name: "Anna", state: "open" },
      nav: { route: { screenId: definition.id }, searchParams: { orderId: "r1" } },
      frame: (view: ReactNode, schema) => {
        const body = <DashboardBodyProvider value={WebDashboardBody}>{view}</DashboardBodyProvider>;
        return shell.frame?.(body, schema) ?? body;
      },
    });

  test.each([
    ["projectionDetail", detail, "kumiko-screen-projection-detail-action-reasons"],
    ["dashboard", dashboard, "dashboard-order-board-action-reasons"],
  ])("%s: the reason stands once under the shell header", async (_name, definition, testId) => {
    mount(definition, inShell);
    const reasons = await screen.findByTestId(testId);
    expect(reasons.textContent).toBe(REASON);
    expect(within(reasons).getAllByText(REASON)).toHaveLength(1);
    expect(reasonLines()).toEqual([]);
    expect(screen.getByTestId("render-edit-action-pay").hasAttribute("disabled")).toBe(true);
  });

  test("without a header slot each locked button keeps its reason and no common line exists", async () => {
    mount(detail);
    await screen.findByTestId("render-edit-action-pay-disabled-reason");
    expect(reasonLines()).toHaveLength(2);
    expect(screen.queryByTestId("kumiko-screen-projection-detail-action-reasons")).toBeNull();
  });
});
