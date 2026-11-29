// rowClick drawer actions on projectionDetail relatedList rows: opens from the row body unless the
// action is disabled for the row or the section is locked by rowActionsWhen.

import { describe, expect, test } from "bun:test";
import type {
  ActionFormScreenDefinition,
  ProjectionDetailScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import type { Dispatcher } from "../../headless/index.ts";
import { DispatcherProvider, KumikoScreen } from "../../index.ts";
import { createMockDispatcher, fireEvent, render, screen, waitFor, within } from "./test-utils.tsx";

type RowCondition = { readonly field: string; readonly eq: string };

const paymentNoteForm: ActionFormScreenDefinition = {
  id: "payment-note",
  type: "actionForm",
  handler: "sessions:write:payment:note",
  fields: { paymentId: { type: "text" }, note: { type: "text", required: true } },
  layout: { sections: [{ fields: ["paymentId", "note"] }] },
};

function detailWithRowClickPayments(override: {
  readonly rowActionDisabled?: RowCondition;
  readonly rowActionsWhen?: RowCondition;
}): ProjectionDetailScreenDefinition {
  return {
    id: "session-detail",
    type: "projectionDetail",
    query: "sessions:query:user-session:detail",
    idParam: "id",
    layout: {
      sections: [
        { title: "Session", fields: ["userId", "createdAt"] },
        {
          kind: "relatedList" as const,
          title: "Payments",
          query: "sessions:query:user-session:payments",
          columns: [{ field: "amount", label: "Amount" }],
          ...(override.rowActionsWhen !== undefined && { rowActionsWhen: override.rowActionsWhen }),
          rowActions: [
            {
              kind: "drawer" as const,
              id: "annotate",
              label: "actions.annotate",
              screen: "payment-note",
              params: { map: { paymentId: "id" } },
              rowClick: true,
              ...(override.rowActionDisabled !== undefined && {
                disabled: override.rowActionDisabled,
              }),
            },
          ],
        },
      ],
    },
    fieldLabels: {
      userId: "sessions.detail.field.userId",
      createdAt: "sessions.detail.field.createdAt",
    },
  };
}

async function renderAndClickRow(
  override: {
    readonly rowActionDisabled?: RowCondition;
    readonly rowActionsWhen?: RowCondition;
  } = {},
): Promise<void> {
  const dispatcher: Dispatcher = createMockDispatcher({
    query: async (type: string) =>
      type === "sessions:query:user-session:detail"
        ? { isSuccess: true, data: { userId: "user-42", createdAt: "2026-07-01T00:00:00Z" } }
        : { isSuccess: true, data: { rows: [{ id: "pay-1", amount: "42" }], nextCursor: null } },
  });

  render(
    <DispatcherProvider dispatcher={dispatcher}>
      <KumikoScreen
        schema={{
          featureName: "sessions",
          entities: {},
          screens: [detailWithRowClickPayments(override), paymentNoteForm],
        }}
        qn="sessions:screen:session-detail"
        entityId="sess-1"
      />
    </DispatcherProvider>,
  );
  await waitFor(() => screen.getByTestId("row-pay-1"));
  fireEvent.click(screen.getByTestId("row-pay-1"));
}

describe("KumikoScreen / projectionDetail relatedList rowClick drawer action", () => {
  test("a relatedList drawer action marked rowClick opens the drawer from a click on the row body", async () => {
    await renderAndClickRow();

    const drawer = await waitFor(() => screen.getByTestId("toolbar-drawer-annotate"));
    const paymentIdInput = within(drawer).getByTestId("field-paymentId").querySelector("input");
    expect(paymentIdInput?.value).toBe("pay-1");
  });

  test("a rowClick drawer action whose disabled condition matches the row does not open from the row body", async () => {
    await renderAndClickRow({ rowActionDisabled: { field: "amount", eq: "42" } });

    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByTestId("toolbar-drawer-annotate")).toBeNull();
  });

  test("a rowClick drawer action does not open from the row body while rowActionsWhen locks the section", async () => {
    await renderAndClickRow({ rowActionsWhen: { field: "userId", eq: "someone-else" } });

    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByTestId("toolbar-drawer-annotate")).toBeNull();
  });
});
