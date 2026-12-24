// An embedded list as a field of an actionForm: its label beside the section title, the server's
// min-items rejection, and the form waiting for an upload in a file cell.

import { afterEach, describe, expect, spyOn, test } from "bun:test";
import {
  FormUploadTrackerProvider,
  useFormPendingUploadsHost,
} from "../../components/form-pending-uploads.tsx";
import { EmbeddedFileCell } from "../primitives/embedded-file-cell.tsx";
import { showForm } from "./_action-form-stage.tsx";
import { click, fireEvent, mountScreen, render, screen, waitFor } from "./test-utils.tsx";

test.each([
  ["screen-reader only when it equals the section title", "demo.section.same", true],
  ["visible when the section title differs", "demo.section.other", false],
])("the list label is %s", async (_name, title, isScreenReaderOnly) => {
  showForm(
    {
      fields: { lines: { type: "embedded", multiple: true, schema: { text: { type: "text" } } } },
      layout: { sections: [{ title, fields: ["lines"] }] },
    },
    {
      translate: (key) => {
        if (key === "demo.section.other") return "Rechnungsinhalt";
        return key === "demo.section.same" || key.endsWith("lines") ? "Positionen" : key;
      },
    },
  );
  const label = (await screen.findByTestId("field-lines")).querySelector("label");
  expect(label?.textContent).toContain("Positionen");
  expect(label?.classList.contains("sr-only")).toBe(isScreenReaderOnly);
});

describe("embedded list min-items rejection", () => {
  async function showRejectedBy(...paths: string[]) {
    const issue = {
      code: "too_small",
      i18nKey: "errors.validation.too_small",
      params: { minimum: 1 },
    };
    const error = {
      code: "validation_error",
      httpStatus: 422,
      message: "Validation failed",
      i18nKey: "errors.validation.failed",
      details: { fields: paths.map((path) => ({ path, ...issue })) },
    };
    mountScreen(
      {
        id: "receive",
        type: "actionForm",
        handler: "app:write:receive",
        fields: {
          lines: {
            type: "embedded",
            multiple: true,
            minItems: 1,
            schema: { amount: { type: "money", required: true } },
          },
          netTotal: { type: "money", currency: { kind: "literal", code: "EUR" } },
        },
        derive: { netTotal: { op: "listSum", list: "lines", cell: "amount" } },
        layout: { sections: [{ fields: ["lines"] }] },
      },
      { server: { write: async () => ({ isSuccess: false, error }) } },
    );
    return screen.findByTestId("field-lines");
  }
  const submitForm = () => fireEvent.submit(screen.getByTestId("render-edit-form"));
  const minMessagesIn = (field: Element) => field.textContent?.match(/\(minimum: 1\)/g)?.length;

  test("empty list: shows once, the derived total outside the layout adds no banner", async () => {
    const field = await showRejectedBy("lines", "netTotal");
    submitForm();
    await waitFor(() => expect(minMessagesIn(field)).toBe(1));
    expect(screen.queryByTestId("render-edit-form-error")).toBeNull();
  });

  test("list with a row: shows once, not in wrapper and list", async () => {
    const field = await showRejectedBy("lines");
    await click(screen.getByTestId(/empty-add$/));
    expect(screen.queryByTestId(/empty-add$/)).toBeNull();
    submitForm();
    await waitFor(() => expect(minMessagesIn(field)).toBe(1));
  });
});

function FormWithCell({ onChange }: { readonly onChange: (value: unknown) => void }) {
  const { trackUpload, pendingUploads } = useFormPendingUploadsHost();
  return (
    <FormUploadTrackerProvider value={trackUpload}>
      <span data-testid="pending">{pendingUploads}</span>
      <EmbeddedFileCell
        cellId="row-0-receipt"
        label="Receipt"
        column={{
          field: "receipt",
          label: "Receipt",
          type: "files",
          required: false,
          readOnly: false,
          derived: false,
        }}
        value={[]}
        readOnly={false}
        uploadTarget={{ entityType: "claim", fieldName: "rows" }}
        onChange={onChange}
      />
    </FormUploadTrackerProvider>
  );
}

describe("EmbeddedFileCell inside a form", () => {
  const fetchSpy = spyOn(globalThis, "fetch");
  afterEach(() => fetchSpy.mockRestore());

  test("registers its running upload with the form until the id is lifted", async () => {
    const upload = Promise.withResolvers<Response>();
    fetchSpy.mockReturnValue(upload.promise);
    const changes: unknown[] = [];
    const { container } = render(<FormWithCell onChange={(value) => changes.push(value)} />);
    const fileInput = container.querySelector("input[type=file]");
    if (fileInput === null) throw new Error("expected a file input");
    const file = new File(["%PDF"], "a.pdf", { type: "application/pdf" });
    fireEvent.change(fileInput, { target: { files: [file] } });

    const pending = (count: string) =>
      waitFor(() => expect(screen.getByTestId("pending").textContent).toBe(count));
    await pending("1");
    expect(changes).toStrictEqual([]);
    upload.resolve(Response.json({ id: "file-9" }, { status: 201 }));
    await pending("0");
    expect(changes).toEqual([["file-9"]]);
  });
});
