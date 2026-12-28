// What an actionForm shows after a submit: message, facts, items, links, downloads or a redirect.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { ScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactNode } from "react";
import { DispatcherProvider, TextFileSaverProvider, useDispatcher } from "../../index.ts";
import { ToastActionNotifier } from "../app/toast-action-notifier.tsx";
import { saveCsvTextAsFile, saveTextAsFile } from "../lib/save-text-file.ts";
import { ToastProvider } from "../primitives/toast.tsx";
import {
  type FormSetup,
  type FormSpec,
  failure,
  load,
  rejected,
  showForm,
  submitWith,
} from "./_action-form-stage.tsx";
import { act, click, inputOf, screen, typeInto, waitFor } from "./test-utils.tsx";

const part = (name: string) => screen.queryByTestId(`action-form-success${name}`);
const findPart = (name: string) => screen.findByTestId(`action-form-success${name}`);
const customer: ScreenDefinition = {
  id: "customer-edit",
  type: "entityEdit",
  entity: "customer",
  layout: { sections: [] },
};
const screens: ScreenDefinition[] = [
  customer,
  { ...customer, id: "order-edit", entity: "order" },
  { id: "pair-list", type: "entityList", entity: "customer", columns: [] },
  { id: "cockpit", type: "custom", renderer: { react: "Cockpit" } },
];
const texts = {
  "demo.saved": "Pair created",
  "demo.customer": "Open customer",
  "demo.order": "Open order",
  "demo.list": "Back to list",
  "demo.open": "Open",
};
const name = { type: "text", required: true } as const;

/** Types a name, submits and lets the handler answer with `result`. */
async function submitted(form: Partial<FormSpec>, result: unknown = {}, setup?: FormSetup) {
  const view = showForm({ fields: { name }, ...form }, { result, screens, texts, ...setup });
  await submitWith("name", "Ada");
  await waitFor(() => expect(view.dispatcher.sent).toHaveLength(1));
  return view;
}

function KeepingAnswers({ children }: { readonly children: ReactNode }): ReactNode {
  return (
    <DispatcherProvider dispatcher={useDispatcher()} retainedAnswers={5}>
      {children}
    </DispatcherProvider>
  );
}

describe("message box", () => {
  test("goes away with the next edit", async () => {
    await submitted({ successMessage: "demo.saved" });
    expect((await findPart("")).textContent).toContain("Pair created");
    typeInto("name", "Adax");
    await waitFor(() => expect(part("")).toBeNull());
  });

  test("a refused submit shows the handler error, keeps the values and no box", async () => {
    await submitted({ successMessage: "demo.saved", resetOnSuccess: true }, rejected);
    await screen.findByTestId("render-edit-form-error");
    expect(inputOf("name").value).toBe("Ada");
    expect(part("")).toBeNull();
  });

  test("a form that declares nothing for its success shows no box", async () => {
    await submitted({});
    await screen.findByTestId("render-edit-form");
    expect(part("")).toBeNull();
  });

  const tenants = Array.from({ length: 300 }, (_, i) => ({ id: `t-${i}`, label: `Tenant ${i}` }));
  test.each([
    ["from the lookup", "t-2", "Tenant 2"],
    ["beyond the lookup cap, asked by its id", "t-250", "Tenant 250"],
  ])("names the chosen record's label, not its id: %s", async (_name, tenantId, label) => {
    const directory = ({ ids }: Readonly<Record<string, unknown>>) =>
      Array.isArray(ids) ? tenants.filter(({ id }) => ids.includes(id)) : tenants.slice(0, 200);
    const reference = { type: "reference", entity: "tenant:tenant", labelField: "name" } as const;
    const assign: Partial<FormSpec> = {
      fields: { tenantId: { ...reference, required: true }, name },
      urlPrefillFields: ["tenantId"],
      successMessage: "demo.assigned",
    };
    await submitted(
      assign,
      {},
      {
        params: { tenantId },
        answers: { "tenant:query:tenant-directory": directory },
        translate: (key, params) =>
          key === "demo.assigned" ? `Assigned: ${params?.["tenantId"]} / ${params?.["name"]}` : key,
      },
    );
    await waitFor(() => expect(part("")?.textContent).toBe(`Assigned: ${label} / Ada`));
  });
});

