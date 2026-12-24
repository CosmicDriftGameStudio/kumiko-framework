import { describe, expect, test } from "bun:test";
import { PII_ERASED_SENTINEL } from "@cosmicdrift/kumiko-types/kms-adapter-types";
import { render as renderWithoutProviders } from "@testing-library/react";
import { EMPTY_VALUE_PLACEHOLDER } from "../../../headless/index.ts";
import {
  createStaticLocaleResolver,
  LocaleProvider,
  PrimitivesProvider,
  type StatusBadgeProps,
} from "../../../index.ts";
import { classesOf } from "../../__tests__/_primitives-helpers.tsx";
import {
  byId,
  type Column,
  col,
  mountTable,
  PHONE,
  rowsOf,
} from "../../__tests__/_table-stage.tsx";
import { restoreViewportWidthAfterEach, screen } from "../../__tests__/test-utils.tsx";
import { defaultPrimitives } from "../index.tsx";

restoreViewportWidthAfterEach();

type Values = Parameters<typeof rowsOf>[number];

const { DataTable } = defaultPrimitives;

const mountRows = (columns: readonly Column[], ...values: Values[]) =>
  mountTable({ columns, rows: rowsOf(...values) });

const pillIn = (testId: string) =>
  byId(testId).querySelector("[data-status-dot]")?.parentElement?.className;
const iconIn = (testId: string, icon: string) =>
  byId(testId).querySelector(`[data-cell-icon="${icon}"]`);

function CustomStatusBadge({ value, tone }: StatusBadgeProps) {
  return (
    <span data-testid="custom-badge" data-tone={tone}>
      {value}
    </span>
  );
}

describe("header and body cells line up", () => {
  // happy-dom doesn't compute Tailwind layout, so resolve the effective inline
  // padding the way Tailwind's cascade does: p-* < px-* < pl-*/pr-*. Variant-
  // prefixed utilities (e.g. `[&:has([role=checkbox])]:pr-0`) only apply
  // conditionally and are skipped.
  function inlinePadding(testId: string) {
    const tokens = classesOf(testId).filter((token) => !token.includes(":"));
    const paddingFor = (prefix: string): string | undefined =>
      tokens
        .filter((token) => token.startsWith(`${prefix}-`))
        .at(-1)
        ?.slice(prefix.length + 1);
    const both = paddingFor("px") ?? paddingFor("p");
    return { left: paddingFor("pl") ?? both, right: paddingFor("pr") ?? both };
  }

  test.each<[string, string, { onSortChange?: () => void }]>([
    ["number column without sort wiring", "revision", {}],
    ["text column without sort wiring", "title", {}],
    ["number column with sort wiring", "revision", { onSortChange: () => {} }],
    ["text column with sort wiring", "title", { onSortChange: () => {} }],
  ])("%s", (_name, field, sorting) => {
    const columns = [col("revision", { type: "number" }), col("title", { sortable: true })];
    mountTable({ columns, rows: rowsOf({ revision: 1, title: "First" }), ...sorting });
    const header = inlinePadding(`column-${field}`);
    expect(header.left).toBeDefined();
    expect(header).toStrictEqual(inlinePadding(`cell-r1-${field}`));
  });

  test("headers wrap, text cells truncate, row actions stay on one line", () => {
    mountTable({
      columns: [col("title"), col("note", { sortable: true })],
      rows: rowsOf({ title: "Nordlicht Immobilien GmbH", note: "0 von 5 Mandanten" }),
      onSortChange: () => {},
      rowActions: [{ id: "edit", label: "Bearbeiten", onTrigger: () => {} }],
    });
    expect(classesOf("column-title")).toContain("whitespace-normal");
    expect(classesOf("column-title")).not.toContain("truncate");
    expect(classesOf("column-note")).toContain("whitespace-normal");
    expect(classesOf("column-note")).not.toContain("truncate");
    expect(classesOf("cell-r1-title")).toContain("truncate");
    expect(classesOf("cell-r1-title")).not.toContain("whitespace-normal");
    expect(classesOf("cell-r1-note")).toContain("truncate");
    expect(classesOf("cell-r1-note")).not.toContain("whitespace-normal");
    expect(classesOf("cell-r1-actions")).toContain("whitespace-nowrap");
  });
});

