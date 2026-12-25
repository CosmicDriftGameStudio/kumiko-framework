// What an actionForm starts with: the loaded record, URL params, and which of it is sent.
import { describe, expect, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import {
  type FormSetup,
  type FormSpec,
  failure,
  load,
  showForm,
  submit,
  submitButton,
  submitWith,
} from "./_action-form-stage.tsx";
import { inputOf, screen, waitFor, within } from "./test-utils.tsx";

const required = { type: "text", required: true } as const;
const hiddenId = { field: "id", visible: false } as const;
const showsValue = (field: string, value: string) =>
  waitFor(() => expect(inputOf(field).value).toBe(value));

describe("load", () => {
  const rename: FormSpec = {
    fields: { id: required, name: required },
    layout: { sections: [{ fields: [hiddenId, "name"] }] },
    load,
    urlPrefillFields: ["name"],
  };
  const pen = { id: "p1", name: "Pen", unrelated: "x" };
  const byProduct = { ...load, idParam: "productId" };
  const singleton = { ...load, singleton: true } as const;

  test.each<[string, FormSpec["load"], FormSetup, object]>([
    ["the route id", load, { entityId: "p1" }, { id: "p1" }],
    ["the route id under idParam", byProduct, { entityId: "p1" }, { productId: "p1" }],
    ["the URL param of idParam", byProduct, { params: { productId: "p9" } }, { productId: "p9" }],
    [
      "the route id, not a URL id, and no URL value reaches a urlPrefillFields field",
      load,
      { entityId: "p1", params: { id: "other", name: "Injected" } },
      { id: "p1" },
    ],
    ["a singleton: no id, not even a stray one", singleton, { entityId: "spoofed" }, {}],
  ])("asks with %s and seeds the form from the record", async (_name, query, setup, payload) => {
    const { queries } = showForm({ ...rename, load: query }, { ...setup, record: pen });
    await showsValue("name", "Pen");
    expect(queries[0]).toEqual({ type: load.query, payload });
  });

  test("unchanged it cannot be submitted, an edit sends the loaded values along", async () => {
    const { sent } = showForm(rename, { entityId: "p1", record: pen });
    await showsValue("name", "Pen");
    expect(submitButton().disabled).toBe(true);
    await submitWith("name", "Pencil");
    await waitFor(() => expect(sent()).toEqual([{ id: "p1", name: "Pencil" }]));
  });

  test("an empty date of the loaded record stays empty despite the field's prefill", async () => {
    const due = { field: "due", prefill: { kind: "today" } } as const;
    const { sent } = showForm(
      {
        fields: { id: required, name: required, due: { type: "date" } },
        layout: { sections: [{ fields: [hiddenId, "name", due] }] },
        load,
      },
      { entityId: "p1", record: { id: "p1", name: "Pen", due: null } },
    );
    await showsValue("name", "Pen");
    await submitWith("name", "Pencil");
    await waitFor(() => expect(sent()).toEqual([{ id: "p1", name: "Pencil" }]));
  });

  test("with submitPrefilled it can be submitted unchanged", async () => {
    const { sent } = showForm(
      { ...rename, submitPrefilled: true },
      { entityId: "p1", record: pen },
    );
    await showsValue("name", "Pen");
    expect(submitButton().disabled).toBe(false);
    await submit();
    await waitFor(() => expect(sent()).toEqual([{ id: "p1", name: "Pen" }]));
  });

  test("a singleton needs no record id to load and save", async () => {
    const settings = { fields: { name: required }, load: singleton };
    const { sent } = showForm(settings, { record: { id: "t1", name: "Rösterei" } });
    await showsValue("name", "Rösterei");
    expect(screen.queryByTestId("kumiko-screen-action-form-missing-id")).toBeNull();
    await submitWith("name", "Rösterei GmbH");
    await waitFor(() => expect(sent()).toEqual([{ name: "Rösterei GmbH" }]));
  });

  test.each<[string, FormSetup, string, number]>([
    ["without a record id: a hint and no query", {}, "action-form-missing-id", 0],
    ["failed: the error", { entityId: "p1", record: failure("Detail failed") }, "error", 1],
    ["unknown record: not found", { entityId: "gone", record: null }, "record-missing", 1],
  ])("%s instead of the form", async (_name, setup, state, asked) => {
    const { queries } = showForm(rename, setup);
    await screen.findByTestId(`kumiko-screen-${state}`);
    expect(screen.queryByTestId("render-edit-form")).toBeNull();
    expect(queries).toHaveLength(asked);
  });

  test("fills plain fields, never password or sensitive ones", async () => {
    const credentials: FormSpec = {
      fields: {
        label: { type: "text" },
        apiToken: { type: "text", format: "password" },
        webhookSecret: { type: "text", sensitive: true },
      },
      load,
    };
    const record = { id: "c-1", label: "Prod", apiToken: "tok-123", webhookSecret: "whsec-9" };
    showForm(credentials, { params: { id: "c-1" }, record });
    await showsValue("label", "Prod");
    expect(inputOf("apiToken").value).toBe("");
    expect(inputOf("webhookSecret").value).toBe("");
  });

  test("stays put after a submit, reopening asks again", async () => {
    const settings = { fields: { name: required }, load: singleton };
    let stored = "old";
    const open = () => showForm(settings, { record: () => ({ name: stored }) });
    const { sent, queries, unmount } = open();
    await showsValue("name", "old");
    await submitWith("name", "new");
    await waitFor(() => expect(sent()).toEqual([{ name: "new" }]));
    expect(screen.queryByTestId("kumiko-screen-action-form-loading")).toBeNull();
    expect(inputOf("name").value).toBe("new");
    expect(queries).toHaveLength(1);
    unmount();
    stored = "changed elsewhere";
    open();
    await showsValue("name", "changed elsewhere");
  });
});

describe("money", () => {
  const euro = { type: "money", currency: { kind: "literal", code: "EUR" } } as const;
  const correct: FormSpec = {
    fields: { id: required, note: { type: "text" }, total: { ...euro, required: true }, fee: euro },
    layout: { sections: [{ fields: [hiddenId, "note", "total", "fee"] }] },
    load,
  };
  const total = { amount: 50, currency: "EUR" };
  const show = async (loaded: object) => {
    const view = showForm(correct, { entityId: "i1", record: { id: "i1", note: "n", ...loaded } });
    await showsValue("note", "n");
    return view;
  };

  test("0 typed over an amount is sent as amount 0", async () => {
    const { sent } = await show({ total });
    const user = userEvent.setup();
    await user.click(inputOf("total"));
    await user.keyboard("0");
    await user.tab();
    await submit();
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]).toMatchObject({ total: { amount: 0, currency: "EUR" } });
  });

  test("an untouched optional amount is left out, not sent as 0", async () => {
    const { sent } = await show({ total, fee: null });
    await submitWith("note", "nx");
    await waitFor(() => expect(sent()).toEqual([{ id: "i1", note: "nx", total }]));
  });

  test("an untouched required amount blocks the submit, not sent as 0", async () => {
    const { sent } = await show({ total: null });
    await submitWith("note", "nx");
    await waitFor(() => expect(inputOf("total").getAttribute("aria-invalid")).toBe("true"));
    expect(sent()).toStrictEqual([]);
  });

  test("prefilled only through URL params, untouched amounts are left out", async () => {
    // Amounts have no string form in a URL, a blank one must mean "unchanged" to the handler.
    const fromParams: FormSpec = {
      ...correct,
      fields: { ...correct.fields, total: euro },
      load: undefined,
      urlPrefillFields: ["id", "note"],
    };
    const { sent } = showForm(fromParams, { params: { id: "i1", note: "n" } });
    await showsValue("note", "n");
    await submitWith("note", "nx");
    await waitFor(() => expect(sent()).toEqual([{ id: "i1", note: "nx" }]));
  });
});

