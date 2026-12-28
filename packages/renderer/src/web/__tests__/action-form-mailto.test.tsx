// An actionForm that fills its text from a query and sends through the mail program.
import { afterAll, afterEach, beforeAll, describe, expect, setSystemTime, test } from "bun:test";
import { act } from "@testing-library/react";
import type { ReactNode } from "react";
import { DraftStorageProvider } from "../../context/draft-storage-context.tsx";
import { requestLeave } from "../../leave-guard.ts";
import { LeaveGuardDialog } from "../../leave-guard-dialog.tsx";
import { clearMailtoDrafts, createBrowserDraftStorage } from "../app/draft-storage.ts";
import { type FormSpec, rejected, showForm } from "./_action-form-stage.tsx";
import {
  click,
  fireEvent,
  inputOf,
  restoreViewportWidthAfterEach,
  screen,
  setViewportWidth,
  typeInto,
  waitFor,
  within,
} from "./test-utils.tsx";

const text = { type: "text" } as const;
const invite: FormSpec = {
  fields: { template: text, to: text, subject: text, body: { type: "longText" } },
  fillOnChange: {
    query: "demo:query:template",
    params: { pick: ["template"] },
    fields: { subject: "subject", body: "body" },
  },
  mailto: { to: "to", subject: "subject", body: "body" },
  formLink: { prompt: "Have a list?", label: "Import it", screen: "import" },
  layout: { sections: [{ fields: ["template", "to", "subject", "body"] }] },
};
const answers = {
  "demo:query:template": (payload: Readonly<Record<string, unknown>>) => {
    const name = String(payload["template"]);
    return { subject: `Subject ${name}`, body: `Body ${name}` };
  },
};

// happy-dom would load the mailto address as a page and leave this document.
const keepPage = (event: Event) => {
  if (event.target instanceof Element && event.target.closest('a[href^="mailto:"]') !== null)
    event.preventDefault();
};
beforeAll(() => window.addEventListener("click", keepPage));
afterAll(() => window.removeEventListener("click", keepPage));

describe("actionForm mailto", () => {
  test("fills from the template, keeps typed text, saves only after the confirmation", async () => {
    const { sent } = showForm(invite, { answers });
    screen.getByText("The message is saved once you confirm that you sent it.");
    typeInto("to", "a@example.org");
    typeInto("template", "one");
    await waitFor(() => expect(inputOf("subject").value).toBe("Subject one"));

    typeInto("subject", "Mine");
    typeInto("template", "two");
    await screen.findByTestId("render-edit-fill-held");
    expect(inputOf("subject").value).toBe("Mine");

    await click(screen.getByTestId("render-edit-mailto-open"));
    expect(sent()).toEqual([]);
    await click(await screen.findByTestId("render-edit-mailto-confirm-confirm"));
    await waitFor(() => expect(sent()).toHaveLength(1));
  });

  test("a blocked open button says which field is missing or wrong", () => {
    showForm(invite, { answers });
    const form = () => document.body.textContent ?? "";
    expect(form()).toMatch(/to: Required\./i);
    typeInto("to", "not-an-address");
    expect(form()).toMatch(/to: Invalid value\./i);
    typeInto("to", "a@example.org");
    expect(form()).toMatch(/subject: Required\./i);
  });

  test("shows the line below the form that leads to another screen", () => {
    showForm(invite, { answers });
    expect(screen.getByTestId("action-form-link").textContent).toBe("Have a list?Import it");
  });
});

describe("actionForm mailto on a phone", () => {
  restoreViewportWidthAfterEach();

  test("both mail buttons stay in the pinned footer, not behind the menu", () => {
    setViewportWidth(390);
    showForm(invite, { answers });
    const bar = within(screen.getByTestId("render-edit-form-actions"));
    bar.getByTestId("render-edit-mailto-open");
    bar.getByTestId("render-edit-mailto-copy");
  });
});