describe("empty and erased values", () => {
  test.each([
    ["empty string", ""],
    ["whitespace-only string", "  "],
    ["null", null],
  ])("%s shows the emptyPlaceholder if one is set, else a blank cell", (_name, value) => {
    const withPlaceholder = col("note", { emptyPlaceholder: EMPTY_VALUE_PLACEHOLDER });
    mountRows([col("city"), withPlaceholder], { city: value, note: value });
    expect(byId("cell-r1-city").textContent).toBe("");
    expect(byId("cell-r1-note").textContent).toBe(EMPTY_VALUE_PLACEHOLDER);
    expect(byId("cell-r1-note").querySelector('[data-empty-cell="true"]')).not.toBeNull();
  });

  test("a non-empty value is rendered as-is", () => {
    mountRows([col("tenants")], { tenants: "Tenant Alpha, Tenant Beta" });
    expect(byId("cell-r1-tenants").textContent).toBe("Tenant Alpha, Tenant Beta");
    expect(byId("cell-r1-tenants").querySelector('[data-empty-cell="true"]')).toBeNull();
  });

  test("an erased PII value shows the translated erased label, not the sentinel", () => {
    const table = { columns: [col("name")], rows: rowsOf({ name: PII_ERASED_SENTINEL }) };
    const resolver = createStaticLocaleResolver();
    mountTable(table, undefined, (element) => (
      <LocaleProvider resolver={resolver}>{element}</LocaleProvider>
    ));
    expect(byId("cell-r1-name").textContent).toBe("kumiko.pii.erased");
  });
});

describe("icons", () => {
  test("iconField draws the row's icon left of the value in the tone's colour", () => {
    mountRows([col("name", { iconField: "icon", iconToneField: "tone" })], {
      name: "Pump",
      icon: "flag",
      tone: "positive",
    });
    const svg = iconIn("cell-r1-name", "flag")?.querySelector("svg");
    expect(svg?.getAttribute("class")).toContain("text-status-ok");
    expect(byId("cell-r1-name").textContent).toBe("Pump");
  });

  test("an unknown icon key draws no icon", () => {
    mountRows([col("name", { iconField: "icon" })], { name: "Pump", icon: "no-such-icon" });
    expect(byId("cell-r1-name").querySelector("[data-cell-icon]")).toBeNull();
  });
});

describe("hint columns", () => {
  const hint = { emptyLabel: "none", reasonLabel: "why", detailField: "detail" };

  test("the row icon stands on the sentence line with the detail below", () => {
    mountRows([col("name", { iconField: "icon", hint })], {
      name: "Call back",
      icon: "phone",
      detail: "Due today",
    });
    const cell = byId("cell-r1-name");
    expect(iconIn("cell-r1-name", "phone")).not.toBeNull();
    expect(cell.textContent).toContain("Call back");
    expect(cell.textContent).toContain("Due today");
    expect(cell.querySelector("[data-hint-detail-inline]")).toBeNull();
  });

  test("detailPlacement inline puts the muted detail on the sentence line", () => {
    mountRows([col("name", { hint: { ...hint, detailPlacement: "inline" } })], {
      name: "The Lost Lullaby",
      detail: "1962",
    });
    const detail = byId("cell-r1-name").querySelector("[data-hint-detail-inline]");
    expect(detail?.textContent).toBe("1962");
    expect(detail?.parentElement?.textContent).toContain("The Lost Lullaby");
  });
});

describe("badges", () => {
  test("badgeDetailField draws a muted line under the badge, nothing without a detail", () => {
    mountRows(
      [col("name", { display: "badge", badgeDetailField: "detail" })],
      { name: "Open", detail: "since Monday" },
      { name: "Closed" },
    );
    const detail = screen.getByText("since Monday");
    expect(detail.className).toContain("text-muted-foreground");
    expect(detail.previousElementSibling?.textContent).toBe("Open");
    expect(byId("cell-r2-name").textContent).toBe("Closed");
  });

  test("the info and violet tones draw blue and violet pills", () => {
    mountRows(
      [col("name", { display: "badge", badgeToneField: "tone" })],
      { name: "Blue", tone: "info" },
      { name: "Purple", tone: "violet" },
    );
    expect(pillIn("cell-r1-name")).toContain("text-status-active");
    expect(pillIn("cell-r2-name")).toContain("text-status-violet");
  });

  const selectTable = {
    columns: [col("state", { type: "select", optionLabels: { active: "Active" } })],
    rows: rowsOf({ state: "active" }),
  };

  test("a select cell uses the StatusBadge registered in the PrimitivesProvider", () => {
    const registry = { ...defaultPrimitives, StatusBadge: CustomStatusBadge };
    mountTable(selectTable, undefined, (element) => (
      <PrimitivesProvider value={registry}>{element}</PrimitivesProvider>
    ));
    expect(byId("custom-badge").textContent).toBe("Active");
    expect(byId("custom-badge").getAttribute("data-tone")).toBe("ok");
  });

  test("without a provider a select cell falls back to the built-in pill", () => {
    renderWithoutProviders(<DataTable {...selectTable} testId="t" />);
    expect(screen.queryByTestId("custom-badge")).toBeNull();
    expect(byId("cell-r1-state").textContent).toBe("Active");
  });
});

