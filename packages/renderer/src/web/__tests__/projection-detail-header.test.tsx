// Record header: title, subtitle, badges, breadcrumb, slot, column width and place of the actions.

import { describe, expect, test } from "bun:test";
import { createEntity, createSelectField } from "@cosmicdrift/kumiko-framework/engine";
import type { ReactNode } from "react";
import type { FeatureSchema, NavApi } from "../../index.ts";
import { usePageHeaderSlot } from "../layout/page-header-slot.tsx";
import {
  actionButton,
  type DetailOverrides,
  type DetailSetup,
  detailScreen,
  mountDetail,
  nameSection,
  ORDER_ID,
  openCustomer,
  order,
  part,
  queryPart,
  type Row,
  twoTabs,
  withSwitchingTabs,
} from "./_projection-detail-stage.tsx";
import {
  cardOf,
  click,
  fireEvent,
  inShell,
  precedes,
  restoreViewportWidthAfterEach,
  screen,
  setViewportWidth,
  waitFor,
  within,
} from "./test-utils.tsx";

type Header = NonNullable<DetailOverrides["header"]>;

function SlotReader(): ReactNode {
  return <output data-testid="slot-narrow">{usePageHeaderSlot()?.narrowRecordTitle}</output>;
}
const HubHeader = (): ReactNode => <div data-testid="hub-header">hub</div>;

const totalMetric = { field: "total", label: "Total" };
const fullHeader: Header = { title: "customer", subtitle: "address", status: "state" };

const mountHeader = (header: Omit<Header, "title">, record: Row = {}, setup: DetailSetup = {}) =>
  mountDetail(
    { header: { title: "customer", ...header } },
    { record: { ...order, ...record }, ...setup },
  );

describe("title block", () => {
  test("names title, subtitle and status; only the status shares the row of the title", async () => {
    await mountDetail({ header: fullHeader });
    expect(part("title").textContent).toBe("Jamie Rivera");
    expect(part("subtitle").textContent).toBe("12 Canal St");
    expect(part("status").textContent).toBe("active");
    expect(part("status").parentElement).toBe(part("title").parentElement);
    expect(part("subtitle").parentElement).not.toBe(part("title").parentElement);
  });

  test("a screen without header and metrics shows neither", async () => {
    await mountDetail();
    expect(queryPart("title")).toBeNull();
    expect(queryPart("metrics")).toBeNull();
  });

  test.each([
    ["without metrics", {}],
    ["with metrics", { metrics: [totalMetric] }],
  ])("the subtitle stays visible in the shell %s", async (_name, metrics) => {
    await mountDetail({ header: fullHeader, ...metrics }, inShell);
    expect(part("subtitle").textContent).toBe("12 Canal St");
  });

  test("an empty subtitle without metrics renders no subtitle row and no band", async () => {
    await mountHeader({ subtitle: "address" }, { address: "" }, inShell);
    expect(queryPart("subtitle")).toBeNull();
    expect(queryPart("metrics")).toBeNull();
  });

  test("narrowSubtitle draws a second subtitle next to the full one", async () => {
    await mountHeader({ subtitle: "address", narrowSubtitle: "city" }, { city: "NYC" });
    expect(part("narrow-subtitle").textContent).toBe("NYC");
    expect(part("subtitle").textContent).toBe("12 Canal St");
  });

  test("an empty narrow value leaves the subtitle without a breakpoint wrapper", async () => {
    await mountHeader({ subtitle: "address", narrowSubtitle: "city" }, { city: "" });
    expect(queryPart("narrow-subtitle")).toBeNull();
    expect(part("subtitle").closest(".max-sm\\:hidden")).toBeNull();
  });

  test("narrowTitle reaches the page-header slot translated, next to the record title", async () => {
    const { frame } = inShell;
    await mountHeader(
      { narrowTitle: "Request" },
      {},
      {
        ...inShell,
        frame: (view, schema) =>
          frame?.(
            <>
              <SlotReader />
              {view}
            </>,
            schema,
          ),
      },
    );
    await waitFor(() => expect(screen.getByTestId("slot-narrow").textContent).toBe("Request"));
  });
});