describe("undo on a form that stays", () => {
  const undoable: Partial<FormSpec> = {
    successMessage: "demo.saved",
    undo: { handler: "demo:write:undo", payloadField: "token" },
  };

  const refused = {
    isSuccess: false,
    error: {
      code: "unauthenticated",
      httpStatus: 401,
      i18nKey: "errors.unauthenticated",
      message: "",
    },
  } as const;

  const toasts: FormSetup = {
    frame: (view) => (
      <ToastProvider>
        <ToastActionNotifier>{view}</ToastActionNotifier>
      </ToastProvider>
    ),
  };

  test("the message is a toast with undo, not a box", async () => {
    const { dispatcher } = await submitted(undoable, { token: { id: "p1" } }, toasts);
    await click(await screen.findByRole("button", { name: /undo/i }));
    await waitFor(() =>
      expect(dispatcher.sent.at(-1)).toEqual({ type: "demo:write:undo", payload: { id: "p1" } }),
    );
    expect(part("")).toBeNull();
  });

  async function submittedOverRecord(setup: FormSetup = toasts) {
    const record: { name: string; held?: Promise<void>; isOffline?: boolean; isRefused?: boolean } =
      { name: "old" };
    showForm(
      {
        ...undoable,
        fields: { name },
        load: { ...load, singleton: true },
        successLinks: [{ screen: "pair-list", label: "demo.list" }],
      },
      {
        ...setup,
        screens,
        texts,
        result: { token: { id: "p1" } },
        record: async () => {
          await record.held;
          if (record.isRefused) return refused;
          return record.isOffline ? failure("offline") : { name: record.name };
        },
      },
    );
    await waitFor(() => expect(inputOf("name").value).toBe("old"));
    await submitWith("name", "oldx");
    await findPart("");
    record.name = "restored";
    return record;
  }

  test("undo drops the box and shows the record as stored again", async () => {
    await submittedOverRecord();
    await click(await screen.findByRole("button", { name: /undo/i }));
    await waitFor(() => expect(inputOf("name").value).toBe("restored"));
    expect(part("")).toBeNull();
  });

  test("undo keeps what was typed since the submit", async () => {
    await submittedOverRecord();
    typeInto("name", "further");
    await click(await screen.findByRole("button", { name: /undo/i }));
    await act(async () => {});
    await act(async () => {});
    expect(inputOf("name").value).toBe("further");
  });

  test("undo keeps what was typed when loading the record again fails", async () => {
    const record = await submittedOverRecord();
    const reload = Promise.withResolvers<void>();
    record.held = reload.promise;
    record.isOffline = true;
    await click(await screen.findByRole("button", { name: /undo/i }));
    typeInto("name", "further");
    reload.resolve();
    await act(async () => {});
    await act(async () => {});
    expect(inputOf("name").value).toBe("further");
  });

  test("a reload refused after sign-out shows the refusal, not a missing record", async () => {
    const record = await submittedOverRecord({
      frame: (view, schema) => <KeepingAnswers>{toasts.frame?.(view, schema)}</KeepingAnswers>,
    });
    const reload = Promise.withResolvers<void>();
    record.held = reload.promise;
    record.isRefused = true;
    await click(await screen.findByRole("button", { name: /undo/i }));
    typeInto("name", "further");
    reload.resolve();
    expect((await screen.findByTestId("kumiko-screen-error")).textContent).toContain(
      "unauthenticated",
    );
  });

  test("undo without a fresh record says so instead of showing the undone values", async () => {
    const record = await submittedOverRecord();
    record.isOffline = true;
    await click(await screen.findByRole("button", { name: /undo/i }));
    await screen.findByTestId("kumiko-screen-error");
    expect(screen.queryByTestId("field-name")).toBeNull();
  });

  test("undo keeps what was typed while the record was loading again", async () => {
    const record = await submittedOverRecord();
    const reload = Promise.withResolvers<void>();
    record.held = reload.promise;
    await click(await screen.findByRole("button", { name: /undo/i }));
    typeInto("name", "further");
    reload.resolve();
    await act(async () => {});
    await act(async () => {});
    expect(inputOf("name").value).toBe("further");
  });

  test("links stay in the box, the message is only in the toast", async () => {
    await submitted(
      { ...undoable, successLinks: [{ screen: "pair-list", label: "demo.list" }] },
      { token: { id: "p1" } },
      toasts,
    );
    await screen.findByRole("button", { name: /undo/i });
    expect((await findPart("")).textContent).toContain("Back to list");
    expect(part("-text")).toBeNull();
  });
});

