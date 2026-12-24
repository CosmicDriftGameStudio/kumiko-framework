// relatedList sections (own query, row clicks) and the drawers that the page, a list toolbar or a
// row opens, prefilled from the record or the row.

import { describe, expect, test } from "bun:test";
import type { ActionFormScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { clickSubmitOnceEnabled } from "./_kumiko-screen-helpers.tsx";
import {
  actionButton,
  click,
  type DetailOverrides,
  type DetailSetup,
  inputOf,
  mountDetail,
  nameSection,
  ORDER_ID,
  ORDER_QUERY,
  PAYMENTS_QUERY,
  paymentRows,
  paymentsList,
  typeInto,
} from "./_projection-detail-stage.tsx";
import { screen, waitFor, within } from "./test-utils.tsx";

type ListOptions = Omit<
  Partial<Extract<NonNullable<DetailOverrides["sections"]>[number], { kind: "relatedList" }>>,
  "kind"
>;

const mountList = (options: ListOptions = {}, setup: DetailSetup = {}) =>
  mountDetail(
    { sections: [nameSection, { ...paymentsList, ...options }] },
    { answers: { [PAYMENTS_QUERY]: paymentRows }, ...setup },
  );

describe("relatedList section", () => {
  test("queries with the entityId as default parentParam `id`, parent stays read-only", async () => {
    const { queries } = await mountList();
    expect((await screen.findByTestId("cell-pay-1-amount")).textContent).toBe("42");
    expect(queries).toEqual([
      { type: ORDER_QUERY, payload: { id: ORDER_ID } },
      { type: PAYMENTS_QUERY, payload: { id: ORDER_ID } },
    ]);
    // The shim's isFieldsEditSection flip must not regress the structural readOnly proof.
    expect(screen.getByTestId("field-name").querySelector("input")).toBeNull();
    expect(screen.queryByTestId("render-edit-submit")).toBeNull();
  });

  test("a custom parentParam sends the entityId under that key instead of `id`", async () => {
    const { queries } = await mountList({ parentParam: "orderId" });
    await waitFor(() =>
      expect(queries.at(-1)).toEqual({ type: PAYMENTS_QUERY, payload: { orderId: ORDER_ID } }),
    );
  });

  test.each<[string, ListOptions, readonly unknown[]]>([
    [
      "with rowClick navigates to the ObjectTarget",
      { rowClick: { entity: "payment" } },
      [{ entity: "payment", id: "pay-1" }],
    ],
    ["without rowClick does not navigate", {}, []],
  ])("clicking a row %s", async (_name, options, expected) => {
    const { navigated } = await mountList(options);
    await click(await screen.findByTestId("row-pay-1"));
    expect(navigated).toEqual([...expected]);
  });
});

type FormFields = (string | { readonly field: string; readonly visible: false })[];
const noteForm = (
  recordField: string,
  fields: FormFields = [recordField, "note"],
): ActionFormScreenDefinition => ({
  id: "note-form",
  type: "actionForm",
  handler: "shop:write:note",
  fields: { [recordField]: { type: "text" }, note: { type: "text", required: true } },
  layout: { sections: [{ fields }] },
});
const annotateRow = {
  kind: "drawer",
  id: "annotate",
  label: "Annotate",
  screen: "note-form",
  params: { map: { paymentId: "id" } },
} as const;
const openDrawer = () => screen.queryByTestId("toolbar-drawer-annotate");

/** Submits the open note drawer and waits until it closed and `type` was asked again. */
async function submitAndExpectReload(
  { queries }: Pick<Awaited<ReturnType<typeof mountDetail>>, "queries">,
  type: string,
) {
  const asked = () => queries.filter((query) => query.type === type).length;
  const before = asked();
  typeInto("note", "hello");
  await clickSubmitOnceEnabled();
  await waitFor(() => expect(openDrawer()).toBeNull());
  expect(screen.queryByTestId("drawer-discard-dialog")).toBeNull();
  await waitFor(() => expect(asked()).toBeGreaterThan(before));
}

describe("drawer action of the page", () => {
  test("opens prefilled, names its submit from the record, closes on submit and reloads", async () => {
    const page = await mountDetail(
      {
        actions: [
          {
            kind: "drawer",
            id: "annotate",
            label: { key: "shop.annotate-for", params: { name: "customer" } },
            headingFields: ["customer"],
            screen: "note-form",
            params: { pick: ["customer"] },
          },
        ],
      },
      {
        screens: [noteForm("customer")],
        translations: { en: { "shop.annotate-for": "Add note for {name}" } },
      },
    );
    expect(screen.queryByTestId("field-note")).toBeNull();
    await click(actionButton("annotate"));
    const drawer = await screen.findByTestId("toolbar-drawer-annotate");
    expect(inputOf("customer", drawer).value).toBe("Jamie Rivera");
    expect(within(drawer).getByTestId("render-edit-submit").textContent).toBe(
      "Add note for Jamie Rivera",
    );
    await submitAndExpectReload(page, ORDER_QUERY);
    expect(screen.getByTestId("field-name").textContent).toContain("Loft 4B");
  });
});

describe("drawer action of a relatedList", () => {
  const screens = [noteForm("paymentId")];

  test("a row action opens it prefilled from the row and refetches the list", async () => {
    const page = await mountList({ rowActions: [annotateRow] }, { screens });
    await click(await screen.findByTestId("row-pay-1-action-annotate"));
    const drawer = await screen.findByTestId("toolbar-drawer-annotate");
    expect(inputOf("paymentId", drawer).value).toBe("pay-1");
    screen.getByTestId("row-pay-1");
    await submitAndExpectReload(page, PAYMENTS_QUERY);
  });

  const locked = { field: "name", eq: "someone else" };
  test.each<[string, ListOptions, readonly string[]]>([
    ["opens it", { rowActions: [{ ...annotateRow, rowClick: true }] }, ["pay-1"]],
    [
      "does not open it when disabled for the row",
      {
        rowActions: [{ ...annotateRow, rowClick: true, disabled: { field: "amount", eq: "42" } }],
      },
      [],
    ],
    [
      "does not open it while rowActionsWhen locks the section",
      { rowActions: [{ ...annotateRow, rowClick: true }], rowActionsWhen: locked },
      [],
    ],
  ])("with rowClick, a click on the row body %s", async (_name, options, prefilled) => {
    await mountList(options, { screens });
    await click(await screen.findByTestId("row-pay-1"));
    const drawers = screen.queryAllByTestId("toolbar-drawer-annotate");
    expect(drawers.map((drawer) => inputOf("paymentId", drawer).value)).toEqual([...prefilled]);
  });

  test.each<[string, FormFields, Record<string, string>]>([
    [
      "a layout-hidden field receives the parent id and submits it",
      [{ field: "orderId", visible: false }, "note"],
      { orderId: ORDER_ID, note: "hello" },
    ],
    // Only renderable fields are prefilled.
    ["a field missing from the layout is not prefilled", ["note"], { note: "hello" }],
  ])("toolbar: %s", async (_name, fields, payload) => {
    const { dispatcher } = await mountList(
      { toolbarActions: [{ ...annotateRow, params: { map: { orderId: "id" } } }] },
      { screens: [noteForm("orderId", fields)] },
    );
    await click(await screen.findByTestId("render-list-toolbar-action-annotate"));
    typeInto("note", "hello");
    await clickSubmitOnceEnabled();
    await waitFor(() => expect(dispatcher.sent).toEqual([{ type: "shop:write:note", payload }]));
  });
});