describe("phone", () => {
  restoreViewportWidthAfterEach();

  test("the bar names the record once and the main action sits at the bottom edge", async () => {
    setViewportWidth(390);
    await mountDetail(
      { header: { title: "customer" }, actions: [{ ...openCustomer, style: "primary" }] },
      inShell,
    );
    expect(part("title").closest("[class*='max-sm:sr-only']")).not.toBeNull();
    const button = actionButton("open-customer");
    expect(button.closest("[class*='max-sm:fixed']")).not.toBeNull();
    expect(queryPart("actions")?.contains(button) ?? false).toBe(false);
  });
});

describe("subtitleHref", () => {
  test("an absolute http(s) URL renders the subtitle as an external link", async () => {
    const mapUrl = "https://maps.example.com/12-canal-st";
    await mountHeader({ subtitle: "address", subtitleHref: "mapUrl" }, { mapUrl });
    expect(part("subtitle").tagName).toBe("A");
    expect(part("subtitle").getAttribute("href")).toBe(mapUrl);
    expect(part("subtitle").getAttribute("target")).toBe("_blank");
  });

  test("a non-absolute value keeps the subtitle as plain text", async () => {
    await mountHeader({ subtitle: "address", subtitleHref: "mapUrl" }, { mapUrl: "/relative" });
    expect(part("subtitle").tagName).not.toBe("A");
    expect(part("subtitle").textContent).toBe("12 Canal St");
  });
});

describe("subtitle with several parts", () => {
  const targetScreen = (id: string, detailFor: string) => ({
    ...detailScreen({ id, query: `shop:query:${detailFor}:detail` }),
    detailFor,
  });
  const app: readonly FeatureSchema[] = [
    {
      featureName: "shop",
      entities: {},
      screens: [targetScreen("unit-detail", "unit"), targetScreen("house-detail", "house")],
    },
  ];
  const parts: Header["subtitle"] = [
    { field: "unitName", navigate: { entity: "unit", entityId: "unitId" } },
    { field: "houseName", navigate: { entity: "house", entityId: "houseId" } },
  ];
  const record = { unitName: "WE-12", unitId: "u-1", houseName: "Haus Ahornweg", houseId: "h-1" };
  const hrefFor: NavApi["hrefFor"] = (target) => {
    if ("screenId" in target) return `/${target.screenId}`;
    if (!["unit", "house"].includes(target.entity)) throw new Error("no detail screen");
    return `/${target.entity}/${target.id}`;
  };
  const mountParts = (changes: Row = {}, subtitle = parts, appFeatures = app) =>
    mountHeader({ subtitle }, { ...record, ...changes }, { appFeatures, nav: { hrefFor } });

  test("each part links to its record, one separator between; a click navigates in-app", async () => {
    const { navigated } = await mountParts();
    expect(part("subtitle-unitName").tagName).toBe("A");
    expect(part("subtitle-unitName").getAttribute("href")).toBe("/unit/u-1");
    expect(part("subtitle-houseName").getAttribute("href")).toBe("/house/h-1");
    expect(part("subtitle").textContent).toBe("WE-12 · Haus Ahornweg");
    expect(part("subtitle").querySelectorAll("[aria-hidden]")).toHaveLength(1);

    await click(part("subtitle-unitName"));
    expect(navigated).toEqual([{ entity: "unit", id: "u-1" }]);
  });

  test("a part with an empty value drops out together with its separator", async () => {
    await mountParts({ unitName: "" });
    expect(part("subtitle").textContent).toBe("Haus Ahornweg");
    expect(part("subtitle").querySelector("[aria-hidden]")).toBeNull();
  });

  test("an empty entityId value renders the part as text", async () => {
    await mountParts({ unitId: "" });
    expect(part("subtitle-unitName").tagName).not.toBe("A");
    expect(part("subtitle-unitName").textContent).toBe("WE-12");
    expect(part("subtitle-houseName").tagName).toBe("A");
  });

  test("an unresolvable target renders text instead of crashing", async () => {
    const garage = { field: "unitName", navigate: { entity: "garage", entityId: "unitId" } };
    await mountParts({}, [garage], []);
    expect(part("subtitle-unitName").tagName).not.toBe("A");
    expect(part("subtitle-unitName").textContent).toBe("WE-12");
  });
});