describe("resetOnSuccess", () => {
  test.each([
    ["clears", true, ""],
    ["when off keeps", undefined, "Ada"],
  ])("%s the typed values, the box stays", async (_name, resetOnSuccess, value) => {
    await submitted({ successMessage: "demo.saved", resetOnSuccess });
    await findPart("");
    expect(inputOf("name").value).toBe(value);
  });

  test("with load the form shows the record as saved, not the copy loaded before", async () => {
    let stored = "old";
    const form = { load: { ...load, singleton: true } as const, resetOnSuccess: true };
    showForm({ fields: { name }, ...form }, { record: () => ({ name: stored }) });
    await waitFor(() => expect(inputOf("name").value).toBe("old"));
    stored = "saved";
    await submitWith("name", "oldx");
    await waitFor(() => expect(inputOf("name").value).toBe("saved"));
    expect(part("")).not.toBeNull();
  });

  test("with load nothing can be typed while the record is read again", async () => {
    const reload = Promise.withResolvers<void>();
    let held: Promise<void> | undefined;
    const form = { load: { ...load, singleton: true } as const, resetOnSuccess: true };
    showForm(
      { fields: { name }, ...form },
      {
        record: async () => {
          await held;
          return { name: "old" };
        },
      },
    );
    await waitFor(() => expect(inputOf("name").value).toBe("old"));
    held = reload.promise;
    await submitWith("name", "oldx");
    await waitFor(() => expect(screen.queryByRole("textbox")).toBeNull());
    reload.resolve();
    await waitFor(() => expect(inputOf("name").value).toBe("old"));
  });
});

test("successFacts shows figures and lists below the message, absent fields are left out", async () => {
  const labels = {
    "demo.charged": "Charged",
    "demo.failed": "Failed",
    "demo.missing": "Missing",
    "kumiko.actionForm.success": "Done.",
  };
  const successFacts = [
    { field: "charged", label: "demo.charged" },
    { field: "failed", label: "demo.failed" },
    { field: "missing", label: "demo.missing" },
  ];
  const result = { charged: 12, failed: ["Lease A", { label: "Lease B" }] };
  await submitted({ successFacts }, result, { texts: labels });
  expect((await screen.findByText("Charged")).nextElementSibling?.textContent).toBe("12");
  expect(part("-text")?.textContent).toBe("Done.");
  expect(part("-fact-1")?.textContent).toBe("FailedLease ALease B");
  expect(part("-fact-1-line-0")?.textContent).toBe("Lease A");
  expect(part("-fact-1-line-1")?.textContent).toBe("Lease B");
  expect(screen.queryByText("Missing")).toBeNull();
});

describe("successItems", () => {
  const params = { cmd: "commandId" };
  const upload: Partial<FormSpec> = {
    successItems: { field: "results", link: { screen: "cockpit", params, label: "demo.open" } },
    resetOnSuccess: true,
  };

  test("one hint per entry replaces the message, its link reads its own entry", async () => {
    const results = [
      { label: "a.pdf is in the inbox now.", commandId: "c-1" },
      { label: "b.pdf was already there.", commandId: "c-2" },
    ];
    const { opened } = await submitted(upload, { results });
    await findPart("-items");
    expect(part("-item-0")?.textContent).toContain("a.pdf is in the inbox now.");
    expect(part("-item-1")?.textContent).toContain("b.pdf was already there.");
    expect(part("")).toBeNull();
    expect(document.body.textContent).not.toContain("kumiko.actionForm.success");
    const link = await findPart("-item-1-link");
    expect(link.textContent).toBe("Open");
    await click(link);
    expect(opened).toEqual([[{ screenId: "cockpit" }, { searchParams: { cmd: "c-2" } }]]);
  });

  test("an entry without the link's field has no link, one without label no hint", async () => {
    await submitted(upload, { results: [{ label: "a.pdf" }, { commandId: "c-9" }] });
    await findPart("-item-0");
    expect(part("-item-0-link")).toBeNull();
    expect(part("-item-1")).toBeNull();
  });

  test("without any entry the message stays", async () => {
    await submitted(upload, { results: [] });
    await findPart("-text");
    expect(part("-items")).toBeNull();
  });
});

