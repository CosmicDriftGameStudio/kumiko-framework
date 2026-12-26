import { expect, test } from "bun:test";
import { createMockDispatcher, createStubNav } from "@cosmicdrift/kumiko-renderer/testing";
import { fireEvent, waitFor } from "@testing-library/react";
import { HelpdeskHandlers, HelpdeskQueries } from "../constants.ts";
import { renderReportPage } from "./_render-report-page.tsx";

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
  const view = renderReportPage(dispatcher, nav);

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
