import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { ReactNode } from "react";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

await import("../test-setup/react-native-web-alias.ts");
mockSafeAreaContext({ top: 0, left: 0, right: 0, bottom: 0 });
const { Platform } = await import("react-native");
const { NativeButton } = await import("../button.tsx");
const { NativeStatusBadge } = await import("../status-badge.tsx");
const { LockedFieldRow, useInputPlaceholder } = await import("../field-row.tsx");
const { FieldChromeContext } = await import("../field-context.ts");
const { SignInPage } = await import("../sign-in-page.tsx");
const { SignInBrandProvider } = await import("../sign-in-parts.tsx");
const { AppLock } = await import("../app-lock.tsx");
const { rowSummary } = await import("../embedded-list-row.tsx");
const { NativeDataTable } = await import("../data-table.tsx");
const { LEASE_COLUMNS, LEASE_ROWS } = await import("../test-setup/lease-fixture.ts");
const { NativeThemeProvider } = await import("../theme.tsx");
const { COLORS } = await import("../palette.ts");

afterEach(cleanup);

const originalOs = Platform.OS;
function setPlatform(os: "android" | "ios" | "web"): void {
  Object.defineProperty(Platform, "OS", { value: os, configurable: true });
}
beforeEach(() => setPlatform("ios"));
afterEach(() => setPlatform(originalOs as "android" | "ios" | "web"));

const BRAND_LOOK = { ...COLORS, brandLook: true };
// Styles are cached per theme object; a fresh object keeps this file's iOS styles apart from other files' Android ones.
const SYSTEM_LOOK = { ...COLORS };

function style(element: HTMLElement): CSSStyleDeclaration {
  return getComputedStyle(element);
}

describe("buttons on the iPhone system look", () => {
  test("a full-width primary button is a capsule of 50 points", () => {
    render(
      <NativeThemeProvider theme={SYSTEM_LOOK}>
        <NativeButton variant="primary" width="full">
          Anmelden
        </NativeButton>
      </NativeThemeProvider>,
    );
    const button = screen.getByRole("button", { name: "Anmelden" });
    expect(style(button).borderRadius).toBe("999px");
    expect(style(button).minHeight).toBe("50px");
  });

  test("a secondary button has a grey fill, no frame and a tinted label", () => {
    render(
      <NativeThemeProvider theme={SYSTEM_LOOK}>
        <NativeButton variant="secondary" width="full">
          Bearbeiten
        </NativeButton>
      </NativeThemeProvider>,
    );
    const button = screen.getByRole("button", { name: "Bearbeiten" });
    expect(style(button).borderTopWidth === "" || style(button).borderTopWidth === "0px").toBe(
      true,
    );
    expect(style(button).borderRadius).toBe("999px");
    expect(style(screen.getByText("Bearbeiten")).textDecorationLine).not.toBe("underline");
  });

  test("a link button is not underlined", () => {
    render(
      <NativeThemeProvider theme={SYSTEM_LOOK}>
        <NativeButton variant="link">Mehr</NativeButton>
      </NativeThemeProvider>,
    );
    expect(style(screen.getByText("Mehr")).textDecorationLine).not.toBe("underline");
  });

  test("the brand look keeps the rounded bar", () => {
    render(
      <NativeThemeProvider theme={BRAND_LOOK}>
        <NativeButton variant="primary" width="full">
          Anmelden
        </NativeButton>
      </NativeThemeProvider>,
    );
    expect(style(screen.getByRole("button", { name: "Anmelden" })).borderRadius).not.toBe("999px");
  });
});

const CHROME = {
  shape: "line",
  label: "Beleg-Nr.",
  labelId: "beleg",
  required: true,
  hasError: false,
} as const;

function Placeholder(): React.ReactNode {
  return <span data-testid="placeholder">{useInputPlaceholder(undefined) ?? "none"}</span>;
}