describe("image columns", () => {
  const urlColumn = col("cover", { renderer: { format: "image" } });
  const imageColumn = col("cover", { ...urlColumn, fileDisplay: { kind: "image" } });
  const PICTURE_URL = "https://cdn.example.com/a.png";
  const imageIn = (testId: string) => byId(testId).querySelector("img");

  test("http(s) URLs and same-origin file links become thumbnails", () => {
    mountRows([imageColumn], { cover: PICTURE_URL }, { cover: "/api/files/link/abc" });
    expect(imageIn("cell-r1-cover")?.getAttribute("src")).toBe(PICTURE_URL);
    expect(imageIn("cell-r2-cover")?.getAttribute("src")).toBe("/api/files/link/abc");
  });

  test("javascript: URLs and other same-origin paths are not loaded", () => {
    mountRows([imageColumn], { cover: "javascript:alert(1)" }, { cover: "/api/auth/logout" });
    expect(byId("cell-r1-cover").querySelector("img[src^='javascript']")).toBeNull();
    expect(imageIn("cell-r2-cover")).toBeNull();
  });

  test.each([
    ["an image renderer", urlColumn],
    ["an image file display", imageColumn],
  ])("%s keeps its header text for screen readers only", (_name, column) => {
    mountRows([col("name"), column], { name: "Pump", cover: PICTURE_URL });
    const hiddenHeaderText = (name: string) =>
      screen.getByRole("columnheader", { name }).querySelector(".sr-only")?.textContent;
    expect(hiddenHeaderText("Cover")).toBe("Cover");
    expect(hiddenHeaderText("Name")).toBeUndefined();
  });
});

describe("format cells", () => {
  const translations: Record<string, string> = { "s.failed": "Broken", "app.never": "noch nie" };
  const resolver = {
    ...createStaticLocaleResolver(),
    translate: (key: string) => translations[key] ?? key,
  };

  function mountTranslated(columns: readonly Column[], values: Values, width?: number): void {
    mountTable({ columns, rows: rowsOf(values) }, width, (element) => (
      <LocaleProvider resolver={resolver}>{element}</LocaleProvider>
    ));
  }

  test("enumOption with tones draws the translated label as a toned pill", () => {
    const tones = { failed: "bad" } as const;
    const status = col("status", { renderer: { format: "enumOption", keyPrefix: "s.", tones } });
    mountTranslated([status], { status: "failed" });
    expect(pillIn("cell-r1-status")).toContain("text-status-bad");
    expect(byId("cell-r1-status").textContent).toBe("Broken");
  });

  test("enumOption with the accent tone draws a primary-colored pill", () => {
    const tones = { running: "accent" } as const;
    const status = col("status", { renderer: { format: "enumOption", keyPrefix: "s.", tones } });
    mountRows([status], { status: "running" });
    expect(pillIn("cell-r1-status")).toContain("text-primary");
  });

  test("chips draws one pill per entry and copyable adds a copy button", () => {
    mountRows([col("apps", { renderer: { format: "chips" } }), col("key", { copyable: true })], {
      apps: ["Shop", "Blog"],
      key: "abc-123",
    });
    screen.getByText("Shop");
    screen.getByText("Blog");
    byId("cell-copy-r1-key");
    expect(screen.queryByTestId("cell-copy-r1-apps")).toBeNull();
  });

  test("a formatted cell with a link renders the text as a link", () => {
    const linkFor = () => ({ href: "/fix", onPress: () => {} });
    mountRows([col("message", { renderer: { format: "i18nText" }, linkFor })], {
      message: "Login rejected",
    });
    const link = byId("cell-r1-message").querySelector("a");
    expect(link?.getAttribute("href")).toBe("/fix");
    expect(link?.textContent).toBe("Login rejected");
  });

  const lastSeen = (options: { emptyLabel?: string }) =>
    col("lastSeenAt", { renderer: { format: "timestamp", ...options } });

  test("an empty timestamp shows its translated emptyLabel only when one is set", () => {
    mountTranslated([lastSeen({ emptyLabel: "app.never" })], { lastSeenAt: null });
    expect(byId("cell-r1-lastSeenAt").textContent).toBe("noch nie");
  });

  test("an empty timestamp without emptyLabel keeps its placeholder", () => {
    mountTranslated([lastSeen({})], { lastSeenAt: null });
    expect(byId("cell-r1-lastSeenAt").textContent).not.toBe("noch nie");
  });

  test("the narrow card keeps the emptyLabel line instead of dropping it as blank", () => {
    const columns = [col("name"), lastSeen({ emptyLabel: "app.never" })];
    mountTranslated(columns, { name: "Laptop", lastSeenAt: null }, PHONE);
    expect(byId("row-r1").textContent).toContain("noch nie");
  });
});