describe("actionForm mailto draft", () => {
  afterEach(() => {
    sessionStorage.clear();
    setSystemTime();
  });
  const signedIn = (id: string) => ({
    user: { id, email: `${id}@example.org`, displayName: id },
    frame: (view: ReactNode) => (
      <DraftStorageProvider value={createBrowserDraftStorage()}>{view}</DraftStorageProvider>
    ),
  });
  const writeAndOpen = async () => {
    typeInto("to", "a@example.org");
    typeInto("subject", "Hello");
    const body = screen.getByTestId("field-body").querySelector("textarea");
    if (body === null) throw new Error("expected a <textarea> inside field-body");
    fireEvent.change(body, { target: { value: "x".repeat(2500) } });
    await click(screen.getByTestId("render-edit-mailto-open"));
  };

  test("a reload brings the text and the open question back, only to the same person", async () => {
    const first = showForm(invite, { answers, ...signedIn("u1") });
    await writeAndOpen();
    await screen.findByTestId("render-edit-mailto-long");
    first.unmount();

    const other = showForm(invite, { answers, ...signedIn("u2") });
    expect(inputOf("subject").value).toBe("");
    other.unmount();

    showForm(invite, { answers, ...signedIn("u1") });
    await waitFor(() => expect(inputOf("subject").value).toBe("Hello"));
    await screen.findByTestId("render-edit-mailto-confirm-confirm");
  });

  test("discarding in the leave dialog drops it", async () => {
    const view = showForm(invite, {
      answers,
      ...signedIn("u1"),
      frame: (form: ReactNode) => (
        <DraftStorageProvider value={createBrowserDraftStorage()}>
          {form}
          <LeaveGuardDialog />
        </DraftStorageProvider>
      ),
    });
    await writeAndOpen();
    act(() => requestLeave(() => view.unmount()));
    await click(await screen.findByTestId("leave-guard-dialog-confirm"));
    await waitFor(() => expect(sessionStorage.length).toBe(0));
  });

  test("Cancel keeps the text when the user stays and drops it on discard", async () => {
    const withLeaveDialog = (form: ReactNode) => (
      <DraftStorageProvider value={createBrowserDraftStorage()}>
        {form}
        <LeaveGuardDialog />
      </DraftStorageProvider>
    );
    const cancellable = { ...invite, cancelTarget: "import" };
    showForm(cancellable, { answers, ...signedIn("u1"), frame: withLeaveDialog });
    await writeAndOpen();
    await click(screen.getByTestId("render-edit-mailto-confirm-cancel"));
    await click(screen.getByTestId("render-edit-cancel"));
    await click(await screen.findByTestId("leave-guard-dialog-cancel"));
    expect(JSON.stringify({ ...sessionStorage })).toContain("Hello");

    await click(screen.getByTestId("render-edit-cancel"));
    await click(await screen.findByTestId("leave-guard-dialog-confirm"));
    await waitFor(() => expect(sessionStorage.length).toBe(0));
  });

  test("a date prefilled with today does not cost the draft after midnight", async () => {
    const dated: FormSpec = {
      ...invite,
      fillOnChange: undefined,
      fields: { ...invite.fields, due: { type: "date" } },
      layout: {
        sections: [
          { fields: ["to", "subject", "body", { field: "due", prefill: { kind: "today" } }] },
        ],
      },
    };
    setSystemTime(new Date("2026-03-01T12:00:00Z"));
    const before = showForm(dated, signedIn("u1"));
    await writeAndOpen();
    before.unmount();

    setSystemTime(new Date("2026-03-02T12:00:00Z"));
    showForm(dated, signedIn("u1"));
    await waitFor(() => expect(inputOf("subject").value).toBe("Hello"));
  });

  test("a draft about one record from the URL does not show up on another one", async () => {
    const perCompany: FormSpec = {
      ...invite,
      fields: { ...invite.fields, company: text },
      urlPrefillFields: ["company"],
    };
    const open = (company: string) =>
      showForm(perCompany, { answers, params: { company }, ...signedIn("u1") });
    const onA = open("a");
    await writeAndOpen();
    onA.unmount();

    const onB = open("b");
    expect(inputOf("subject").value).toBe("");
    onB.unmount();

    open("a");
    await waitFor(() => expect(inputOf("subject").value).toBe("Hello"));
  });

  test("a password never reaches the session storage", async () => {
    const withCode: FormSpec = {
      ...invite,
      fields: { ...invite.fields, code: { type: "text", format: "password" } },
      layout: { sections: [{ fields: ["template", "to", "subject", "body", "code"] }] },
    };
    showForm(withCode, { answers, ...signedIn("u1") });
    typeInto("code", "s3cret-code");
    await writeAndOpen();
    expect(JSON.stringify({ ...sessionStorage })).toContain("Hello");
    expect(JSON.stringify({ ...sessionStorage })).not.toContain("s3cret-code");
  });

  test("signing out drops it", async () => {
    const first = showForm(invite, { answers, ...signedIn("u1") });
    await writeAndOpen();
    first.unmount();
    clearMailtoDrafts();
    expect(sessionStorage.length).toBe(0);
  });

  test("a confirmed message leaves nothing in the browser", async () => {
    const { sent } = showForm(invite, { answers, ...signedIn("u1") });
    await writeAndOpen();
    await click(await screen.findByTestId("render-edit-mailto-confirm-confirm"));
    await waitFor(() => expect(sent()).toHaveLength(1));
    await waitFor(() => expect(sessionStorage.length).toBe(0));
  });

  test("a required field the dialog does not show closes it, so its error is visible", async () => {
    const withReason: FormSpec = {
      ...invite,
      fields: { ...invite.fields, reason: { type: "text", required: true } },
      layout: { sections: [{ fields: ["template", "to", "subject", "body", "reason"] }] },
    };
    const { sent } = showForm(withReason, { answers, ...signedIn("u1") });
    await writeAndOpen();
    await click(await screen.findByTestId("render-edit-mailto-confirm-confirm"));
    await waitFor(() => expect(screen.queryByTestId("render-edit-mailto-confirm")).toBeNull());
    expect(sent()).toEqual([]);
    expect(inputOf("reason").getAttribute("aria-invalid")).toBe("true");
  });

  test("a refused save stays in the dialog with its error", async () => {
    showForm(invite, { answers, result: rejected, ...signedIn("u1") });
    await writeAndOpen();
    await click(await screen.findByTestId("render-edit-mailto-confirm-confirm"));
    const dialog = await screen.findByTestId("render-edit-mailto-confirm");
    await waitFor(() => expect(dialog.textContent).toContain("Something went wrong"));
  });
});
