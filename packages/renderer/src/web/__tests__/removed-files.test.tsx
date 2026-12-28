// The list of removed files under a file field: what it offers per right, and that a refused
// purge keeps the dialog and the typed reason.

import { describe, expect, test } from "bun:test";
import { fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RemovedFiles } from "../../components/removed-files.tsx";
import { DispatcherProvider } from "../../index.ts";
import { createMockDispatcher, type MockDispatcherOptions } from "../../testing.ts";
import { render, screen, waitFor } from "./test-utils.tsx";

const removed = {
  id: "0b7c1b9e-6f0e-4a57-9f55-2d9f5a3b1c11",
  fieldName: "attachment",
  fileName: "offer.pdf",
  mimeType: "application/pdf",
  size: 2048,
  insertedAt: "2026-12-20T10:00:00Z",
  insertedByName: "Anna Muster",
  deletedAt: "2026-12-23T10:00:00Z",
  deletedByName: null,
  purgeAt: "2027-01-22T10:00:00Z",
  canRestore: true,
  restoreBlockedBy: null,
  canPurge: false,
};

function show(
  rows: readonly object[],
  options: MockDispatcherOptions = {},
  recordTitle: string | null = null,
  type = "file",
) {
  const dispatcher = createMockDispatcher({
    query: async () => ({ isSuccess: true, data: { rows, recordTitle, restoreDays: 30 } }),
    ...options,
  });
  render(
    <DispatcherProvider dispatcher={dispatcher}>
      <RemovedFiles
        field={{
          field: "attachment",
          label: "Attachment",
          type,
          value: null,
          visible: true,
          readOnly: false,
          required: false,
          entityType: "order",
          entityId: "o1",
          fieldName: "attachment",
        }}
      />
    </DispatcherProvider>,
  );
  return dispatcher;
}

const toggle = () => screen.findByRole("button", { name: /1 removed file/ });

describe("RemovedFiles", () => {
  test("shows nothing without a removed file of this field", async () => {
    const dispatcher = show([{ ...removed, fieldName: "cover" }]);
    await waitFor(() => expect(dispatcher.sent).toEqual([]));
    expect(screen.queryByTestId("removed-files")).toBeNull();
  });

  test("opens to who and when, and restores with one click", async () => {
    const user = userEvent.setup();
    const dispatcher = show([removed]);
    const button = await toggle();
    expect(button.getAttribute("aria-expanded")).toBe("false");
    await user.click(button);

    screen.getByText(/by Anna Muster/);
    screen.getByText(/^Removed on [^b]+$/);
    expect(screen.getByRole("link", { name: "View" }).getAttribute("href")).toBe(
      `/api/files/${removed.id}/deleted`,
    );
    screen.getByText("Only administrators can delete a file for good.");
    expect(button.textContent).toBe("Hide removed files");
    await user.click(screen.getByRole("button", { name: "Restore" }));

    expect(dispatcher.sent).toEqual([
      { type: "files:write:restore-file", payload: { fileRefId: removed.id } },
    ]);
  });

  test.each([
    [removed.purgeAt, /you can bring it back here for 30 days afterwards\./],
    [null, /it can be restored here afterwards\./],
  ])("says why a file cannot be restored: %p", async (purgeAt, text) => {
    const user = userEvent.setup();
    show([{ ...removed, purgeAt, canRestore: false, restoreBlockedBy: "field_full" }]);
    await user.click(await toggle());

    expect(screen.getByRole("button", { name: "Restore" }).hasAttribute("disabled")).toBe(true);
    screen.getByText(text);
  });

  test("a file of a table row can be deleted for good but not restored", async () => {
    const user = userEvent.setup();
    show(
      [{ ...removed, canRestore: false, restoreBlockedBy: "not_in_a_plain_field", canPurge: true }],
      {},
      null,
      "embedded",
    );
    await user.click(await toggle());

    expect(screen.getByRole("button", { name: "Restore" }).hasAttribute("disabled")).toBe(true);
    screen.getByText(/belonged to a table row/);
    screen.getByRole("button", { name: "Delete for good" });
  });

  test("a reason outside the allowed length says why deleting is blocked", async () => {
    const user = userEvent.setup();
    show([{ ...removed, canPurge: true }]);
    await user.click(await toggle());
    await user.click(screen.getByRole("button", { name: "Delete for good" }));
    const confirm = screen.getByTestId("purge-file-dialog-confirm");

    await user.type(screen.getByRole("textbox"), "typo");
    screen.getByText("Too short (at least 10 characters).");

    fireEvent.change(screen.getByRole("textbox"), { target: { value: "x".repeat(501) } });
    screen.getByText("Too long (at most 500 characters).");
    expect(confirm.hasAttribute("disabled")).toBe(true);
  });

  test("a refused purge keeps the dialog and the reason", async () => {
    const user = userEvent.setup();
    const dispatcher = show([{ ...removed, canPurge: true }], {
      write: async () => ({
        isSuccess: false,
        error: {
          code: "unprocessable",
          httpStatus: 422,
          i18nKey: "errors.file.notPurged",
          message: "not purged",
        },
      }),
    });
    await user.click(await toggle());
    await user.click(screen.getByRole("button", { name: "Delete for good" }));
    const confirm = screen.getByTestId("purge-file-dialog-confirm");
    expect(confirm.hasAttribute("disabled")).toBe(true);

    await user.type(screen.getByRole("textbox"), "uploaded to the wrong record");
    await user.click(confirm);

    await screen.findByText(/Not deleted yet\./);
    expect(screen.getByRole("textbox").textContent).toBe("uploaded to the wrong record");
    expect(dispatcher.sent).toHaveLength(1);
  });

  test.each([
    [null, 1],
    [removed.purgeAt, 0],
  ])("a kept file shows no purge date and the dialog warns: %p", async (purgeAt, kept) => {
    const user = userEvent.setup();
    show([{ ...removed, purgeAt, canPurge: true }]);
    await user.click(await toggle());

    expect(screen.queryAllByText(/^Is not deleted automatically/)).toHaveLength(kept);
    expect(screen.queryAllByText(/^Will be deleted for good on/)).toHaveLength(1 - kept);
    await user.click(screen.getByRole("button", { name: "Delete for good" }));
    expect(screen.queryAllByText(/This entry has to be kept/)).toHaveLength(kept);
  });

  test.each([
    ["Lease Lindenstraße", /Only this file at the entry “Lease Lindenstraße” is deleted\./],
    [null, /Only this file at this entry is deleted\./],
  ])("names the record in the dialog when it has a title: %p", async (title, text) => {
    const user = userEvent.setup();
    show([{ ...removed, canPurge: true }], {}, title);
    await user.click(await toggle());
    await user.click(screen.getByRole("button", { name: "Delete for good" }));

    expect(screen.getByRole("dialog").textContent).toMatch(text);
  });
});
