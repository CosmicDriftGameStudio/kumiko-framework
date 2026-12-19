import { afterEach, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import type { PlatformComponent } from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactElement, ReactNode } from "react";
import { ExtensionSectionFallbackContext } from "../../app/extension-sections.tsx";
import { OfflineLineContext, StaleNoticeContext } from "../../app/stale-notice-context.ts";
import { type DispatcherError, EMPTY_VALUE_PLACEHOLDER } from "../../headless/index.ts";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import { kumikoDefaultTranslations, PrimitivesProvider } from "../../index.ts";
import type { DataTableProps } from "../../primitives.tsx";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";
import type { NativeTheme } from "../palette.ts";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

mockSafeAreaContext({ top: 0, left: 0, right: 0, bottom: 0 });

await import("../test-setup/react-native-web-alias.ts");
const { Platform } = await import("react-native");
const { QueryErrorBanner } = await import("../../app/query-state-banners.tsx");
const { StaleNoticeProvider } = await import("../stale-notice-provider.tsx");
const { createNativePrimitives } = await import("../primitives.tsx");
const { NativeDataTable } = await import("../data-table.tsx");
const { DetailExtensionSection } = await import("../detail-extension-section.tsx");
const { WebOnlySection, GapCollectorProvider } = await import("../placeholders.tsx");
const { createGapCollector } = await import("../gaps.ts");
const { ScreenHeaderContext } = await import("../screen-header.ts");
const { ScreenTitleContext } = await import("../screen-title-context.ts");
const { InsetListContext } = await import("../detail-section-context.ts");
const { NativeThemeProvider } = await import("../theme.tsx");
const { COLORS } = await import("../palette.ts");
const { LEASE_COLUMNS, LEASE_ROWS } = await import("../test-setup/lease-fixture.ts");

afterEach(cleanup);

const originalOs = Platform.OS;
function setPlatform(os: "android" | "ios"): void {
  Object.defineProperty(Platform, "OS", { value: os, configurable: true });
}
beforeEach(() => setPlatform("ios"));
afterEach(() => setPlatform(originalOs as "android" | "ios"));

// The offline line shows only the clock on the day of the answer and the full date afterwards.
beforeEach(() => setSystemTime(new Date("2026-12-18T09:00:00Z")));
afterEach(() => setSystemTime());

const SYSTEM_LOOK = () => ({ ...COLORS });
const BRAND_LOOK = () => ({ ...COLORS, brandLook: true });

function inApp(theme: NativeTheme, children: ReactNode): ReactElement {
  return (
    <LocaleProvider
      resolver={createStaticLocaleResolver()}
      fallbackBundles={[kumikoDefaultTranslations]}
    >
      <NativeThemeProvider theme={theme}>
        <PrimitivesProvider value={createNativePrimitives()}>{children}</PrimitivesProvider>
      </NativeThemeProvider>
    </LocaleProvider>
  );
}

const NETWORK_ERROR: DispatcherError = {
  code: "network_error",
  httpStatus: 0,
  i18nKey: "dispatcher.errors.network",
  message: "offline",
};

const ANSWERED_AT_MS = Date.UTC(2026, 11, 18, 8, 12);

function offlineBanner(theme: NativeTheme): ReactElement {
  return inApp(
    theme,
    <StaleNoticeProvider>
      <QueryErrorBanner
        error={NETWORK_ERROR}
        translate={(key) => key}
        onRetry={() => {}}
        answeredAt={ANSWERED_AT_MS}
      />
    </StaleNoticeProvider>,
  );
}

describe("a list without network", () => {
  // The line names only the time on the same day, and the date from the next day on.
  beforeEach(() => {
    setSystemTime(ANSWERED_AT_MS + 60_000);
  });
  afterEach(() => {
    setSystemTime();
  });

  test("says it as a grey line under the large title, with no retry button, on the iPhone system look", () => {
    render(offlineBanner(SYSTEM_LOOK()));
    expect(screen.getByTestId("kumiko-screen-offline").textContent).toMatch(
      /No connection, as of \d{2}:\d{2}/,
    );
    expect(screen.queryByTestId("kumiko-screen-retry")).toBeNull();
  });

  test("keeps the banner with its retry button in the brand look and on Android", () => {
    render(offlineBanner(BRAND_LOOK()));
    expect(screen.getByTestId("kumiko-screen-retry").textContent).not.toBe("");
    cleanup();
    setPlatform("android");
    render(offlineBanner(SYSTEM_LOOK()));
    expect(screen.getByTestId("kumiko-screen-retry").textContent).not.toBe("");
  });

  test("without the provider's line a plain stale notice still shows the banner", () => {
    render(
      inApp(
        SYSTEM_LOOK(),
        <StaleNoticeContext value={() => ({ time: "08:12", day: undefined })}>
          <OfflineLineContext value={undefined}>
            <QueryErrorBanner
              error={NETWORK_ERROR}
              translate={(key) => key}
              onRetry={() => {}}
              answeredAt={1}
            />
          </OfflineLineContext>
        </StaleNoticeContext>,
      ),
    );
    expect(screen.getByTestId("kumiko-screen-retry").textContent).not.toBe("");
  });
});

