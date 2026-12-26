import { expect, test } from "bun:test";
import {
  createStaticLocaleResolver,
  DispatcherProvider,
  kumikoDefaultTranslations,
  LiveEventsProvider,
  LocaleProvider,
  NavProvider,
  PrimitivesProvider,
  TokensProvider,
} from "@cosmicdrift/kumiko-renderer";
import { createMockDispatcher, createStubNav } from "@cosmicdrift/kumiko-renderer/testing";
import { defaultPrimitives, defaultTokens } from "@cosmicdrift/kumiko-renderer/web";
import { fireEvent, render, waitFor } from "@testing-library/react";
import { helpdeskClient } from "../client-plugin.ts";
import { HelpdeskHandlers, HelpdeskQueries } from "../constants.ts";
import { ReportPageScreen } from "../report-page-screen.tsx";

const resolver = createStaticLocaleResolver();
const tokens = {
  tokens: defaultTokens,
  mode: "light" as const,
  setMode: () => {},
  toggleMode: () => {},
};
const translations = helpdeskClient().translations ?? {};

test("sends kind and message, then opens the new report", async () => {
  const writes: unknown[] = [];
  const opened: unknown[] = [];
  const nav = createStubNav({
    navigate: (target) => {
      opened.push(target);
    },
  });
  const dispatcher = createMockDispatcher({
    write: async (type: string, payload: unknown) => {
      writes.push({ type, payload });
      return { isSuccess: true, data: { id: "request-1" } };
    },
    query: async (type: string) => ({
      isSuccess: true,
      data: type === HelpdeskQueries.myRequests ? { rows: [], nextCursor: null } : null,
    }),
    batch: async () => ({ isSuccess: true, results: [] }),
  });
  const view = render(
    <TokensProvider value={tokens}>
      <LocaleProvider
        resolver={resolver}
        fallbackBundles={[translations, kumikoDefaultTranslations]}
      >
        <PrimitivesProvider value={defaultPrimitives}>
          <LiveEventsProvider value={() => () => {}}>
            <DispatcherProvider dispatcher={dispatcher}>
              <NavProvider value={nav}>
                <ReportPageScreen />
              </NavProvider>
            </DispatcherProvider>
          </LiveEventsProvider>
        </PrimitivesProvider>
      </LocaleProvider>
    </TokensProvider>,
  );

  const send = view.getByTestId("report-submit");
  expect(send.hasAttribute("disabled")).toBe(true);
  fireEvent.click(view.getByRole("radio", { name: "Question" }));
  const message = view.container.querySelector("textarea");
  if (message === null) throw new Error("message field not found");
  fireEvent.change(message, { target: { value: "How do I add a colleague?" } });
  expect(send.hasAttribute("disabled")).toBe(false);
  expect(view.container.textContent).not.toContain("helpdesk:");
  fireEvent.click(send);

  await waitFor(() => {
    expect(opened).toEqual([{ screenId: "my-request", entityId: "request-1" }]);
  });
  expect(writes).toEqual([
    {
      type: HelpdeskHandlers.report,
      payload: { kind: "question", message: "How do I add a colleague?" },
    },
  ]);
});