describe("field rows on the iPhone system look", () => {
  test("a locked value stands right of its label in two texts, without a colon", () => {
    render(<LockedFieldRow chrome={CHROME} text="R-2026-14" />);
    screen.getByText("Beleg-Nr.");
    expect(style(screen.getByText("R-2026-14")).textAlign).toBe("right");
    expect(screen.queryByText(/:/)).toBeNull();
  });

  test("a required field shows no 'required' placeholder", () => {
    render(
      <FieldChromeContext value={CHROME}>
        <Placeholder />
      </FieldChromeContext>,
    );
    expect(screen.getByTestId("placeholder").textContent).toBe("none");
  });

  test("web keeps the 'required' placeholder", () => {
    setPlatform("web");
    render(
      <FieldChromeContext value={CHROME}>
        <Placeholder />
      </FieldChromeContext>,
    );
    expect(screen.getByTestId("placeholder").textContent).not.toBe("none");
  });

  test("the brand look keeps the 'required' placeholder", () => {
    render(
      <NativeThemeProvider theme={BRAND_LOOK}>
        <FieldChromeContext value={CHROME}>
          <Placeholder />
        </FieldChromeContext>
      </NativeThemeProvider>,
    );
    expect(screen.getByTestId("placeholder").textContent).not.toBe("none");
  });
});

const TONED_COLUMNS = LEASE_COLUMNS.map((column) =>
  column.field === "status"
    ? { ...column, optionTones: { active: "ok", "notice-given": "warn" } as const }
    : column,
);