describe("badges", () => {
  test.each([
    ["the StatusTone heuristic colors a recognized value", "overdue", "text-status-bad"],
    ["an unmapped value falls back to the muted tone", "archived", "text-status-neutral"],
  ])("%s", async (_name, state, toneClass) => {
    await mountHeader({ status: "state" }, { state });
    expect(part("status").className).toContain(toneClass);
  });

  test("statusToneField picks the tone from another field than the badge text", async () => {
    await mountHeader(
      { status: "stateLabel", statusToneField: "state", statusTones: { custom: "bad" } },
      { state: "custom", stateLabel: "Ended on 31.03.2027" },
    );
    expect(part("status").textContent).toBe("Ended on 31.03.2027");
    expect(part("status").className).toContain("text-status-bad");
  });

  const twoBadges = { status: "state", secondaryStatus: "stage" };

  test("secondaryStatus with a null value renders no empty badge", async () => {
    await mountHeader(twoBadges, { stage: null });
    part("status");
    expect(queryPart("secondary-status")).toBeNull();
  });

  test("secondaryStatus renders a second badge with the shared tones", async () => {
    await mountHeader(twoBadges, { stage: "overdue" });
    part("status");
    expect(part("secondary-status").textContent).toBe("overdue");
    expect(part("secondary-status").className).toContain("text-status-bad");
  });

  test("secondaryStatusFormat translates the second badge without a hidden field", async () => {
    await mountHeader(
      { ...twoBadges, secondaryStatusFormat: { format: "enumOption", keyPrefix: "stage." } },
      { stage: "first" },
      { translations: { en: { "stage.first": "First reminder" } } },
    );
    expect(part("secondary-status").textContent).toBe("First reminder");
  });
});

describe("screen-form column", () => {
  const headerCard: DetailOverrides = { header: { title: "customer" }, metrics: [totalMetric] };

  test("a header card makes it a screen form without form card and dirty status", async () => {
    await mountDetail({ header: { title: "customer" } });
    screen.getByTestId("render-edit-form-scroll");
    // The head card (headerRegion) stays; only the form-level card is gone.
    expect(cardOf(screen.getByTestId("render-edit-form"))).toBeNull();
    expect(screen.queryByText(/unsaved/i)).toBeNull();
  });

  test.each<[string, DetailOverrides, string, string]>([
    ["a header card widens it to 4xl, left-aligned", headerCard, "max-w-4xl", "mx-auto"],
    [
      "a record title without a header card keeps 640px",
      { recordTitleField: "customer" },
      "max-w-[640px]",
      "max-w-4xl",
    ],
    [
      "an explicit layout.width wins over the header-card default and stays left-aligned",
      { ...headerCard, layout: { sections: [nameSection], width: "3xl" } },
      "max-w-3xl",
      "mx-auto",
    ],
  ])("%s", async (_name, overrides, expected, excluded) => {
    await mountDetail(overrides, inShell);
    const column = screen
      .getByTestId("render-edit-form-scroll")
      .querySelector(".max-w-4xl, .max-w-3xl, .max-w-full, .max-w-\\[640px\\]");
    expect(column?.classList.contains(expected)).toBe(true);
    expect(column?.classList.contains(excluded)).toBe(false);
  });
});