describe("successLinks", () => {
  const pair: Partial<FormSpec> = {
    successLinks: [
      { screen: "customer-edit", idFrom: "customerId", label: "demo.customer" },
      { screen: "order-edit", idFrom: "orderId", label: "demo.order" },
      { screen: "pair-list", label: "demo.list" },
    ],
  };
  const cockpit: Partial<FormSpec> = {
    successLinks: [{ screen: "cockpit", params: { cmd: "duplicateOfId" }, label: "demo.list" }],
    successMessage: "demo.saved",
  };
  const bothIds = { customerId: "c-1", orderId: "o-1" };
  const links = () =>
    screen.queryAllByTestId(/^action-form-success-link-/).map((a) => a.textContent);

  test.each<[string, Partial<FormSpec>, object, string, string[]]>([
    [
      "all targets below the default text",
      pair,
      bothIds,
      "kumiko.actionForm.success",
      ["Open customer", "Open order", "Back to list"],
    ],
    [
      "no record screen without its id in the result",
      pair,
      { customerId: "c-1" },
      "kumiko.actionForm.success",
      ["Open customer", "Back to list"],
    ],
    ["none whose param is missing in the result", cockpit, {}, "Pair created", []],
  ])("shows %s", async (_name, form, result, message, shown) => {
    await submitted(form, result);
    expect((await findPart("")).textContent).toContain(message);
    expect(links()).toEqual(shown);
  });

  test.each<[string, Partial<FormSpec>, object, number, unknown[]]>([
    [
      "a record screen with its id",
      pair,
      bothIds,
      1,
      [{ screenId: "order-edit", entityId: "o-1" }, undefined],
    ],
    ["a list without an id", pair, {}, 2, [{ screenId: "pair-list" }, undefined]],
    [
      "a custom screen with search params",
      cockpit,
      { duplicateOfId: "m-7" },
      0,
      [{ screenId: "cockpit" }, { searchParams: { cmd: "m-7" } }],
    ],
  ])("a link opens %s", async (_name, form, result, index, target) => {
    const { opened } = await submitted(form, result);
    await click(await findPart(`-link-${index}`));
    expect(opened).toEqual([target]);
  });
});

describe("redirect.onlyWith", () => {
  const redirect = { screen: "cockpit", searchParams: { cmd: "commandId" } };
  const successFacts = [{ field: "sent", label: "Sent" }];
  const onlyWith = { ...redirect, onlyWith: "commandId" };

  test.each([
    [
      "its field is in the result",
      onlyWith,
      { commandId: "cmd-1", sent: 1 },
      [{ searchParams: { cmd: "cmd-1" } }],
    ],
    ["it is not declared", redirect, { sent: 3 }, []],
  ])("leaves for the screen when %s", async (_name, target, result, options) => {
    const { opened } = await submitted({ redirect: target, successFacts }, result);
    await waitFor(() => expect(opened).toEqual([[{ screenId: "cockpit" }, ...options]]));
    expect(part("")).toBeNull();
  });

  test.each([
    ["missing", { sent: 3 }],
    ["empty", { commandId: "", sent: 3 }],
  ])("stays and shows the box when its field is %s", async (_name, result) => {
    const { opened } = await submitted({ redirect: onlyWith, successFacts }, result);
    await findPart("");
    expect(screen.getByText("Sent").nextElementSibling?.textContent).toBe("3");
    expect(opened).toEqual([]);
  });
});

describe("downloads", () => {
  const { createObjectURL, revokeObjectURL } = URL;
  const anchorClick = HTMLAnchorElement.prototype.click;
  let savedBlobs: Blob[] = [];
  beforeEach(() => {
    savedBlobs = [];
    URL.createObjectURL = (blob: Blob | MediaSource) => {
      if (blob instanceof Blob) savedBlobs.push(blob);
      return "blob:test";
    };
    URL.revokeObjectURL = () => {};
    // happy-dom would navigate the window to the blob URL, which the preload cannot reset.
    HTMLAnchorElement.prototype.click = () => {};
  });
  afterEach(() => {
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = revokeObjectURL;
    HTMLAnchorElement.prototype.click = anchorClick;
  });

  const frame = (view: ReactNode) => (
    <TextFileSaverProvider saver={saveCsvTextAsFile} mimeSaver={saveTextAsFile}>
      {view}
    </TextFileSaverProvider>
  );

  test("each one gets a labelled button that saves its content", async () => {
    const file = { fileName: "rows.csv", mimeType: "text/csv", content: "a;b" };
    const downloads = [
      { ...file, label: "Rows without mail" },
      { ...file, label: "Error rows", content: "row;reason" },
    ];
    await submitted({}, { downloads }, { frame });
    expect((await findPart("-download-0")).textContent).toContain("Rows without mail");
    const second = await findPart("-download-1");
    expect(second.textContent).toContain("Error rows");
    await click(second);
    expect(savedBlobs).toHaveLength(1);
    expect(await savedBlobs[0]?.text()).toContain("row;reason");
  });

  test("a result without downloads shows no button", async () => {
    await submitted({}, {}, { frame });
    await screen.findByTestId("render-edit-submit");
    expect(part("-download-0")).toBeNull();
  });
});
