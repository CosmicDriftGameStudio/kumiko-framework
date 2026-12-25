// Fields of an actionForm and what stands around them: hints, badges, confirmation, file input.
import { describe, expect, test } from "bun:test";
import type {
  ActionFormScreenDefinition,
  EditFieldSpec,
  EntityListScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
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
import {
  click,
  fireEvent,
  inputOf,
  mountScreen,
  screen,
  taskEntity,
  typeInto,
  waitFor,
} from "./test-utils.tsx";

const fields = {
  status: { type: "text", required: true },
  note: { type: "text" },
} satisfies FormSpec["fields"];
const layoutOf = (...listed: EditFieldSpec[]) => ({ sections: [{ fields: listed }] });

describe("beside the fields", () => {
  test("infoBand stands above them, a fieldBadge next to its label, a placeholder inside", () => {
    showForm(
      {
        fields,
        layout: layoutOf({ field: "status", placeholder: "demo.hint" }, "note"),
        infoBand: "demo.band",
        fieldBadges: { note: { label: "demo.badge", tone: "warn" } },
      },
      {
        texts: {
          "demo.band": "The AI prepared everything",
          "demo.badge": "Price source open",
          "demo.hint": "Full name",
        },
      },
    );
    const band = screen.getByTestId("kumiko-screen-action-form-info-band");
    expect(band.textContent).toContain("The AI prepared everything");
    expect(screen.getByTestId("field-badge-note").textContent).toBe("Price source open");
    expect(inputOf("status").getAttribute("placeholder")).toBe("Full name");
    expect(inputOf("note").hasAttribute("placeholder")).toBe(false);
  });

  test("summary.paramsFromLoad fills a placeholder from a value that is no form field", async () => {
    const summary = { title: "demo.title", paramsFromLoad: ["buyerName"] };
    showForm(
      { fields, load, summary },
      {
        entityId: "r1",
        record: { note: "", buyerName: "Marta" },
        translate: (key, params) =>
          key === "demo.title" ? `Reply to ${params?.["buyerName"]}` : key,
      },
    );
    await screen.findByText("Reply to Marta");
  });

  const starred = { type: "text", markRequired: true } as const;
  const open = { field: "status", badge: { label: "Open", tone: "warn" } } as const;
  const optional = { field: "note", badge: { label: "Optional", tone: "neutral" } } as const;
  test.each<[string, Partial<FormSpec>, string[]]>([
    ["markRequired draws the star", {}, ["field-mark-required-note"]],
    [
      "badges in the layout stay beside a star",
      { layout: layoutOf(open, optional) },
      ["field-badge-status", "field-badge-note", "field-mark-required-note"],
    ],
    [
      "a badge stays when another field has the star",
      { layout: layoutOf(open, "note") },
      ["field-badge-status", "field-mark-required-note"],
    ],
    [
      "hideRequiredMarker hides the star",
      { layout: { ...layoutOf("status", "note"), hideRequiredMarker: true } },
      [],
    ],
    [
      "a required field gets no second star",
      { fields: { ...fields, note: { ...starred, required: true } } },
      [],
    ],
  ])("%s", (_name, extra, marks) => {
    showForm({ fields: { ...fields, note: starred }, ...extra });
    const shown = screen.queryAllByTestId(/^field-(badge|mark-required)-/);
    expect(shown.map((mark) => mark.dataset["testid"]).sort()).toEqual(marks.sort());
  });

  test("markRequired does not block the submit", () => {
    showForm({ fields: { ...fields, note: starred } });
    typeInto("status", "blocked");
    expect(submitButton().disabled).toBe(false);
  });
});

describe("typeToConfirm", () => {
  const confirmInput = () => screen.getByTestId("action-form-type-to-confirm-input");
  const confirmAs = (value: string) => fireEvent.change(confirmInput(), { target: { value } });
  const show = (typeToConfirm: FormSpec["typeToConfirm"]) => {
    const view = showForm({ fields, typeToConfirm });
    typeInto("status", "blocked");
    return view;
  };

  test.each<[string, FormSpec["typeToConfirm"], string, string]>([
    ["the fixed text", "DELETE", "DELETE", "delete"],
    ["the field's current value", { field: "status" }, "blocked", "Blocked"],
  ])("locks the submit until %s is typed exactly", async (_name, spec, wanted, almost) => {
    show(spec);
    screen.getByText(`Type “${wanted}” to confirm`);
    expect(submitButton().disabled).toBe(true);
    confirmAs(almost);
    expect(submitButton().disabled).toBe(true);
    confirmAs(wanted);
    await waitFor(() => expect(submitButton().disabled).toBe(false));
  });

  test("a second submit asks for the text again", async () => {
    const { sent } = show("DELETE");
    confirmAs("DELETE");
    await waitFor(() => expect(submitButton().disabled).toBe(false));
    await submit();
    await waitFor(() => expect(sent()).toHaveLength(1));
    typeInto("status", "again");
    await waitFor(() => expect(confirmInput()).toHaveProperty("value", ""));
    expect(submitButton().disabled).toBe(true);
  });
});

describe("fieldDescriptions with a reference as placeholder", () => {
  const tenant = { type: "reference", entity: "tenant:tenant", labelField: "name" } as const;
  const picked = { ...tenant, optionsQuery: "tenant:query:pick" };
  const directory = "tenant:query:tenant-directory";
  test.each<[string, typeof tenant, FormSetup["answers"], string]>([
    ["names the chosen record", tenant, { [directory]: [{ id: "t-2", label: "Demo" }] }, "Demo"],
    ["keeps the id when the lookup fails", tenant, { [directory]: failure("down") }, "t-2"],
    [
      "asks the optionsQuery instead of the entity list",
      picked,
      { "tenant:query:pick": [{ id: "t-2", label: "Picked Name" }] },
      "Picked Name",
    ],
  ])("%s", async (_name, tenantId, answers, shown) => {
    showForm(
      {
        fields: { tenantId, note: { type: "text" } },
        urlPrefillFields: ["tenantId"],
        fieldDescriptions: { note: { key: "demo.help", params: { name: "tenantId" } } },
      },
      {
        params: { tenantId: "t-2" },
        answers,
        translate: (key, params) => (key === "demo.help" ? `For ${params?.["name"] ?? ""}` : key),
      },
    );
    await screen.findByText(`For ${shown}`);
  });
});

describe("text field with fileInput", () => {
  const csv = {
    type: "text",
    required: true,
    multiline: true,
    fileInput: { accept: ["csv", "text/csv"] },
  } satisfies FormSpec["fields"][string];
  const textarea = () => screen.getByTestId("field-csv").querySelector("textarea");
  const choose = (file: File) =>
    fireEvent.change(screen.getByTestId("field-file-input-csv-input"), {
      target: { files: [file] },
    });
  const csvFile = (name: string, bytes: BlobPart) => new File([bytes], name, { type: "text/csv" });

  test("a chosen file fills the field and shows its name and line count", async () => {
    showForm({ fields: { csv } });
    const rows = Array.from({ length: 300 }, (_, i) => `row${i};a@b.de`).join("\n");
    choose(csvFile("accounts.csv", `name;mail\n${rows}\n`));
    await waitFor(() => expect(textarea()?.value).toContain("row299"));
    const summary = screen.getByTestId("field-file-input-summary-csv").textContent;
    expect(summary).toContain("accounts.csv");
    expect(summary).toContain("300");
  });

  const unreadable = csvFile("locked.csv", "a;b");
  unreadable.arrayBuffer = () => Promise.reject(new Error("NotReadableError"));
  test.each([
    ["is not UTF-8", csvFile("latin1.csv", new Uint8Array([0x4d, 0xfc, 0x6c])), "latin1.csv"],
    ["is over the size limit", csvFile("huge.csv", new Uint8Array(5 * 1024 * 1024 + 1)), "5 MB"],
    ["cannot be opened", unreadable, "locked.csv"],
  ])(
    "a file that %s is refused with a message, the field stays empty",
    async (_name, file, reason) => {
      showForm({ fields: { csv } });
      choose(file);
      const error = await screen.findByTestId("field-file-input-error-csv");
      expect(error.textContent).toContain(file.name);
      expect(error.textContent).toContain(reason);
      expect(textarea()?.value).toBe("");
    },
  );

  test("a UTF-8 byte order mark does not end up in the value", async () => {
    showForm({ fields: { csv } });
    choose(csvFile("bom.csv", new Uint8Array([0xef, 0xbb, 0xbf, 0x61, 0x3b, 0x62])));
    await waitFor(() => expect(textarea()?.value).toBe("a;b"));
  });

  test("beside a load the text survives a submit, the form is not loaded again", async () => {
    const singleton = { ...load, singleton: true } as const;
    const form = { fields: { label: { type: "text" }, csv }, load: singleton } as const;
    const { sent, queries } = showForm(form, { record: { label: "Spring" } });
    await screen.findByTestId("field-file-input-csv-input");
    choose(csvFile("a.csv", "name\nAda\n"));
    await waitFor(() => expect(textarea()?.value).toBe("name\nAda\n"));
    await submit();
    await waitFor(() => expect(sent()).toHaveLength(1));
    screen.getByTestId("render-edit-form");
    expect(textarea()?.value).toBe("name\nAda\n");
    expect(queries).toHaveLength(1);
  });
});

test.each([
  [
    "sends the drawer's params along",
    { passPrefill: true } as const,
    { id: "r1", vehicleId: "r1" },
  ],
  ["alone asks with the id only", {}, { id: "r1" }],
])("load.passPrefill %s", async (_name, passPrefill, payload) => {
  const pick: ActionFormScreenDefinition = {
    id: "pick",
    type: "actionForm",
    handler: "app:write:pick",
    fields: { vehicleId: { type: "text" }, note: { type: "text" } },
    layout: layoutOf("note"),
    load: { ...load, ...passPrefill },
  };
  const params = { map: { id: "id", vehicleId: "id" } };
  const list: EntityListScreenDefinition = {
    id: "trips",
    type: "entityList",
    entity: "trip",
    columns: ["title"],
    rowActions: [{ kind: "drawer", id: "pick", label: "Pick", screen: "pick", params }],
  };
  const { queries } = mountScreen(list, {
    appFeatures: [],
    data: { rows: [{ id: "r1", title: "Alpha" }], nextCursor: null },
    answers: { [load.query]: { note: "" } },
    feature: { entities: { trip: taskEntity }, screens: [pick] },
  });
  await click(await screen.findByTestId("row-r1-action-pick"));
  await waitFor(() => expect(queries.at(-1)).toEqual({ type: load.query, payload }));
});

test("a collapsed section opens when a rejected submit puts an error inside it", async () => {
  const { sent } = showForm({
    fields: { name: { type: "text" }, mail: { type: "text", required: true } },
    layout: {
      sections: [{ fields: ["name"] }, { title: "More", collapsed: true, fields: ["mail"] }],
    },
  });
  const toggle = screen.getByRole("button", { name: "More" });
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  await submitWith("name", "Ada");
  await waitFor(() => expect(toggle.getAttribute("aria-expanded")).toBe("true"));
  expect(sent()).toEqual([]);
});
