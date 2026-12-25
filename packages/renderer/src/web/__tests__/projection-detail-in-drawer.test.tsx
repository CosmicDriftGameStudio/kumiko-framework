// A list row opens its projectionDetail in a drawer: a wide panel with drawers of its own, or a
// `popup` with a flat header whose `back` actions show their form in place of the tab content.

import { afterEach, describe, expect, mock, test } from "bun:test";
import { createEntity, createTextField } from "@cosmicdrift/kumiko-framework/engine";
import type {
  ActionFormScreenDefinition,
  RowAction,
  ScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import userEvent from "@testing-library/user-event";
import { DraftStorageProvider } from "../../context/draft-storage-context.tsx";
import { LeaveGuardDialog, setLeaveConfirmer } from "../../index.ts";
import { createBrowserDraftStorage } from "../app/draft-storage.ts";
import {
  type DetailOverrides,
  type DetailSetup,
  ORDER_ID,
  ORDER_QUERY,
  order,
  PAYMENTS_QUERY,
  part,
  paymentRows,
  paymentsList,
  showDetail,
} from "./_projection-detail-stage.tsx";
import { click, inputOf, screen, typeInto, waitFor, within } from "./test-utils.tsx";

type DrawerAction = Extract<RowAction, { kind: "drawer" }>;

const LIST_QUERY = "shop:query:order:list";
const DRAWER = "toolbar-drawer-open-order";
const openOrder: DrawerAction = {
  kind: "drawer",
  id: "open-order",
  label: "Open order",
  screen: "order-detail",
  rowClick: true,
  inMenu: false,
};
const orderList = (action: Partial<DrawerAction> = {}): ScreenDefinition => ({
  id: "order-list",
  type: "projectionList",
  query: LIST_QUERY,
  columns: [{ field: "title", label: "Title" }],
  rowActions: [{ ...openOrder, ...action }],
});
const feature = {
  entities: {
    order: createEntity({
      name: "order",
      fields: { title: createTextField({ personal: false, reason: "test_fixture" }) },
    }),
  },
};
const orderEntityList: ScreenDefinition = {
  id: "order-list",
  type: "entityList",
  entity: "order",
  columns: ["title"],
  rowActions: [openOrder],
};

const writeAction = (id: string) => ({
  kind: "writeHandler" as const,
  id,
  label: `Do ${id}`,
  handler: `shop:write:${id}`,
});
const drawerAction = (id: string, form: string, extra: Partial<DrawerAction> = {}) => ({
  kind: "drawer" as const,
  id,
  label: `Open ${id}`,
  screen: form,
  ...extra,
});
const noteForm: ActionFormScreenDefinition = {
  id: "note-form",
  type: "actionForm",
  handler: "shop:write:note",
  fields: { amount: { type: "text" }, note: { type: "text", required: true } },
  layout: { sections: [{ fields: ["amount", "note"] }] },
};
const stateSection = { id: "details", title: "Details", fields: ["state"] };

/** Opens the detail page in its drawer by a click on the list row. */
async function openDetail(overrides: DetailOverrides = {}, setup: DetailSetup = {}) {
  const page = showDetail(
    { idParam: "orderId", sections: [stateSection], ...overrides },
    {
      from: orderList(),
      screens: [noteForm],
      ...setup,
      answers: {
        [LIST_QUERY]: [{ id: ORDER_ID, title: "Order 1", number: "A-17" }],
        [PAYMENTS_QUERY]: paymentRows,
      },
    },
  );
  await click(await screen.findByText("Order 1"));
  const drawer = await screen.findByTestId(DRAWER);
  await within(drawer).findByTestId("render-edit-form");
  const count = (type: string) => page.queries.filter((query) => query.type === type).length;
  return { ...page, drawer, count };
}

const button = (id: string) => screen.getByTestId(`render-edit-action-${id}`);
const named = (name: string) => screen.getByRole("button", { name });
const drawerOf = (id: string) => screen.queryByTestId(`toolbar-drawer-${id}`);
const gone = (id: string) => waitFor(() => expect(drawerOf(id)).toBeNull());
const discardDialog = () => screen.findByTestId("drawer-discard-dialog");
const stateText = () => screen.getByTestId("field-value-state").textContent;

const paymentsTab = {
  ...paymentsList,
  id: "payments",
  parentParam: "orderId",
  rowActions: [drawerAction("annotate", "note-form", { params: { pick: ["amount"] } })],
};
const tabbed: DetailOverrides = { tabs: true, sections: [stateSection, paymentsTab] };

async function openNoteFromRow(setup?: DetailSetup) {
  const page = await openDetail(tabbed, setup);
  await click(part("tabs-payments"));
  await click(await screen.findByTestId("row-pay-1-action-annotate"));
  return { ...page, noteDrawer: await screen.findByTestId("toolbar-drawer-annotate") };
}

describe("a row click opens the projectionDetail in a drawer", () => {
  test.each<[string, ScreenDefinition, string]>([
    ["projectionList, wide", orderList({ width: "wide" }), "width: 1280px"],
    ["entityList", orderEntityList, ""],
  ])("%s: loads the row's record, and closing reloads the list", async (_name, from, style) => {
    const { drawer, queries, navigated, count } = await openDetail(tabbed, { from, feature });
    within(drawer).getByTestId("kumiko-screen-projection-detail-tabs");
    expect(stateText()).toBe("active");
    expect(drawer.getAttribute("style") ?? "").toContain(style);
    expect(queries.find((query) => query.type === ORDER_QUERY)?.payload).toEqual({
      orderId: ORDER_ID,
    });
    expect(navigated).toStrictEqual([]);

    const listQueries = count(LIST_QUERY);
    expect(listQueries).toBeGreaterThan(0);
    await click(within(drawer).getByRole("button", { name: "Close" }));
    await gone("open-order");
    await waitFor(() => expect(count(LIST_QUERY)).toBeGreaterThan(listQueries));
  });

  test("a header action writes and refreshes the detail", async () => {
    let state = "draft";
    const write = async () => {
      state = "accepted";
      return { isSuccess: true as const, data: {} };
    };
    const { dispatcher } = await openDetail(
      { ...tabbed, actions: [writeAction("accept")] },
      { record: () => ({ ...order, state }), server: { write } },
    );
    expect(stateText()).toBe("draft");
    await click(button("accept"));
    await waitFor(() => expect(stateText()).toBe("accepted"));
    expect(dispatcher.sent.map(({ type }) => type)).toEqual(["shop:write:accept"]);
  });

  test("a related row opens a second drawer; its submit reloads the related tab", async () => {
    const { dispatcher, count, searched } = await openNoteFromRow();
    // Switching tabs does not touch the search params of the list behind.
    expect(searched).toStrictEqual([]);
    screen.getByTestId(DRAWER);
    expect(inputOf("amount").value).toBe("42");
    const paymentQueries = count(PAYMENTS_QUERY);
    typeInto("note", "hello");
    await click(screen.getByTestId("render-edit-submit"));
    await gone("annotate");
    expect(dispatcher.sent).toEqual([
      { type: "shop:write:note", payload: { amount: "42", note: "hello" } },
    ]);
    await waitFor(() => expect(count(PAYMENTS_QUERY)).toBeGreaterThan(paymentQueries));
    screen.getByTestId(DRAWER);
  });

  test("closing asks before discarding an unsent writeForm and stays open meanwhile", async () => {
    const note = {
      id: "note",
      kind: "writeForm",
      title: "Add note",
      fieldDefs: { body: { type: "text" } },
      fields: ["body"],
      handler: "shop:write:add-note",
    } as const;
    const { drawer } = await openDetail({ tabs: true, sections: [stateSection, note] });
    await click(part("tabs-note"));
    typeInto("body", "unsent");
    await click(within(drawer).getByRole("button", { name: "Close" }));
    await discardDialog();
    screen.getByTestId(DRAWER);
  });
});

describe("drawer layout and heading", () => {
  test("only the record content scrolls; the footer is a pinned sibling below it", async () => {
    const footerForm = {
      kind: "writeForm",
      placement: "footer",
      fieldDefs: { message: { type: "text" } },
      fields: ["message"],
      actions: [writeAction("send")],
    } as const;
    await openDetail({ sections: [stateSection, footerForm] });
    const footer = screen.getByTestId("write-form-footer");
    const scroller = screen.getByTestId("field-value-state").closest(".overflow-y-auto");
    expect(scroller).not.toBeNull();
    expect(scroller?.contains(footer)).toBe(false);
    const pinned = footer.parentElement;
    expect(pinned?.className).toContain("shrink-0");
    expect(pinned?.className).not.toContain("border-t");
    expect(pinned?.previousElementSibling?.className).toContain("overflow-y-auto");
    expect(pinned?.previousElementSibling?.contains(scroller)).toBe(true);
  });

  test("the drawer header shows the primary and the secondary status badge", async () => {
    const header = { title: "name", status: "state", secondaryStatus: "stage" };
    const { drawer } = await openDetail({ header }, { record: { ...order, stage: "overdue" } });
    expect(drawer.contains(part("status"))).toBe(true);
    expect(drawer.contains(part("secondary-status"))).toBe(true);
    expect(part("secondary-status").textContent).toBe("overdue");
  });

  test("title and subtitle resolve {name} params picked from the row", async () => {
    await openDetail(
      {},
      {
        from: orderList({
          title: "shop.drawer.title",
          subtitle: "shop.drawer.subtitle",
          params: { pick: ["number", "title"] },
        }),
        translations: {
          en: { "shop.drawer.title": "Quote {number}", "shop.drawer.subtitle": "For {title}" },
        },
      },
    );
    expect(screen.getByTestId(`${DRAWER}-header`).textContent).toContain("Quote A-17");
    expect(screen.getByTestId(`${DRAWER}-subtitle`).textContent).toBe("For Order 1");
  });

  test("headingFields fill the subtitle, a missing one as empty, and stay out of the payload", async () => {
    const annotate = drawerAction("annotate", "note-form", {
      title: "Note",
      subtitle: "shop.drawer.subtitle",
      headingFields: ["amount", "gone"],
    });
    const { dispatcher } = await openDetail(
      { sections: [{ ...paymentsTab, rowActions: [annotate] }] },
      {
        translations: { en: { "shop.drawer.subtitle": "{amount} / {gone}" } },
        screens: [
          {
            ...noteForm,
            fields: { note: { type: "text", required: true } },
            layout: { sections: [{ fields: ["note"] }] },
          },
        ],
      },
    );
    await click(await screen.findByTestId("row-pay-1-action-annotate"));
    expect((await screen.findByTestId("toolbar-drawer-annotate-subtitle")).textContent).toBe(
      "42 / ",
    );
    typeInto("note", "hello");
    await click(screen.getByTestId("render-edit-submit"));
    await waitFor(() =>
      expect(dispatcher.sent).toEqual([{ type: "shop:write:note", payload: { note: "hello" } }]),
    );
  });
});

describe("field actions in a fields section", () => {
  test.each([
    ["beside the value", "active"],
    ["with an empty value", null],
  ])("%s the buttons write and open a second drawer", async (_name, state) => {
    const display = "button" as const;
    const actions = [
      { ...writeAction("regenerate"), display },
      { ...drawerAction("annotate", "note-form"), params: { pick: ["state"] }, display },
    ];
    const { dispatcher } = await openDetail(
      { sections: [{ ...stateSection, fields: [{ field: "state", actions }] }] },
      { record: { ...order, state } },
    );
    const holder = screen.getByTestId("field-state");
    expect(holder.contains(button("regenerate"))).toBe(true);
    expect(holder.contains(button("annotate"))).toBe(true);
    await click(button("regenerate"));
    await waitFor(() =>
      expect(dispatcher.sent.map(({ type }) => type)).toEqual(["shop:write:regenerate"]),
    );
    await click(button("annotate"));
    await screen.findByTestId("toolbar-drawer-annotate");
    screen.getByTestId(DRAWER);
  });
});

describe("actionForm in a drawer", () => {
  test("has no second Cancel beside the drawer's close button", async () => {
    const { noteDrawer } = await openNoteFromRow();
    within(noteDrawer).getByTestId("render-edit-submit");
    expect(within(noteDrawer).queryByTestId("render-edit-cancel")).toBeNull();
    await click(within(noteDrawer).getByRole("button", { name: "Close" }));
    await gone("annotate");
  });

  test("closing asks before discarding unsent input", async () => {
    const { noteDrawer } = await openNoteFromRow();
    typeInto("note", "unsent");
    await click(within(noteDrawer).getByRole("button", { name: "Close" }));
    await discardDialog();
    screen.getByTestId("toolbar-drawer-annotate");
  });
});

const approve = writeAction("approve");
const toLostForm = { params: { map: { orderId: "id" } }, back: true as const };
const popupDetail: DetailOverrides = {
  header: { title: "name", status: "state" },
  tabs: true,
  sections: [
    {
      ...stateSection,
      fields: [
        {
          field: "state",
          actions: [
            approve,
            { ...approve, id: "approve-iconed", icon: "check" },
            // Same id as the footer's drawer action, but not an action of the footer form.
            drawerAction("lost", "note-form", { label: "Open note" }),
          ],
        },
      ],
    },
    { id: "notes", title: "Notes", fields: ["name"] },
    {
      id: "footer-note",
      kind: "writeForm",
      placement: "footer",
      uploadEntity: "order",
      fieldDefs: { memo: { type: "text" }, proof: { type: "file" } },
      fields: ["memo", "proof"],
      actions: [
        { ...writeAction("lost-all"), style: "danger" },
        drawerAction("lost", "lost-form", { label: "Lost with reason", ...toLostForm }),
      ],
    },
  ],
  actions: [
    drawerAction("edit", "note-form", { subtitle: "Edit subtitle", back: true }),
    drawerAction("lost-header", "lost-form", toLostForm),
  ],
};
const lostForm: ActionFormScreenDefinition = {
  id: "lost-form",
  type: "actionForm",
  handler: "shop:write:lost",
  fields: {
    orderId: { type: "text" },
    memo: { type: "text" },
    reason: { type: "text", required: true },
  },
  layout: {
    sections: [
      {
        fields: [{ field: "orderId", visible: false }, { field: "memo", visible: false }, "reason"],
      },
    ],
  },
};

const openPopup = (setup: DetailSetup = {}) =>
  openDetail(popupDetail, {
    from: orderList({ width: "popup" }),
    screens: [noteForm, lostForm],
    ...setup,
  });

/** Popup with the back-action form "edit" open in place of the tab content. */
async function openEditForm(setup?: DetailSetup) {
  const popup = await openPopup(setup);
  await click(button("edit"));
  await within(popup.drawer).findByTestId("toolbar-drawer-edit");
  return popup;
}

async function submitForm(id: string) {
  const submit = screen.getByTestId(`toolbar-drawer-${id}`).querySelector("button[type='submit']");
  if (submit === null) throw new Error(`expected a submit button in ${id}`);
  await click(submit);
}

describe("popup drawer", () => {
  test("keeps a 24px margin on every side, has no width cap and no title bar, × closes it", async () => {
    const { drawer } = await openPopup();
    expect(drawer.className.split(" ")).toEqual(
      expect.arrayContaining(["inset-6", "max-w-none", "rounded-xl", "bg-card"]),
    );
    expect(screen.queryByTestId(`${DRAWER}-header`)).toBeNull();
    expect(within(drawer).getByText("Open order").className).toContain("sr-only");
    await click(within(drawer).getByRole("button", { name: "Close" }));
    await gone("open-order");
  });

  test("the detail header is flat in the drawer: no card around title and metrics", async () => {
    await openPopup();
    const header = part("flat-header");
    expect(header.contains(part("title"))).toBe(true);
    expect(part("title").textContent).toBe("Loft 4B");
    expect(part("title").className).toContain("text-[22px]");
    expect(header.querySelector("[data-slot='card']")).toBeNull();
  });

  test("buttons show an icon only when the author declared one", async () => {
    await openPopup();
    expect(button("lost-all").querySelector("svg")).toBeNull();
    expect(button("approve").querySelector("svg")).toBeNull();
    expect(button("approve-iconed").querySelector("svg")).not.toBeNull();
  });

  test("the form adds no gutter; only the footer's file field gets a fixed column", async () => {
    const { drawer } = await openPopup();
    expect(screen.getByTestId("render-edit-form-scroll").className).not.toContain("px-6");
    const fixedColumn = "[class*='sm:w-[260px]']";
    const pick = drawer.querySelector("[data-slot='file-upload-pick']");
    expect(pick?.closest(fixedColumn)).toBeInstanceOf(HTMLElement);
    expect(inputOf("memo").closest(fixedColumn)).toBeNull();
  });
});

const mailForm: ActionFormScreenDefinition = {
  id: "mail-form",
  type: "actionForm",
  handler: "shop:write:mail",
  fields: { to: { type: "text" }, subject: { type: "text" }, body: { type: "longText" } },
  mailto: { to: "to", subject: "subject", body: "body" },
  layout: { sections: [{ fields: ["to", "subject", "body"] }] },
};
const mailSetup: DetailSetup = {
  screens: [mailForm],
  user: { id: "u1", email: "u1@example.org", displayName: "u1" },
  frame: (view) => (
    <DraftStorageProvider value={createBrowserDraftStorage()}>{view}</DraftStorageProvider>
  ),
};

describe("unsent mail in a drawer", () => {
  afterEach(() => sessionStorage.clear());

  const openRecord = async (title: string, detail: DetailOverrides, setup: DetailSetup) => {
    const page = showDetail(
      { idParam: "orderId", ...detail },
      {
        from: orderList({ width: "popup" }),
        ...mailSetup,
        ...setup,
        record: (payload) => ({ ...order, id: payload["orderId"] }),
        answers: {
          [LIST_QUERY]: [
            { id: ORDER_ID, title: "Order 1" },
            { id: "o-2", title: "Order 2" },
          ],
          [PAYMENTS_QUERY]: paymentRows,
        },
      },
    );
    await click(await screen.findByText(title));
    await screen.findByTestId(DRAWER);
    return page;
  };

  test("stays with its record, also after a reload", async () => {
    const detail = { sections: [stateSection], actions: [drawerAction("write", "mail-form")] };
    const first = await openRecord("Order 1", detail, {});
    await click(await screen.findByTestId("render-edit-action-write"));
    await screen.findByTestId("field-subject");
    typeInto("subject", "For one");
    first.unmount();

    const other = await openRecord("Order 2", detail, {});
    await screen.findByTestId("field-value-state");
    expect(drawerOf("write")).toBeNull();
    await click(button("write"));
    await screen.findByTestId("field-subject");
    expect(inputOf("subject").value).toBe("");
    other.unmount();

    await openRecord("Order 1", detail, {});
    await waitFor(() => expect(inputOf("subject").value).toBe("For one"));
  });

  test("of a row action shown in place is gone once discarded", async () => {
    const write = drawerAction("write", "mail-form", { back: true });
    const detail = {
      tabs: true,
      sections: [stateSection, { ...paymentsTab, rowActions: [write] }],
    };
    await openRecord("Order 1", detail, {});
    const openForm = async () => {
      await click(await screen.findByTestId("row-pay-1-action-write"));
      await screen.findByTestId("field-subject");
    };
    await click(part("tabs-payments"));
    await openForm();
    typeInto("subject", "Discard me");
    await click(named("Back"));
    await discardDialog();
    await click(named("Discard"));
    await gone("write");

    await openForm();
    expect(inputOf("subject").value).toBe("");
  });
});

describe("in-place form of the popup", () => {
  test("shows in the same popup; Back without input returns to the tabs without asking", async () => {
    const { drawer } = await openEditForm();
    expect(screen.getAllByRole("dialog")).toEqual([drawer]);
    within(drawer).getByText("Edit subtitle");
    await click(named("Back"));
    await gone("edit");
    expect(screen.queryByTestId("drawer-discard-dialog")).toBeNull();
    part("tabs");
  });

  test("Escape closes only the form; with input it asks first", async () => {
    await openEditForm();
    typeInto("note", "draft");
    await userEvent.setup().keyboard("{Escape}");
    await discardDialog();
    screen.getByTestId(DRAWER);
    await click(named("Discard"));
    await gone("edit");
    screen.getByTestId(DRAWER);
  });

  test("a tab click asks once about unsent input, closes the form and switches the tab", async () => {
    await openEditForm({
      frame: (view) => (
        <>
          {view}
          <LeaveGuardDialog />
        </>
      ),
    });
    typeInto("note", "draft");
    await click(part("tabs-notes"));
    await discardDialog();
    await click(named("Discard"));
    await waitFor(() => expect(part("tabs-notes").getAttribute("aria-selected")).toBe("true"));
    expect(drawerOf("edit")).toBeNull();
    expect(screen.queryByTestId("leave-guard-dialog")).toBeNull();
  });

  test("a header action asks before it replaces a form holding input", async () => {
    await openEditForm();
    typeInto("note", "draft");
    await click(button("lost-header"));
    await discardDialog();
    await click(named("Keep editing"));
    await waitFor(() => expect(screen.queryByTestId("drawer-discard-dialog")).toBeNull());
    expect(inputOf("note").value).toBe("draft");
    await click(button("lost-header"));
    await discardDialog();
    await click(named("Discard"));
    await screen.findByTestId("toolbar-drawer-lost-header-body");
    expect(drawerOf("edit")).toBeNull();
    expect(inputOf("reason").value).toBe("");
  });

  test("saving closes the form and reloads the detail", async () => {
    const { dispatcher, count } = await openEditForm();
    const loads = count(ORDER_QUERY);
    typeInto("note", "done");
    await submitForm("edit");
    await gone("edit");
    expect(dispatcher.sent.map(({ type }) => type)).toEqual(["shop:write:note"]);
    await waitFor(() => expect(count(ORDER_QUERY)).toBeGreaterThan(loads));
  });
});

describe("unsent footer note of the popup", () => {
  test("survives opening and closing the form", async () => {
    await openEditForm();
    // The footer form is hidden while the form shows, but stays mounted and keeps its value.
    typeInto("memo", "keep me");
    await click(named("Back"));
    await gone("edit");
    expect(inputOf("memo").value).toBe("keep me");
  });

  test("a tab switch keeps it and asks nothing", async () => {
    const confirmer = mock(() => {});
    const unsetConfirmer = setLeaveConfirmer(confirmer);
    await openPopup();
    typeInto("memo", "keep me");
    await click(part("tabs-notes"));
    unsetConfirmer();
    expect(confirmer).not.toHaveBeenCalled();
    expect(part("tabs-notes").getAttribute("aria-selected")).toBe("true");
    expect(inputOf("memo").value).toBe("keep me");
  });

  test("a form opened from the footer carries it without asking", async () => {
    const { dispatcher } = await openPopup();
    typeInto("memo", "keep me");
    await click(named("Lost with reason"));
    await screen.findByTestId("toolbar-drawer-lost-body");
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    typeInto("reason", "price");
    await submitForm("lost");
    await waitFor(() =>
      expect(dispatcher.sent).toEqual([
        {
          type: "shop:write:lost",
          payload: { orderId: ORDER_ID, memo: "keep me", reason: "price" },
        },
      ]),
    );
  });

  // Same action id as the footer's drawer action, so only its origin tells them apart.
  test("a same-id drawer action outside the footer leaves it unsent", async () => {
    const { drawer, dispatcher, count } = await openPopup();
    typeInto("memo", "keep me");
    await click(named("Open note"));
    // The unsent footer note is asked about first; the form itself keeps it.
    await click(await screen.findByRole("button", { name: "Discard changes and continue" }));
    await screen.findByTestId("toolbar-drawer-lost");
    const loads = count(ORDER_QUERY);
    typeInto("note", "done");
    await submitForm("lost");
    await waitFor(() =>
      expect(dispatcher.sent.map(({ type }) => type)).toEqual(["shop:write:note"]),
    );
    await waitFor(() => expect(count(ORDER_QUERY)).toBeGreaterThan(loads));
    await click(within(drawer).getByRole("button", { name: "Close" }));
    await discardDialog();
  });
});
