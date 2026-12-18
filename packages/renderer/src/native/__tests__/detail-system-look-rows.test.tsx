import { afterEach, describe, expect, test } from "bun:test";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { Platform } = await import("react-native");
const { MetricsGroup, SectionRows } = await import("../projection-detail-parts.tsx");
const { NativeThemeProvider } = await import("../theme.tsx");
const { COLORS } = await import("../palette.ts");

const originalOs = Platform.OS;
afterEach(() => {
  cleanup();
  Object.defineProperty(Platform, "OS", { value: originalOs, configurable: true });
});

const noop = (): void => {};
const rows = [
  { key: "expose", title: "Exposés", count: 0, onPress: noop },
  { key: "tenants", title: "Mieter", count: 3, onPress: noop },
];
const metrics = [
  { field: "vacantSince", label: "Leer seit" },
  { field: "rent", label: "Kaltmiete" },
];
const record = { vacantSince: "—", rent: "850 €" };
const translate = (key: string): string => key;

function renderRows(theme = COLORS): void {
  render(
    <NativeThemeProvider theme={theme}>
      <SectionRows rows={rows} />
      <MetricsGroup metrics={metrics} record={record} translate={translate} locale="de" />
    </NativeThemeProvider>,
  );
}

describe("a record page in the iPhone system look", () => {
  test("a tab keeps its row at 0 but shows no number, and a figure that is only a dash is left out", () => {
    Object.defineProperty(Platform, "OS", { value: "ios", configurable: true });
    renderRows();
    expect(screen.getByTestId("projection-detail-section-expose").textContent).not.toContain("0");
    expect(screen.getByTestId("projection-detail-section-tenants").textContent).toContain("3");
    expect(screen.queryByTestId("projection-detail-metric-vacantSince")).toBeNull();
    screen.getByTestId("projection-detail-metric-rent");
  });

  test("the brand look and Android keep the 0 and the dash", () => {
    Object.defineProperty(Platform, "OS", { value: "ios", configurable: true });
    renderRows({ ...COLORS, brandLook: true });
    expect(screen.getByTestId("projection-detail-section-expose").textContent).toContain("0");
    screen.getByTestId("projection-detail-metric-vacantSince");
    cleanup();
    Object.defineProperty(Platform, "OS", { value: "android", configurable: true });
    renderRows();
    expect(screen.getByTestId("projection-detail-section-expose").textContent).toContain("0");
    screen.getByTestId("projection-detail-metric-vacantSince");
  });
});
