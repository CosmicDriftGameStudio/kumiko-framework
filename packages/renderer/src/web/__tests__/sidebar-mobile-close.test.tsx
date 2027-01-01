import { describe, expect, test } from "bun:test";
import type { FeatureSchema } from "../../index.ts";
import { DefaultAppShell } from "../layout/default-app-shell.tsx";
import { atViewportWidth, fireEvent, render, screen } from "./test-utils.tsx";

const schema = {
  featureName: "shop",
  entities: {},
  screens: [],
  navs: [
    { id: "orders", label: "Orders", screen: "orders", order: 1 },
    {
      id: "notes",
      label: "Notes",
      target: { featureId: "shop", action: "open" },
      createAction: { label: "New note", screen: "new-note" },
      order: 2,
    },
    {
      id: "more",
      label: "More",
      order: 3,
      collapsible: true,
      createAction: { label: "New stock", screen: "new-stock" },
      actions: [{ label: "Import stock", target: { featureId: "shop", action: "open" } }],
    },
    { id: "stock", label: "Stock", screen: "stock", parent: "more" },
  ],
} as FeatureSchema;

const drawer = () => document.querySelector("[data-mobile='true']");

function inOpenDrawer(act: () => void): void {
  window.localStorage.clear();
  atViewportWidth(500, () => {
    render(
      <DefaultAppShell brand={<span>Shop</span>} schema={schema} settingsScreenId="settings">
        content
      </DefaultAppShell>,
    );
    const trigger = document.querySelector("[data-sidebar='trigger']");
    if (trigger === null) throw new Error("no sidebar trigger");
    fireEvent.click(trigger);
    expect(drawer()).not.toBeNull();
    act();
  });
}

describe("the phone drawer", () => {
  test.each([
    ["a screen entry", () => screen.getByRole("link", { name: "Orders" })],
    ["a target entry", () => screen.getByRole("button", { name: "Notes" })],
    ["a create action that opens a screen", () => screen.getByRole("link", { name: "New note" })],
    ["the settings link", () => screen.getByRole("link", { name: "Settings" })],
  ])("closes after a click on %s", (_name, destination) => {
    inOpenDrawer(() => {
      fireEvent.click(destination());
      expect(drawer()).toBeNull();
    });
  });

  test("closes after a click on the entry of the screen already open", () => {
    inOpenDrawer(() => {
      fireEvent.click(screen.getByRole("link", { name: "Orders" }));
      const trigger = document.querySelector("[data-sidebar='trigger']");
      if (trigger !== null) fireEvent.click(trigger);
      fireEvent.click(screen.getByRole("link", { name: "Orders" }));
      expect(drawer()).toBeNull();
    });
  });

  test("stays open while a group is opened", () => {
    inOpenDrawer(() => {
      fireEvent.click(screen.getByRole("button", { name: "More" }));
      expect(drawer()).not.toBeNull();
    });
  });
});

describe("row actions", () => {
  test.each([
    ["the + link", () => screen.getByRole("link", { name: "New stock" })],
    ["a hover action", () => screen.getByRole("button", { name: "Import stock" })],
  ])("%s does not open or close its group", (_name, action) => {
    window.localStorage.clear();
    render(
      <DefaultAppShell brand={<span>Shop</span>} schema={schema}>
        content
      </DefaultAppShell>,
    );
    const group = () => screen.getByRole("button", { name: "More" }).getAttribute("aria-expanded");
    const before = group();
    expect(before).not.toBeNull();
    fireEvent.click(action());
    expect(group()).toBe(before);
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    expect(group()).not.toBe(before);
  });
});

describe("the bottom bar with an Administration group", () => {
  const appSchema = {
    featureName: "shop",
    entities: {},
    screens: [],
    navs: [
      { id: "orders", label: "Orders", icon: "list", screen: "orders", order: 1 },
      { id: "offers", label: "Offers", icon: "file", screen: "offers", order: 2 },
      { id: "audit", label: "Audit", screen: "audit", order: 3, adminArea: "tenant" },
      { id: "sessions", label: "Sessions", screen: "sessions", order: 4, adminArea: "tenant" },
    ],
  } as FeatureSchema;

  test("keeps the own pages and opens the drawer from its last entry", () => {
    window.localStorage.clear();
    atViewportWidth(500, () => {
      render(
        <DefaultAppShell brand={<span>Shop</span>} schema={appSchema}>
          content
        </DefaultAppShell>,
      );
      const bar = document.querySelector("[data-kumiko-layout='mobile-nav-bar']");
      expect(Array.from(bar?.children ?? [], (entry) => entry.textContent)).toEqual([
        "Orders",
        "Offers",
        "Administration",
      ]);
      fireEvent.click(screen.getByRole("button", { name: "Administration" }));
      expect(drawer()).not.toBeNull();
    });
  });
});
