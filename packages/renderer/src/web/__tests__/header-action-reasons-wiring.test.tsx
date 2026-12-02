import { describe, expect, test } from "bun:test";
import type {
  DashboardScreenDefinition,
  ProjectionDetailScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactNode } from "react";
import type { FeatureSchema } from "../../index.ts";
import {
  DashboardBodyProvider,
  DispatcherProvider,
  KumikoScreen,
  NavProvider,
} from "../../index.ts";
import { WebDashboardBody } from "../app/dashboard-body.tsx";
import { useBrowserNavApi } from "../app/nav.tsx";
import { PageHeaderSlotProvider } from "../layout/page-header-slot.tsx";
import { ShellHeader } from "../layout/shell-header.tsx";
import { createMockDispatcher, render, renderWithSidebar, screen, within } from "./test-utils.tsx";

const REASON = "Confirm the address first";

const lockedActions = [
  {
    kind: "writeHandler" as const,
    id: "pay",
    label: "Pay now",
    handler: "shop:write:pay",
    disabled: { field: "state", eq: "open" },
    disabledReason: REASON,
  },
  {
    kind: "writeHandler" as const,
    id: "send",
    label: "Send",
    handler: "shop:write:send",
    disabled: { field: "state", eq: "open" },
    disabledReason: REASON,
  },
];

const record = { id: "r1", name: "Anna", state: "open" };

const detail: ProjectionDetailScreenDefinition = {
  id: "order",
  type: "projectionDetail",
  query: "shop:query:order",
  layout: { sections: [{ id: "main", title: "Order", fields: ["name"] }] },
  actions: lockedActions,
};

const dashboard: DashboardScreenDefinition = {
  id: "order-board",
  type: "dashboard",
  showUpdatedAt: false,
  panels: [],
  record: { param: "orderId", query: "shop:query:order" },
  actions: lockedActions,
};

function BrowserNav({ children }: { readonly children: ReactNode }): ReactNode {
  const nav = useBrowserNavApi({ hasWorkspaces: false });
  return <NavProvider value={nav}>{children}</NavProvider>;
}

function dispatcher() {
  return createMockDispatcher({ query: async () => ({ isSuccess: true, data: record }) });
}

function mount(
  definition: ProjectionDetailScreenDefinition | DashboardScreenDefinition,
  slot: boolean,
) {
  const schema: FeatureSchema = { featureName: "shop", entities: {}, screens: [definition] };
  const body: ReactNode = (
    <BrowserNav>
      <DispatcherProvider dispatcher={dispatcher()}>
        <DashboardBodyProvider value={WebDashboardBody}>
          <KumikoScreen schema={schema} qn={`shop:screen:${definition.id}`} entityId="r1" />
        </DashboardBodyProvider>
      </DispatcherProvider>
    </BrowserNav>
  );
  if (!slot) return render(body);
  return renderWithSidebar(
    <PageHeaderSlotProvider>
      <ShellHeader schema={{ features: [] }} />
      {body}
    </PageHeaderSlotProvider>,
  );
}

async function expectReasonOnceUnderHeader(reasonsTestId: string): Promise<void> {
  const reasons = await screen.findByTestId(reasonsTestId);
  expect(reasons.textContent).toBe(REASON);
  expect(within(reasons).getAllByText(REASON)).toHaveLength(1);
  expect(screen.queryByTestId("render-edit-action-pay-disabled-reason")).toBeNull();
  expect(screen.queryByTestId("render-edit-action-send-disabled-reason")).toBeNull();
  expect(screen.getByTestId("render-edit-action-pay").hasAttribute("disabled")).toBe(true);
}

describe("locked header actions in the shell header", () => {
  test("projectionDetail: the reason stands once under the header, not under the buttons", async () => {
    mount(detail, true);
    await expectReasonOnceUnderHeader("kumiko-screen-projection-detail-action-reasons");
  });

  test("dashboard: the reason stands once under the header, not under the buttons", async () => {
    window.history.replaceState(null, "", "/order-board?orderId=r1");
    mount(dashboard, true);
    await expectReasonOnceUnderHeader("dashboard-order-board-action-reasons");
    window.history.replaceState(null, "", "/");
  });

  test("without a header slot each locked button keeps its reason under itself and no reasons line exists", async () => {
    mount(detail, false);
    expect(
      await screen.findAllByTestId(/^render-edit-action-(pay|send)-disabled-reason$/),
    ).toHaveLength(2);
    expect(screen.queryByTestId("kumiko-screen-projection-detail-action-reasons")).toBeNull();
  });
});