describe("rows and chips on the iPhone system look", () => {
  test("a screen symbol alone draws no tile, a settled status draws no dot", () => {
    render(<NativeDataTable columns={TONED_COLUMNS} rows={LEASE_ROWS.slice(0, 1)} />);
    expect(screen.queryByTestId("row-tile")).toBeNull();
    expect(screen.queryByTestId("row-status-dot")).toBeNull();
    expect(screen.queryByText("Laufend")).toBeNull();
  });

  test("a status that departs from the normal state draws a dot and keeps its word", () => {
    render(<NativeDataTable columns={TONED_COLUMNS} rows={LEASE_ROWS.slice(2, 3)} />);
    expect(screen.getAllByTestId("row-status-dot")).toHaveLength(1);
    expect(screen.getByText(/Gekündigt/).textContent).toContain("Gekündigt");
  });

  test("a list row is a white cell and its separator runs to the right edge", () => {
    render(<NativeDataTable columns={TONED_COLUMNS} rows={LEASE_ROWS.slice(0, 2)} />);
    const rule = screen.getAllByTestId("row-rule")[0];
    expect(rule).toBeDefined();
    expect(style(rule as HTMLElement).right).toBe("0px");
    const cell = rule?.closest("[data-testid^='row-']:not([data-testid='row-rule'])");
    expect(cell).not.toBeNull();
    expect(style(cell as HTMLElement).backgroundColor).toBe("rgba(255, 255, 255, 1.00)");
  });

  test("the brand look keeps the separator short of the edge", () => {
    render(
      <NativeThemeProvider theme={BRAND_LOOK}>
        <NativeDataTable columns={TONED_COLUMNS} rows={LEASE_ROWS.slice(0, 2)} />
      </NativeThemeProvider>,
    );
    const rule = screen.queryAllByTestId("row-rule")[0];
    if (rule !== undefined) expect(style(rule).right).not.toBe("0px");
  });

  test("the brand look keeps the status tile", () => {
    render(
      <NativeThemeProvider theme={BRAND_LOOK}>
        <NativeDataTable columns={LEASE_COLUMNS} rows={LEASE_ROWS.slice(0, 1)} />
      </NativeThemeProvider>,
    );
    expect(screen.queryByTestId("row-status-dot")).toBeNull();
    expect(screen.getAllByTestId("row-tile")).toHaveLength(1);
  });

  test("a status badge is coloured text without a fill", () => {
    render(<NativeStatusBadge value="Laufend" tone="ok" testId="badge" />);
    expect(style(screen.getByTestId("badge")).backgroundColor).not.toMatch(/rgb\(/);
  });
});

describe("sign-in and lock page on the iPhone system look", () => {
  test("the branded sign-in has no card with a frame around its fields", () => {
    render(
      <SignInBrandProvider brand={<span>Wortmarke</span>}>
        <SignInPage serverUrl="http://localhost" onSignedIn={() => {}} />
      </SignInBrandProvider>,
    );
    const email = screen.getByTestId("login-email");
    expect(email.getAttribute("placeholder")).toBe("Email");
    for (let node: HTMLElement | null = email; node !== null; node = node.parentElement) {
      expect(style(node).borderTopWidth).not.toBe("1px");
    }
  });

  // A pending prompt shows the spinner in the button; a cancelled one leaves the label readable.
  const lockWith = (theme: typeof COLORS, answer: "pending" | "cancelled", brand?: ReactNode) =>
    render(
      <NativeThemeProvider theme={theme}>
        <AppLock
          biometrics={
            {
              isAvailable: async () => true,
              authenticate: () =>
                answer === "pending" ? new Promise(() => {}) : Promise.resolve("cancelled"),
            } as never
          }
          afterSeconds={60}
          lockedAtStart
          appName="Acme"
          {...(brand !== undefined && { brand })}
          onSignOut={() => {}}
          onUnavailable={() => {}}
        >
          <span>inhalt</span>
        </AppLock>
      </NativeThemeProvider>,
    );

  test("the lock page is the brand, one capsule to unlock with Face ID and a small way out, from the start", async () => {
    lockWith({ ...COLORS }, "pending", <span data-testid="lock-brand">Wortmarke</span>);
    expect(screen.getByTestId("lock-brand").textContent).toBe("Wortmarke");
    expect(style(screen.getByTestId("app-lock-unlock")).borderRadius).toBe("25px");
    expect(screen.getByTestId("app-lock-sign-out").textContent).toBe("Sign out");
    cleanup();
    lockWith({ ...COLORS }, "cancelled");
    await screen.findByTestId("app-lock-cancelled");
    expect(screen.getByTestId("app-lock-unlock").textContent).toBe("Unlock with Face ID");
  });

  test("without a brand the lock page names the app", () => {
    lockWith({ ...COLORS }, "pending");
    expect(screen.getByText("Acme").textContent).toBe("Acme");
  });

  test("the brand look and Android keep the card page: plain Unlock, no way out before a cancel", async () => {
    lockWith({ ...COLORS, brandLook: true }, "pending");
    expect(screen.queryByTestId("app-lock-sign-out")).toBeNull();
    cleanup();
    lockWith({ ...COLORS, brandLook: true }, "cancelled");
    await screen.findByTestId("app-lock-cancelled");
    expect(screen.getByTestId("app-lock-unlock").textContent).toBe("Unlock");
    cleanup();
    setPlatform("android");
    lockWith({ ...COLORS }, "pending");
    expect(screen.queryByTestId("app-lock-sign-out")).toBeNull();
  });
});

describe("the lock page's way out", () => {
  const cancelledLock = (theme: typeof COLORS) =>
    render(
      <NativeThemeProvider theme={theme}>
        <AppLock
          biometrics={{ isAvailable: async () => true, authenticate: async () => "cancelled" }}
          afterSeconds={60}
          lockedAtStart
          onSignOut={() => {}}
          onUnavailable={() => {}}
        >
          <span>inhalt</span>
        </AppLock>
      </NativeThemeProvider>,
    );

  test("is a quiet grey text on the system look and a primary link in the brand look", async () => {
    cancelledLock({ ...COLORS });
    const quiet = style(
      (await screen.findByTestId("app-lock-sign-out")).firstElementChild as HTMLElement,
    ).color;
    cleanup();
    cancelledLock({ ...COLORS, brandLook: true });
    const brand = style(
      (await screen.findByTestId("app-lock-sign-out")).firstElementChild as HTMLElement,
    ).color;
    expect(brand).not.toBe(quiet);
  });
});

describe("embedded rows", () => {
  const columns = [
    { field: "a", label: "Name", type: "text" },
    { field: "b", label: "Etikett", type: "text" },
  ] as never;
  test("the system look lists bare values, the brand look keeps the label", () => {
    const row = { a: "Anna", b: "Wert" };
    expect(rowSummary(columns, row, "EUR", "de", true).subtitle).toBe("Wert");
    expect(rowSummary(columns, row, "EUR", "de", false).subtitle).toBe("Etikett: Wert");
  });
});
