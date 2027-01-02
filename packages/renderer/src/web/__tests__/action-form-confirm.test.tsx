// An actionForm without any input is asked in a dialog; with inputs it stays a page.

import { describe, expect, test } from "bun:test";
import { rejected, showForm } from "./_action-form-stage.tsx";
import { act, click, fireEvent, screen, waitFor } from "./test-utils.tsx";

const summary = { title: "demo.consequence" };
const texts = { "demo.consequence": "The record is removed." };

describe("actionForm confirm dialog", () => {
  test("without inputs it opens a dialog that says what happens, and submits once", async () => {
    const view = showForm(
      {
        fields: { id: { type: "text" } },
        layout: { sections: [{ fields: [{ field: "id", visible: false }] }] },
        summary,
        redirect: "customer-list",
      },
      { texts },
    );
    screen.getByText("The record is removed.");
    expect(screen.queryByTestId("render-edit-submit")).toBeNull();
    const confirm = screen.getByTestId("render-edit-confirm-confirm");
    await click(confirm);
    await click(confirm);
    await waitFor(() => expect(view.dispatcher.sent).toHaveLength(1));
    // Only the redirect: a second close must not also count as Cancel.
    expect(view.opened).toHaveLength(1);
  });

  test("a refused submit keeps the dialog, which sends again on the next confirm", async () => {
    const view = showForm(
      {
        fields: { id: { type: "text" } },
        layout: { sections: [{ fields: [{ field: "id", visible: false }] }] },
        summary,
        redirect: "customer-list",
      },
      { texts, result: rejected },
    );
    const confirm = () => screen.getByTestId("render-edit-confirm-confirm");
    await click(confirm());
    await click(confirm());
    await waitFor(() => expect(view.dispatcher.sent).toHaveLength(2));
    expect(view.opened).toHaveLength(0);
  });

  test("after a refused submit the first Cancel leaves, also if a close was asked for meanwhile", async () => {
    const answer = Promise.withResolvers<unknown>();
    const view = showForm(
      {
        fields: { id: { type: "text" } },
        layout: { sections: [{ fields: [{ field: "id", visible: false }] }] },
        summary,
        redirect: "customer-list",
      },
      { texts, result: answer.promise },
    );
    await click(screen.getByTestId("render-edit-confirm-confirm"));
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await act(async () => answer.resolve(rejected));
    expect(view.opened).toHaveLength(0);
    await click(screen.getByTestId("render-edit-confirm-cancel"));
    expect(view.opened).toHaveLength(1);
  });

  test("with a sidebar it stays a page, so the preview beside the button is not lost", () => {
    showForm(
      {
        fields: { id: { type: "text" } },
        layout: { sections: [{ fields: [{ field: "id", visible: false }] }] },
        summary,
        redirect: "customer-list",
        slots: { sidebar: { react: { __component: "LetterPreview" } } },
        submitPrefilled: true,
      },
      { texts },
    );
    screen.getByTestId("render-edit-submit");
    expect(screen.queryByTestId("render-edit-confirm-confirm")).toBeNull();
  });

  test("with an input it stays a page", () => {
    showForm({ fields: { name: { type: "text" } }, summary, redirect: "customer-list" }, { texts });
    screen.getByTestId("render-edit-submit");
    expect(screen.queryByTestId("render-edit-confirm-confirm")).toBeNull();
  });
});
