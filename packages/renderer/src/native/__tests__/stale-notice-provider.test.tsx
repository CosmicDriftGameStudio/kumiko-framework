import { afterEach, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import type { DispatcherError } from "../../headless/index.ts";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import { kumikoDefaultTranslations, PrimitivesProvider } from "../../index.ts";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

mockSafeAreaContext({ top: 0, left: 0, right: 0, bottom: 0 });

await import("../test-setup/react-native-web-alias.ts");
const { createNativePrimitives } = await import("../primitives.tsx");
const { StaleNoticeProvider } = await import("../stale-notice-provider.tsx");
const { QueryErrorBanner } = await import("../../app/query-state-banners.tsx");

beforeEach(() => setSystemTime(new Date("2026-12-18T09:00:00Z")));
afterEach(() => {
  setSystemTime();
  cleanup();
});

const NETWORK_ERROR: DispatcherError = {
  code: "network_error",
  httpStatus: 0,
  i18nKey: "dispatcher.errors.network",
  message: "offline",
};

function offlineLine(answeredAt: string): string {
  render(
    <LocaleProvider
      resolver={createStaticLocaleResolver()}
      fallbackBundles={[kumikoDefaultTranslations]}
    >
      <StaleNoticeProvider>
        <PrimitivesProvider value={createNativePrimitives()}>
          <QueryErrorBanner
            error={NETWORK_ERROR}
            translate={(key) => key}
            onRetry={() => {}}
            answeredAt={Date.parse(answeredAt)}
          />
        </PrimitivesProvider>
      </StaleNoticeProvider>
    </LocaleProvider>,
  );
  return screen.getByTestId("kumiko-screen-offline").textContent ?? "";
}

describe("the offline line of a kept answer", () => {
  test("an answer from today shows only the clock time", () => {
    expect(offlineLine("2026-12-18T08:12:00Z")).toStartWith("No connection, as of 08:12");
  });

  test("an answer from an earlier day shows that day too", () => {
    expect(offlineLine("2026-12-17T08:12:00Z")).toStartWith(
      "No connection, as of Dec 17, 2026, 08:12",
    );
  });
});
