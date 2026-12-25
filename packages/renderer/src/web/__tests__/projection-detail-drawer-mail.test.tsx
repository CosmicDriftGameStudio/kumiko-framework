// An unsent mail in a drawer belongs to the record it was written for.

import { afterEach, expect, test } from "bun:test";
import type {
  ActionFormScreenDefinition,
  ScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { DraftStorageProvider } from "../../context/draft-storage-context.tsx";
import { createBrowserDraftStorage } from "../app/draft-storage.ts";
import {
  type DetailOverrides,
  order,
  PAYMENTS_QUERY,
  part,
  paymentRows,
  paymentsList,
  showDetail,
} from "./_projection-detail-stage.tsx";
import { click, inputOf, screen, typeInto, waitFor } from "./test-utils.tsx";

const LIST_QUERY = "shop:query:order:list";
const drawer = { kind: "drawer" as const, label: "Write", screen: "mail-form" };
const orderList: ScreenDefinition = {
  id: "order-list",
  type: "projectionList",
  query: LIST_QUERY,
  columns: [{ field: "title", label: "Title" }],
  rowActions: [
    {
      ...drawer,
      id: "open",
      screen: "order-detail",
      rowClick: true,
      inMenu: false,
      width: "popup" as const,
    },
  ],
};
const mailForm: ActionFormScreenDefinition = {
  id: "mail-form",
  type: "actionForm",
  handler: "shop:write:mail",
  fields: { to: { type: "text" }, subject: { type: "text" }, body: { type: "longText" } },
  mailto: { to: "to", subject: "subject", body: "body" },
  layout: { sections: [{ fields: ["to", "subject", "body"] }] },
};
const details = { id: "details", title: "Details", fields: ["state"] };

async function openRecord(id: string, detail: DetailOverrides) {
  const page = showDetail(
    { idParam: "orderId", sections: [details], ...detail },
    {
      from: orderList,
      screens: [mailForm],
      user: { id: "u1", email: "u1@example.org", displayName: "u1" },
      frame: (view) => (
        <DraftStorageProvider value={createBrowserDraftStorage()}>{view}</DraftStorageProvider>
      ),
      record: (payload) => ({ ...order, id: payload["orderId"] }),
      answers: {
        [LIST_QUERY]: ["o-1", "o-2"].map((row) => ({ id: row, title: `Order ${row}` })),
        [PAYMENTS_QUERY]: paymentRows,
      },
    },
  );
  await click(await screen.findByText(`Order ${id}`));
  await screen.findByTestId("toolbar-drawer-open");
  return page;
}
async function openMail(testId: string): Promise<HTMLInputElement> {
  await click(await screen.findByTestId(testId));
  await screen.findByTestId("field-subject");
  return inputOf("subject");
}

afterEach(() => sessionStorage.clear());

test("stays with its record, also after a reload", async () => {
  const detail = { actions: [{ ...drawer, id: "write" }] };
  const first = await openRecord("o-1", detail);
  await openMail("render-edit-action-write");
  typeInto("subject", "For one");
  first.unmount();

  const other = await openRecord("o-2", detail);
  await screen.findByTestId("field-value-state");
  expect(screen.queryByTestId("toolbar-drawer-write")).toBeNull();
  expect((await openMail("render-edit-action-write")).value).toBe("");
  other.unmount();

  await openRecord("o-1", detail);
  await waitFor(() => expect(inputOf("subject").value).toBe("For one"));
});

test("a discarded one of a row action shown in place is gone", async () => {
  const rowActions = [{ ...drawer, id: "write", back: true as const }];
  const payments = { ...paymentsList, id: "payments", parentParam: "orderId", rowActions };
  await openRecord("o-1", { tabs: true, sections: [details, payments] });
  await click(part("tabs-payments"));
  await openMail("row-pay-1-action-write");
  typeInto("subject", "Discard me");
  await click(screen.getByRole("button", { name: "Back" }));
  await screen.findByTestId("drawer-discard-dialog");
  await click(screen.getByRole("button", { name: "Discard" }));
  await waitFor(() => expect(screen.queryByTestId("field-subject")).toBeNull());
  expect((await openMail("row-pay-1-action-write")).value).toBe("");
});
