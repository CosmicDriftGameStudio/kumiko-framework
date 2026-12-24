// Actions of the detail page: record writes, the phone footer, writeForms whose values an action
// sends (`submitWith`, `placement: "footer"`), unsaved input, section actions.

import { describe, expect, test } from "bun:test";
import type { RowAction } from "@cosmicdrift/kumiko-framework/ui-types";
import { ToastActionNotifier } from "../app/toast-action-notifier.tsx";
import { ToastProvider } from "../primitives/toast.tsx";
import {
  actionButton,
  type DetailOverrides,
  type DetailSetup,
  mountDetail,
  nameSection,
  ORDER_ID,
  order,
  PAYMENTS_QUERY,
  paymentRows,
  paymentsList,
  type Sections,
  twoTabs,
} from "./_projection-detail-stage.tsx";
import {
  click,
  inputOf,
  restoreViewportWidthAfterEach,
  screen,
  setViewportWidth,
  typeInto,
  waitFor,
} from "./test-utils.tsx";

const writeAction = (id: string) => ({
  kind: "writeHandler" as const,
  id,
  label: `Do ${id}`,
  handler: `shop:write:${id}`,
});
const refused = {
  isSuccess: false as const,
  error: { code: "unprocessable", httpStatus: 422, i18nKey: "shop.locked", message: "locked" },
};
const discardDialog = (id: string) => screen.queryByTestId(`render-edit-action-${id}-dialog`);

describe("record action", () => {
  test("shows the changed record after the write, without a reload", async () => {
    let state = "active";
    const { dispatcher } = await mountDetail(
      { actions: [writeAction("terminate")], sections: [{ title: "Order", fields: ["state"] }] },
      {
        record: () => ({ ...order, state }),
        server: {
          write: async () => {
            state = "terminated";
            return { isSuccess: true, data: {} };
          },
        },
      },
    );
    expect(screen.getByTestId("field-value-state").textContent).toBe("active");
    await click(actionButton("terminate"));
    await waitFor(() =>
      expect(screen.getByTestId("field-value-state").textContent).toBe("terminated"),
    );
    expect(dispatcher.sent).toEqual([{ type: "shop:write:terminate", payload: { id: ORDER_ID } }]);
  });

  test.each<[string, DetailSetup["server"], string, number]>([
    ["its success message after the write", {}, "Terminated!", 1],
    ["only the error when the write fails", { write: async () => refused }, "locked", 0],
  ])("shows %s", async (_name, server, text, successMessages) => {
    const { dispatcher } = await mountDetail(
      { actions: [{ ...writeAction("terminate"), successMessage: "Terminated!" }] },
      {
        server,
        frame: (view) => (
          <ToastProvider>
            <ToastActionNotifier>{view}</ToastActionNotifier>
          </ToastProvider>
        ),
      },
    );
    await click(actionButton("terminate"));
    await screen.findByText(text);
    expect(dispatcher.sent).toHaveLength(1);
    expect(screen.queryAllByText("Terminated!")).toHaveLength(successMessages);
  });

  test("a section action sits in its own section and navigates with record params", async () => {
    const openCustomer = {
      kind: "navigate",
      id: "open-customer",
      label: "Open customer",
      entity: "customer",
      entityId: "customerId",
      params: { pick: ["name"] },
    } as const;
    const { navigated, searched } = await mountDetail({
      sections: [{ ...nameSection, actions: [openCustomer] }],
    });
    const button = actionButton("open-customer");
    // Inside the section's own box, not in the screen-level head region.
    expect(button.closest("section")?.contains(screen.getByTestId("field-name"))).toBe(true);
    await click(button);
    expect(navigated).toEqual([{ entity: "customer", id: "c-9" }]);
    expect(searched).toEqual([{ name: "Loft 4B" }]);
  });
});

describe("footerActions", () => {
  restoreViewportWidthAfterEach();
  const footer: DetailOverrides = {
    actions: [
      { ...writeAction("release"), style: "primary" },
      { ...writeAction("discard"), confirm: "Sure?", style: "danger", align: "start" },
    ],
    footerActions: ["discard", "release"],
  };
  const footerHint = "Check the text first.";

  test.each<[number, Partial<typeof footer>]>([
    [390, {}],
    [500, { footerHint }],
  ])("%i px, options %j: buttons in the footer row, not in a more-menu", async (width, hint) => {
    setViewportWidth(width);
    await mountDetail({ ...footer, ...hint });
    const row = actionButton("release").closest("[class*='h-14']");
    expect(row?.contains(actionButton("discard"))).toBe(true);
    // Overflow content lives in a hidden host; visible buttons are direct row children.
    expect(actionButton("release").closest(".hidden")).toBeNull();
    expect(actionButton("discard").closest(".hidden")).toBeNull();
    expect(row?.querySelector("[data-testid$='-overflow']:not(.hidden)")).toBeNull();
  });

  test("the hint stands in the footer on a wide screen", async () => {
    setViewportWidth(1280);
    await mountDetail({ ...footer, footerHint });
    expect(screen.getByTestId("render-edit-footer-hint").textContent).toContain(footerHint);
  });
});

