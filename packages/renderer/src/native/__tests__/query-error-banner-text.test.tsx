import { afterEach, describe, expect, test } from "bun:test";
import type { ReactElement } from "react";
import { QueryErrorBanner } from "../../app/query-state-banners.tsx";
import type { DispatcherError } from "../../headless/index.ts";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import { kumikoDefaultTranslations, PrimitivesProvider } from "../../index.ts";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

mockSafeAreaContext({ top: 0, left: 0, right: 0, bottom: 0 });

await import("../test-setup/react-native-web-alias.ts");
const { createNativePrimitives } = await import("../primitives.tsx");

afterEach(cleanup);

const SERVER_ERROR: DispatcherError = {
  code: "boom",
  httpStatus: 500,
  i18nKey: "errors.internal",
  message: "The server could not answer.",
  requestId: "7f9c2a1e-0000-4000-8000-123456789abc",
};

function banner(error: DispatcherError): ReactElement {
  return (
    <LocaleProvider
      resolver={createStaticLocaleResolver()}
      fallbackBundles={[kumikoDefaultTranslations]}
    >
      <PrimitivesProvider value={createNativePrimitives()}>
        <QueryErrorBanner error={error} translate={(key) => key} onRetry={() => undefined} />
      </PrimitivesProvider>
    </LocaleProvider>
  );
}

// react-native-web does not throw for a string in a View, so the structure is checked: React Native does.
function textsOutsideTextElements(root: HTMLElement): string[] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const bare: string[] = [];
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const content = node.textContent?.trim() ?? "";
    if (content === "") continue;
    const owner = node.parentElement;
    if (owner === null || owner.closest("[dir='auto']") === null) bare.push(content);
  }
  return bare;
}

describe("a failed first query on the native app", () => {
  test("puts the error sentence and the error id in text elements", () => {
    render(banner(SERVER_ERROR));
    const root = screen.getByTestId("kumiko-screen-error");
    expect(root.textContent).toContain(SERVER_ERROR.requestId as string);
    expect(textsOutsideTextElements(root)).toEqual([]);
  });

  test("puts the error sentence in a text element without an error id", () => {
    const { requestId: _omitted, ...withoutId } = SERVER_ERROR;
    render(banner(withoutId));
    const root = screen.getByTestId("kumiko-screen-error");
    expect(root.textContent).not.toContain("Error ID");
    expect(textsOutsideTextElements(root)).toEqual([]);
  });
});