describe("actions in the title row", () => {
  // The smallest element that holds both the title and the action button.
  function headerContainer(): Element {
    const action = actionButton("open-customer");
    let element: Element | null = part("title");
    while (element !== null && !element.contains(action)) element = element.parentElement;
    if (element === null) throw new Error("title and action share no common ancestor");
    return element;
  }

  test("title and actions share a centered row, the metrics band follows below", async () => {
    await mountDetail({ header: fullHeader, metrics: [totalMetric], actions: [openCustomer] });
    expect(headerContainer().contains(part("metrics"))).toBe(false);
    expect(precedes(part("subtitle"), part("metrics"))).toBe(true);
    expect(precedes(headerContainer(), part("metrics"))).toBe(true);
    expect(part("title").parentElement?.className).toContain("items-center");
  });

  const noFooter = () => {
    expect(screen.queryByTestId("render-edit-form-actions")).toBeNull();
    expect(screen.queryByTestId("render-edit-form-actions-secondary")).toBeNull();
  };

  // Record-header actions once rendered below the active tab and moved with its length; they
  // belong to the head region in both layout modes.
  test.each([
    ["overview", "name"],
    ["history", "customer"],
  ])("on tab %s the text-only button is in the head, not in a footer", async (tab, field) => {
    await mountDetail(
      { header: { title: "customer" }, actions: [openCustomer], tabs: true, sections: twoTabs },
      { tab },
    );
    const button = actionButton("open-customer");
    expect(button.textContent).toBe("orders.action.openCustomer");
    expect(button.querySelector("svg")).toBeNull();
    noFooter();
    expect(precedes(button, screen.getByTestId(`field-${field}`))).toBe(true);
  });

  test("without actions there is no action area, empty strip or leftover footer", async () => {
    await mountDetail();
    expect(queryPart("actions")).toBeNull();
    noFooter();
  });

  test("switching tabs keeps the same action node and an open action error", async () => {
    const archive = { id: "archive", label: "Archive", handler: "shop:write:archive" };
    await mountDetail(
      {
        header: { title: "customer" },
        actions: [openCustomer, archive],
        tabs: true,
        sections: twoTabs,
      },
      {
        frame: withSwitchingTabs,
        server: {
          write: async () => ({
            isSuccess: false,
            error: {
              code: "BOOM",
              httpStatus: 500,
              i18nKey: "errors.boom",
              message: "archive failed",
            },
          }),
        },
      },
    );
    const buttonBefore = actionButton("open-customer");
    expect(screen.queryByTestId("field-customer")).toBeNull();
    await click(actionButton("archive"));
    const banner = await screen.findByTestId("render-edit-action-error");
    expect(banner.textContent).toContain("archive failed");

    await click(part("tabs-history"));
    const fieldOnHistory = await screen.findByTestId("field-customer");
    expect(screen.queryByTestId("field-name")).toBeNull();
    expect(actionButton("open-customer")).toBe(buttonBefore);
    expect(precedes(buttonBefore, fieldOnHistory)).toBe(true);
    expect(screen.getByTestId("render-edit-action-error").textContent).toContain("archive failed");
  });
});