describe('writeForm with placement "footer"', () => {
  const send = { ...writeAction("send"), payload: { map: { orderId: "id" } } };
  const footerForm = (required: boolean, ...actions: readonly RowAction[]) => ({
    kind: "writeForm" as const,
    placement: "footer" as const,
    fieldDefs: { message: { type: "text" as const, required } },
    fields: ["message"],
    actions,
  });
  const mountFooter = (setup?: DetailSetup, sections: Sections = twoTabs) =>
    mountDetail({ tabs: true, sections: [...sections, footerForm(true, send)] }, setup);

  test.each(["overview", "history"])("on tab %s it renders once, as no tab", async (tab) => {
    await mountFooter({ tab });
    expect(screen.getAllByTestId("write-form-footer")).toHaveLength(1);
    expect(screen.getAllByRole("tab").map((button) => button.textContent)).toEqual([
      "Overview",
      "History",
    ]);
  });

  test("body and footer share one h-full column and the body pane does not scroll", async () => {
    await mountFooter();
    const footer = screen.getByTestId("write-form-footer");
    const form = screen.getByTestId("render-edit-form");
    const column = footer.parentElement;
    expect(column?.classList.contains("h-full")).toBe(true);
    expect(footer.classList.contains("shrink-0")).toBe(true);
    expect(form.closest(".min-h-0.flex-1")?.parentElement).toBe(column);
    expect(form.closest(".overflow-y-auto")).toBeNull();
  });

  test("without a footer form the body gets no column wrapper", async () => {
    await mountDetail({ tabs: true, sections: twoTabs });
    expect(screen.queryByTestId("write-form-footer")).toBeNull();
    expect(screen.getByTestId("render-edit-form").closest(".min-h-0.flex-1")).toBeNull();
  });

  test("its action sends nothing while invalid, then payload and form values in one write", async () => {
    const { dispatcher } = await mountFooter();
    await click(actionButton("send"));
    expect(dispatcher.sent).toEqual([]);
    typeInto("message", "Looks good");
    await click(actionButton("send"));
    await waitFor(() =>
      expect(dispatcher.sent).toEqual([
        { type: "shop:write:send", payload: { orderId: ORDER_ID, message: "Looks good" } },
      ]),
    );
  });

  test("its error banner stays until the next successful related-list row action", async () => {
    const list = { ...paymentsList, id: "payments", rowActions: [writeAction("close")] };
    const { dispatcher } = await mountDetail(
      { tabs: true, sections: [...twoTabs, list, footerForm(false, send)] },
      {
        tab: "payments",
        answers: { [PAYMENTS_QUERY]: paymentRows },
        server: {
          write: async (type) =>
            type === "shop:write:send" ? refused : { isSuccess: true, data: {} },
        },
      },
    );
    await click(actionButton("send"));
    await screen.findByTestId("render-edit-action-error");
    await click(await screen.findByTestId("row-pay-1-action-close"));
    await waitFor(() => expect(screen.queryByTestId("render-edit-action-error")).toBeNull());
    expect(dispatcher.sent.map(({ type }) => type)).toEqual([
      "shop:write:send",
      "shop:write:close",
    ]);
  });

  test("danger actions: outlined with destructive text, a drawer opens without a confirm", async () => {
    const drawer = { kind: "drawer", id: "open-form", label: "Open form", screen: "note" } as const;
    const danger = { style: "danger" } as const;
    const form = footerForm(false, { ...send, ...danger }, { ...drawer, ...danger });
    await mountDetail(
      { tabs: true, sections: [...twoTabs, form] },
      {
        screens: [
          {
            id: "note",
            type: "actionForm",
            handler: "shop:write:note",
            fields: { note: { type: "text" } },
            layout: { sections: [{ fields: ["note"] }] },
          },
        ],
      },
    );
    expect(actionButton("send").className).toContain("text-destructive");
    expect(actionButton("send").className).not.toContain("bg-destructive");
    expect(actionButton("send").className).toContain("border");
    await click(actionButton("open-form"));
    await screen.findByTestId("toolbar-drawer-open-form");
    expect(discardDialog("open-form")).toBeNull();
  });
});

