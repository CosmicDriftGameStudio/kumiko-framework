import { afterEach, beforeEach, describe, expect, mock, setSystemTime, test } from "bun:test";
import type { ComponentProps, ReactNode } from "react";
import { ExtensionSectionFallbackContext } from "../../app/extension-sections.tsx";
import { OfflineLineContext, StaleNoticeContext } from "../../app/stale-notice-context.ts";
import { EMPTY_VALUE_PLACEHOLDER } from "../../headless/index.ts";
import { screen } from "../../web/__tests__/test-utils.tsx";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";
import { NETWORK_ERROR, onPlatform, renderNative, setPlatform } from "./native-test-utils.tsx";

mockSafeAreaContext({ top: 0, left: 0, right: 0, bottom: 0 });

const { QueryErrorBanner } = await import("../../app/query-state-banners.tsx");
const { StaleNoticeProvider } = await import("../stale-notice-provider.tsx");
const { NativeDataTable } = await import("../data-table.tsx");
const { DetailExtensionSection } = await import("../detail-extension-section.tsx");
const { WebOnlySection, GapCollectorProvider } = await import("../placeholders.tsx");
const { createGapCollector } = await import("../gaps.ts");
const { ScreenTitleContext } = await import("../screen-title-context.ts");
const { InsetListContext } = await import("../detail-section-context.ts");
const { COLORS } = await import("../palette.ts");
const { LEASE_COLUMNS, LEASE_ROWS } = await import("../test-setup/lease-fixture.ts");

onPlatform("ios");

/** iOS follows the system; an app with its own look and Android do not. */
type Look = "ios" | "own look" | "android";
const OTHER_LOOKS = [["own look"], ["android"]] as const;

function renderLook(look: Look, ui: ReactNode, enableLargeTitle = () => {}) {
  if (look === "android") setPlatform("android");
  return renderNative(ui, {
    theme: { ...COLORS, brandLook: look === "own look" },
    header: { setSpec: () => {}, setTitle: () => {}, enableLargeTitle },
    translations: {},
    nativePrimitives: true,
  });
}

describe("a list without network", () => {
  const ANSWERED_AT_MS = Date.UTC(2026, 11, 18, 8, 12);
  // The line names only the time on the same day, and the date from the next day on.
  beforeEach(() => void setSystemTime(ANSWERED_AT_MS + 60_000));
  afterEach(() => void setSystemTime());

  const banner = (
    <QueryErrorBanner
      error={NETWORK_ERROR}
      translate={(key) => key}
      onRetry={() => {}}
      answeredAt={ANSWERED_AT_MS}
    />
  );
  const bannerAsksToRetry = () =>
    expect(screen.getByTestId("kumiko-screen-retry").textContent).not.toBe("");

  test("says it as a grey line without a retry button in the iPhone system look", () => {
    renderLook("ios", <StaleNoticeProvider>{banner}</StaleNoticeProvider>);
    const line = screen.getByTestId("kumiko-screen-offline");
    expect(line.textContent).toMatch(/No connection, as of \d{2}:\d{2}/);
    expect(screen.queryByTestId("kumiko-screen-retry")).toBeNull();
  });

  test.each(OTHER_LOOKS)("keeps the banner with its retry button: %s", (look) => {
    renderLook(look, <StaleNoticeProvider>{banner}</StaleNoticeProvider>);
    bannerAsksToRetry();
  });

  test("without the provider's line a plain stale notice still shows the banner", () => {
    renderLook(
      "ios",
      <StaleNoticeContext value={() => ({ time: "08:12", day: undefined })}>
        <OfflineLineContext value={undefined}>{banner}</OfflineLineContext>
      </StaleNoticeContext>,
    );
    bannerAsksToRetry();
  });
});

describe("the large title of a list", () => {
  test.each<[string, Look, boolean, boolean]>([
    // Its own title differs from the menu label and it still gets the large title.
    ["the list that is the screen body asks for it", "ios", true, true],
    ["an embedded list leaves the header alone", "ios", false, false],
    ["the app's own look leaves the header alone", "own look", true, false],
    ["Android leaves the header alone", "android", true, false],
  ])("%s", (_name, look, screenPadding, asked) => {
    const enableLargeTitle = mock(() => {});
    const list = (
      <InsetListContext value>
        <ScreenTitleContext value="Menu label">
          <NativeDataTable
            columns={LEASE_COLUMNS}
            rows={LEASE_ROWS}
            testId="leases"
            toolbarTitle="screen.id.title"
            screenPadding={screenPadding}
          />
        </ScreenTitleContext>
      </InsetListContext>
    );
    renderLook(look, list, enableLargeTitle);
    expect(enableLargeTitle.mock.calls.length > 0).toBe(asked);
  });
});

describe("the profile screen's web-only sections", () => {
  type Section = ComponentProps<typeof DetailExtensionSection>["section"];
  const email: Section = {
    kind: "extension",
    title: "E-Mail-Adresse",
    entityName: "user",
    contributesToFormSubmit: false,
    component: {
      react: { __component: "change-email" },
      native: { hint: "profile.email.nativeHint", valueField: "email" },
    },
  };
  const password: Section = {
    ...email,
    title: "Passwort",
    component: {
      react: { __component: "change-password" },
      native: { hint: "profile.password.nativeHint", masked: true },
    },
  };
  const ada = { id: "u-1", email: "ada@example.test" };

  function openSection(look: Look, section: Section, record: Record<string, unknown> = ada) {
    renderLook(
      look,
      <GapCollectorProvider collector={createGapCollector()}>
        <ExtensionSectionFallbackContext value={WebOnlySection}>
          <DetailExtensionSection
            section={section}
            model={{ entityName: "user", entityId: "u-1", reload: async () => {} } as never}
            record={record}
          />
        </ExtensionSectionFallbackContext>
      </GapCollectorProvider>,
    );
    return () => screen.getByTestId(`projection-detail-extension-${section.title}`).textContent;
  }

  test("are value rows in the system look, with the note as footnote", () => {
    const row = openSection("ios", email);
    expect(row()).toContain("E-Mail-Adresse");
    expect(row()).toContain("ada@example.test");
    screen.getByText("profile.email.nativeHint");
  });

  test("a masked value shows only dots", () => {
    expect(openSection("ios", password)()).toContain("••••••••");
  });

  test("an empty value shows the placeholder, not a blank row", () => {
    expect(openSection("ios", email, { id: "u-1" })()).toContain(EMPTY_VALUE_PLACEHOLDER);
  });

  test("a section with a description keeps its card and shows the description", () => {
    openSection("ios", { ...email, description: "Wohin wir schreiben" });
    screen.getByText("Wohin wir schreiben");
  });

  test.each(OTHER_LOOKS)("stay a titled card with the note: %s", (look) => {
    openSection(look, email);
    expect(screen.queryByText("ada@example.test")).toBeNull();
    screen.getByText("profile.email.nativeHint");
  });
});