describe("slots.header", () => {
  const slotted: DetailOverrides = {
    tabs: true,
    sections: twoTabs,
    slots: { header: { react: { __component: "HubHeader" } } },
  };
  const extensions = { HubHeader };

  test("shares one card with the header actions", async () => {
    await mountDetail({ ...slotted, actions: [openCustomer] }, { extensions });
    const slotCard = cardOf(screen.getByTestId("hub-header"));
    expect(slotCard).not.toBeNull();
    expect(cardOf(actionButton("open-customer"))).toBe(slotCard);
  });

  test("in the shell title and actions move up, the slot content is unframed", async () => {
    await mountDetail(
      { ...slotted, header: { title: "customer" }, actions: [openCustomer] },
      { ...inShell, extensions },
    );
    const headerActions = document.querySelector("[data-kumiko-layout='page-header-actions']");
    expect(headerActions?.contains(actionButton("open-customer"))).toBe(true);
    // The body title block holds the only h1; the shell header names the record as a plain crumb.
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Jamie Rivera");
    expect(within(screen.getByRole("banner")).queryByRole("heading", { level: 1 })).toBeNull();
    const slot = screen.getByTestId("hub-header");
    expect(cardOf(slot)).toBeNull();
    // The metric band owns the horizontal inset; the slot must sit inside it.
    expect(part("metrics").contains(slot)).toBe(true);
    // Own unstyled row, not inside the muted subtitle line.
    expect(slot.closest("[data-kumiko-layout='metric-band-lead']")?.className).toBe("");
  });

  test.each([
    [
      "recordTitleField is the last breadcrumb, after the list crumb",
      { recordTitleField: "customer" },
      "Jamie Rivera",
    ],
    [
      "without recordTitleField the screen title is the last breadcrumb",
      {},
      "screen:order-detail.title",
    ],
  ])("%s", async (_name, titleField, lastCrumb) => {
    await mountDetail(
      { ...slotted, listScreenId: "order-list", ...titleField },
      {
        ...inShell,
        extensions,
        nav: { route: { screenId: "order-detail", entityId: order.id } },
        screens: [{ id: "order-list", type: "entityList", entity: "order", columns: ["name"] }],
      },
    );
    // The record title arrives with the query result; only then could a crumb show it.
    expect(screen.getByTestId("field-name").textContent).toContain("Loft 4B");
    const crumbs = document.querySelectorAll(
      "[data-kumiko-layout='shell-header'] [data-slot='breadcrumb-item']",
    );
    expect([...crumbs].map((crumb) => crumb.textContent)).toEqual([expect.any(String), lastCrumb]);
  });
});

describe("status edit in the header", () => {
  const statusEdit = { entity: "order", handler: "shop:write:set-state" };
  const entities = {
    order: createEntity({
      name: "order",
      fields: { state: createSelectField({ options: ["active", "done"] }) },
    }),
  };
  const header: Header = { title: "customer", status: "state", statusEdit };
  const picker = () => screen.getByRole<HTMLSelectElement>("combobox", { name: "state" });

  test("choosing a status writes it for this record and reloads the page", async () => {
    let state = "active";
    const { dispatcher } = await mountDetail(
      { header },
      {
        record: () => ({ ...order, state }),
        feature: { entities },
        server: {
          write: async () => {
            state = "done";
            return { isSuccess: true, data: {} };
          },
        },
      },
    );

    fireEvent.change(picker(), { target: { value: "done" } });

    await waitFor(() => expect(part("status").textContent).toContain("done"));
    expect(dispatcher.sent).toEqual([
      { type: "shop:write:set-state", payload: { id: ORDER_ID, state: "done" } },
    ]);
  });

  test("a refused write shows the error and keeps the status", async () => {
    await mountDetail(
      { header },
      {
        feature: { entities },
        server: {
          write: async () => ({
            isSuccess: false,
            error: {
              code: "locked",
              httpStatus: 409,
              i18nKey: "kumiko.errors.locked",
              message: "locked",
            },
          }),
        },
      },
    );

    fireEvent.change(picker(), { target: { value: "done" } });

    expect((await screen.findByRole("alert")).textContent).toContain("locked");
    expect(picker().value).toBe("active");
  });

  test("a later header action that works takes the status error away", async () => {
    await mountDetail(
      {
        header,
        actions: [
          { kind: "writeHandler", id: "accept", label: "Accept", handler: "shop:write:accept" },
        ],
      },
      {
        feature: { entities },
        server: {
          write: async (type) =>
            type === "shop:write:set-state"
              ? {
                  isSuccess: false,
                  error: {
                    code: "locked",
                    httpStatus: 409,
                    i18nKey: "kumiko.errors.locked",
                    message: "locked",
                  },
                }
              : { isSuccess: true, data: {} },
        },
      },
    );
    fireEvent.change(picker(), { target: { value: "done" } });
    await screen.findByRole("alert");

    await click(actionButton("accept"));

    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });

  test("without statusEdit the badge offers no choice", async () => {
    await mountDetail({ header: fullHeader }, { feature: { entities } });
    expect(screen.queryByRole("combobox")).toBeNull();
  });
});