function screenList(theme: NativeTheme, props: Partial<DataTableProps>, large: () => void) {
  return inApp(
    theme,
    <InsetListContext value>
      <ScreenTitleContext value="Menu label">
        <ScreenHeaderContext
          value={{ setSpec: () => {}, enableLargeTitle: large, setTitle: () => {} }}
        >
          <NativeDataTable
            columns={LEASE_COLUMNS}
            rows={LEASE_ROWS}
            testId="leases"
            toolbarTitle="screen.id.title"
            {...props}
          />
        </ScreenHeaderContext>
      </ScreenTitleContext>
    </InsetListContext>,
  );
}

describe("the large title of a list", () => {
  test("a list that is the screen body gets it on the system look even when its own title differs from the menu label", () => {
    let calls = 0;
    render(
      screenList(SYSTEM_LOOK(), { screenPadding: true }, () => {
        calls += 1;
      }),
    );
    expect(calls).toBeGreaterThan(0);
  });

  test("an embedded list, the brand look and Android leave the header alone", () => {
    let calls = 0;
    const large = () => {
      calls += 1;
    };
    render(screenList(SYSTEM_LOOK(), { screenPadding: false }, large));
    cleanup();
    render(screenList(BRAND_LOOK(), { screenPadding: true }, large));
    cleanup();
    setPlatform("android");
    render(screenList(SYSTEM_LOOK(), { screenPadding: true }, large));
    expect(calls).toBe(0);
  });
});

const emailSection: PlatformComponent = {
  react: { __component: "change-email" },
  native: { hint: "profile.email.nativeHint", valueField: "email" },
};
const passwordSection: PlatformComponent = {
  react: { __component: "change-password" },
  native: { hint: "profile.password.nativeHint", masked: true },
};

function profileSection(
  theme: NativeTheme,
  component: PlatformComponent,
  title: string,
  extra: Record<string, unknown> = {},
  record: Record<string, unknown> = { id: "u-1", email: "ada@example.test" },
) {
  return inApp(
    theme,
    <GapCollectorProvider collector={createGapCollector()}>
      <ExtensionSectionFallbackContext value={WebOnlySection}>
        <DetailExtensionSection
          section={{ kind: "extension", title, component, entityName: "user", ...extra } as never}
          model={{ entityName: "user", entityId: "u-1", reload: async () => {} } as never}
          record={record}
        />
      </ExtensionSectionFallbackContext>
    </GapCollectorProvider>,
  );
}

describe("the profile screen's web-only sections", () => {
  test("are value rows on the system look: title left, value right, the note as footnote", () => {
    render(profileSection(SYSTEM_LOOK(), emailSection, "E-Mail-Adresse"));
    const row = screen.getByTestId("projection-detail-extension-E-Mail-Adresse");
    expect(row.textContent).toContain("E-Mail-Adresse");
    expect(row.textContent).toContain("ada@example.test");
    screen.getByText("profile.email.nativeHint");
    cleanup();
    render(profileSection(SYSTEM_LOOK(), passwordSection, "Passwort"));
    expect(screen.getByTestId("projection-detail-extension-Passwort").textContent).toContain(
      "••••••••",
    );
  });

  test("an empty value shows the placeholder, not a blank row", () => {
    render(profileSection(SYSTEM_LOOK(), emailSection, "E-Mail-Adresse", {}, { id: "u-1" }));
    expect(screen.getByTestId("projection-detail-extension-E-Mail-Adresse").textContent).toContain(
      EMPTY_VALUE_PLACEHOLDER,
    );
  });

  test("a section with a description keeps its card and shows the description", () => {
    render(
      profileSection(SYSTEM_LOOK(), emailSection, "E-Mail-Adresse", {
        description: "Wohin wir schreiben",
      }),
    );
    screen.getByText("Wohin wir schreiben");
  });

  test("stay a titled card with the note in the brand look and on Android", () => {
    render(profileSection(BRAND_LOOK(), emailSection, "E-Mail-Adresse"));
    expect(screen.queryByText("ada@example.test")).toBeNull();
    screen.getByText("profile.email.nativeHint");
    cleanup();
    setPlatform("android");
    render(profileSection(SYSTEM_LOOK(), emailSection, "E-Mail-Adresse"));
    expect(screen.queryByText("ada@example.test")).toBeNull();
  });
});