describe("writeForm submitWith", () => {
  const review = {
    id: "review",
    kind: "writeForm",
    title: "Decision",
    fieldDefs: { reason: { type: "text", required: true } },
    fields: ["reason"],
    handler: "shop:write:unused",
    submitWith: "approve",
  } as const;
  const history = { id: "history", title: "History", fields: ["name"] };
  const mountReview = (section: Sections[number], record = {}) =>
    mountDetail(
      {
        tabs: true,
        sections: [section, history],
        actions: [{ ...writeAction("approve"), payload: { map: { orderId: "id" } } }],
        footerActions: ["approve"],
      },
      { record: { ...order, ...record } },
    );
  const approved = [{ type: "shop:write:approve", payload: { orderId: ORDER_ID, reason: "ok" } }];

  test("no submit of its own: the action writes payload plus form values once it is valid", async () => {
    const { dispatcher } = await mountReview(review);
    expect(screen.queryByTestId("write-form-section-submit")).toBeNull();
    await click(actionButton("approve"));
    expect(dispatcher.sent).toEqual([]);
    typeInto("reason", "ok");
    await click(actionButton("approve"));
    await waitFor(() => expect(dispatcher.sent).toEqual(approved));
  });

  test("a form hidden for the phone still blocks the write with a named field", async () => {
    const { dispatcher } = await mountReview({ ...review, hideOnNarrow: true });
    await click(actionButton("approve"));
    await screen.findByText(/Please check: .*reason/i);
    expect(dispatcher.sent).toEqual([]);
  });

  test("an untouched optional empty field is left out of the write", async () => {
    const fieldDefs = { ...review.fieldDefs, note: { type: "text" } } as const;
    const { dispatcher } = await mountReview(
      { ...review, fieldDefs, fields: ["reason", "note"] },
      { note: "" },
    );
    typeInto("reason", "ok");
    await click(actionButton("approve"));
    await waitFor(() => expect(dispatcher.sent).toEqual(approved));
  });

  test("hintField and badge field outside the form show record text, unsubmitted", async () => {
    const badge = { field: "mileage", tone: "warn" } as const;
    const { dispatcher } = await mountReview(
      { ...review, fields: [{ field: "reason", hintField: "ownCar", badge }] },
      { ownCar: "Skoda Octavia", mileage: "Mileage open" },
    );
    screen.getByText("Skoda Octavia");
    expect(screen.getByTestId("field-badge-reason").textContent).toContain("Mileage open");
    typeInto("reason", "ok");
    await click(actionButton("approve"));
    await waitFor(() => expect(dispatcher.sent).toEqual(approved));
  });
});

describe("unsaved writeForm input", () => {
  const form = (field: string) => ({
    kind: "writeForm" as const,
    title: `Form ${field}`,
    fieldDefs: { [field]: { type: "text" as const } },
    fields: [field],
    handler: "shop:write:save-note",
  });
  const mountForms = () =>
    mountDetail({
      actions: [writeAction("close"), writeAction("save-note")],
      sections: [nameSection, form("body"), { ...form("message"), submitWith: "save-note" }],
    });

  test.each<[string, readonly string[], string]>([
    ["an action that does not submit the typed form", ["body"], "close"],
    ["a submitting action beside another typed form", ["body", "message"], "save-note"],
  ])("%s asks before discarding it", async (_name, typed, action) => {
    const { dispatcher } = await mountForms();
    for (const field of typed) typeInto(field, "Typed, not saved");
    await click(actionButton(action));
    await waitFor(() =>
      expect(discardDialog(action)?.textContent).toContain(
        "You have unsaved changes in this form.",
      ),
    );
    expect(dispatcher.sent).toEqual([]);
  });

  test("without unsaved input the action runs directly", async () => {
    const { dispatcher } = await mountForms();
    expect(inputOf("body").value).toBe("");
    await click(actionButton("close"));
    await waitFor(() =>
      expect(dispatcher.sent.map(({ type }) => type)).toEqual(["shop:write:close"]),
    );
    expect(discardDialog("close")).toBeNull();
  });

  test("the action that submits the typed form sends it without a question", async () => {
    const { dispatcher } = await mountForms();
    typeInto("message", "Send this");
    await click(actionButton("save-note"));
    await waitFor(() =>
      expect(dispatcher.sent.map(({ type }) => type)).toEqual(["shop:write:save-note"]),
    );
    expect(discardDialog("save-note")).toBeNull();
  });
});
