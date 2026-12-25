import { describe, expect, test } from "bun:test";
import { textBlocksClient } from "@cosmicdrift/kumiko-bundled-features/template-resolver/web";
import {
  createStaticLocaleResolver,
  kumikoDefaultTranslations,
  LocaleProvider,
  mergeTranslations,
} from "@cosmicdrift/kumiko-renderer";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { OverriddenByCell, StatusCell, TitleCell } from "../cells.tsx";
import { documentDesignerClient } from "../client-plugin.tsx";

const translations = mergeTranslations(
  mergeTranslations(kumikoDefaultTranslations, textBlocksClient().translations ?? {}),
  mergeTranslations(documentDesignerClient().translations ?? {}, {
    en: {
      "moneyHorse:template.creditSchedule.title": "Credit repayment schedule",
      "money-horse:notify.rent-due.when": "Sent when a rent becomes due.",
    },
  }),
);

function renderCell(cell: (props: never) => ReactNode, row: Record<string, unknown>): void {
  const Cell = cell as (props: { row: Record<string, unknown> }) => ReactNode;
  render(
    <LocaleProvider
      resolver={createStaticLocaleResolver({ locale: "en" })}
      fallbackBundles={[translations]}
    >
      <Cell row={row} />
    </LocaleProvider>,
  );
}

const baseRow = {
  id: "document-pdf|money-horse:credit-schedule",
  slug: "money-horse:credit-schedule",
  kind: "document-pdf",
  origin: "system",
  locales: ["de"],
  status: "active",
  version: 3,
  modifiedAt: "2026-10-01T08:00:00Z",
};

describe("template overview cells", () => {
  test("a locked override shows the not-delivered status text", () => {
    renderCell(StatusCell as never, {
      ...baseRow,
      title: "Credit repayment schedule",
      lockedOverride: true,
      lockedOverrideI18nKey: "templateResolver.overview.lockedOverride",
    });

    const badge = screen.getByTestId("document-designer-locked-override");
    expect(badge.textContent).toBe("Not delivered");
    expect(badge.parentElement?.getAttribute("title")).toContain("not delivered");
  });

  test("a row without a locked override shows no such text", () => {
    renderCell(StatusCell as never, {
      ...baseRow,
      title: "Credit repayment schedule",
      lockedOverride: false,
      lockedOverrideI18nKey: null,
    });

    expect(screen.queryByTestId("document-designer-locked-override")).toBeNull();
  });

  test("a title that is an i18n key shows the translation, plain titles stay as seeded", () => {
    renderCell(TitleCell as never, {
      ...baseRow,
      title: "moneyHorse:template.creditSchedule.title",
    });
    screen.getByText("Credit repayment schedule");
    expect(screen.queryByText("moneyHorse:template.creditSchedule.title")).toBeNull();
  });

  test("a plain title is shown unchanged", () => {
    renderCell(TitleCell as never, { ...baseRow, title: "Rechnung Hausverwaltung" });
    screen.getByText("Rechnung Hausverwaltung");
  });

  test("a variant row names its base, a base row does not", () => {
    renderCell(TitleCell as never, {
      ...baseRow,
      slug: "money-horse:credit-schedule:furnished",
      title: "Möbliert",
      variantOf: "money-horse:credit-schedule",
    });
    expect(screen.getByTestId("document-designer-variant-of").textContent).toBe(
      "Variant of money-horse:credit-schedule",
    );
    screen.getByText("Möbliert");
  });

  test("a base row shows no variant label", () => {
    renderCell(TitleCell as never, { ...baseRow, title: "Base", variantsEnabled: true });
    expect(screen.queryByTestId("document-designer-variant-of")).toBeNull();
  });

  test("a mail row says when it is sent instead of showing its slug", () => {
    renderCell(TitleCell as never, {
      ...baseRow,
      kind: "mail",
      slug: "money-horse:notify:rent-due",
      title: "Rent due",
      usedBy: [{ feature: "money-horse", notification: "rent-due" }],
    });
    screen.getByText("Sent when a rent becomes due.");
    expect(screen.queryByText("money-horse:notify:rent-due")).toBeNull();
  });

  test("the overridden-by cell reads the count from the row", () => {
    renderCell(OverriddenByCell as never, {
      ...baseRow,
      title: "T",
      overriddenBy: { active: 1, total: 2 },
    });
    screen.getByText("1 of 2 tenants");
  });

  test("the overridden-by cell shows the tenants count without a tenant total", () => {
    renderCell(OverriddenByCell as never, {
      ...baseRow,
      title: "T",
      overriddenBy: { active: 3, total: null },
    });
    screen.getByText("3 tenants");
  });

  test("the overridden-by cell shows a placeholder when the row has no count", () => {
    renderCell(OverriddenByCell as never, { ...baseRow, title: "T" });
    expect(screen.queryByText(/tenants/)).toBeNull();
  });
});