describe("fields prefilled from the URL", () => {
  // A locked field is a value to read, so it shows as text without any control.
  function expectLockedValue(field: string, value: string): void {
    const box = screen.getByTestId(`field-${field}`);
    expect(box.querySelector("input, textarea, select, button")).toBeNull();
    within(box).getByText(value);
  }
  const archive: FormSpec = {
    fields: { id: required },
    layout: { sections: [{ fields: [hiddenId] }] },
    urlPrefillFields: ["id"],
    submitPrefilled: true,
  };

  test("submitPrefilled: a hidden field is sent at once", async () => {
    const { sent } = showForm(archive, { params: { id: "abc" } });
    expect(submitButton().disabled).toBe(false);
    await submit();
    await waitFor(() => expect(sent()).toEqual([{ id: "abc" }]));
  });

  test("submitPrefilled: a readOnly field is shown locked and sent at once", async () => {
    const layout = { sections: [{ fields: [{ field: "id", readOnly: true }] }] };
    const { sent } = showForm({ ...archive, layout }, { params: { id: "abc" } });
    expectLockedValue("id", "abc");
    expect(submitButton().disabled).toBe(false);
    await submit();
    await waitFor(() => expect(sent()).toEqual([{ id: "abc" }]));
  });

  test.each<[string, Partial<FormSpec>, Record<string, string>]>([
    ["the URL param is missing", {}, {}],
    [
      "submitPrefilled is off",
      { layout: { sections: [{ fields: ["id"] }] }, submitPrefilled: false },
      { id: "abc" },
    ],
    [
      "the hidden required id is missing beside a readOnly field",
      {
        fields: { id: required, note: { type: "text" } },
        layout: { sections: [{ fields: [hiddenId, { field: "note", readOnly: true }] }] },
      },
      {},
    ],
  ])("submit stays disabled when %s", (_name, extra, params) => {
    showForm({ ...archive, ...extra }, { params });
    expect(submitButton().disabled).toBe(true);
  });

  const update: FormSpec = {
    fields: { type: required, label: required, internal: { type: "text", default: "seeded" } },
    layout: { sections: [{ fields: ["type", "label"] }] },
    urlPrefillFields: ["type", "label"],
    writeExcludedFields: ["type", "internal"],
  };

  test("writeExcludedFields show locked, neither they nor their defaults are sent", async () => {
    const { sent } = showForm(update, { params: { type: "number", label: "Alt" } });
    expectLockedValue("type", "number");
    await submitWith("label", "Neu");
    await waitFor(() => expect(sent()).toEqual([{ label: "Neu" }]));
  });

  test("an empty required one of writeExcludedFields does not block the submit", async () => {
    const { sent } = showForm(update, { params: { label: "Alt" } });
    await submitWith("label", "Neu");
    await waitFor(() => expect(sent()).toEqual([{ label: "Neu" }]));
  });

  test("a readOnly reference shows the name instead of the id and sends the id", async () => {
    const ada = "11111111-1111-4111-8111-111111111111";
    const userId = { type: "reference", entity: "user:user", labelField: "displayName" } as const;
    const reset: FormSpec = {
      fields: { userId: { ...userId, required: true }, note: { type: "text" } },
      layout: { sections: [{ fields: [{ field: "userId", readOnly: true }, "note"] }] },
      valueDisplay: "text",
      urlPrefillFields: ["userId"],
    };
    const answers = { "tenant:query:member-directory": [{ id: ada, label: "Ada Lovelace" }] };
    const { sent } = showForm(reset, { params: { userId: ada }, answers });
    await screen.findByText("Ada Lovelace");
    expect(document.body.textContent).not.toContain(ada);
    await submitWith("note", "x");
    await waitFor(() => expect(sent()).toEqual([{ userId: ada, note: "x" }]));
  });
});
