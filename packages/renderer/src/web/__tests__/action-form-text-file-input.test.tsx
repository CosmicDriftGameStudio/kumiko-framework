// A text field with `fileInput` takes its value from a chosen file; pasting stays possible.

import { describe, expect, test } from "bun:test";
import type {
  ActionFormScreenDefinition,
  TextFieldDef,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { fireEvent } from "@testing-library/react";
import { DispatcherProvider, KumikoScreen, NavProvider } from "../../index.ts";
import { createMockDispatcher, render, screen, waitFor } from "./test-utils.tsx";

const importForm: ActionFormScreenDefinition = {
  id: "import",
  type: "actionForm",
  handler: "crm:write:import",
  fields: {
    csv: {
      type: "text",
      required: true,
      multiline: true,
      fileInput: { accept: ["csv", "text/csv"] },
    } as TextFieldDef,
  },
  layout: { sections: [{ fields: ["csv"] }] },
};

function renderForm(): void {
  render(
    <DispatcherProvider dispatcher={createMockDispatcher({})}>
      <NavProvider
        value={{
          route: { screenId: "crm:screen:import" },
          navigate: () => {},
          replace: () => {},
          hrefFor: () => "",
          searchParams: {},
          setSearchParams: () => {},
        }}
      >
        <KumikoScreen
          schema={{ featureName: "crm", entities: {}, screens: [importForm] }}
          qn="crm:screen:import"
        />
      </NavProvider>
    </DispatcherProvider>,
  );
}

function pick(name: string, bytes: BlobPart): void {
  const input = screen.getByTestId("field-file-input-csv-input") as HTMLInputElement;
  const file = new File([bytes], name, { type: "text/csv" });
  fireEvent.change(input, { target: { files: [file] } });
}

function textarea(): HTMLTextAreaElement {
  const area = screen.getByTestId("field-csv").querySelector("textarea");
  if (!area) throw new Error("expected the textarea");
  return area;
}

describe("actionForm text field with fileInput", () => {
  test("a chosen file fills the field and shows its name and line count", async () => {
    renderForm();
    const rows = Array.from({ length: 300 }, (_, i) => `row${i};a@b.de`).join("\n");
    pick("accounts.csv", new TextEncoder().encode(`name;mail\n${rows}\n`));

    await waitFor(() => expect(textarea().value).toContain("row299"));
    expect(screen.getByTestId("field-file-input-summary-csv").textContent).toContain(
      "accounts.csv",
    );
    expect(screen.getByTestId("field-file-input-summary-csv").textContent).toContain("300");
  });

  test("a file that is not UTF-8 is refused with a message and leaves the field alone", async () => {
    renderForm();
    pick("latin1.csv", new Uint8Array([0x4d, 0xfc, 0x6c, 0x6c, 0x65, 0x72]));

    await waitFor(() => screen.getByTestId("field-file-input-error-csv"));
    expect(screen.getByTestId("field-file-input-error-csv").textContent).toContain("latin1.csv");
    expect(textarea().value).toBe("");
  });

  test("a file over the size limit is refused before it is read", async () => {
    renderForm();
    pick("huge.csv", new Uint8Array(5 * 1024 * 1024 + 1));

    await waitFor(() => screen.getByTestId("field-file-input-error-csv"));
    expect(screen.getByTestId("field-file-input-error-csv").textContent).toContain("huge.csv");
    expect(screen.getByTestId("field-file-input-error-csv").textContent).toContain("5 MB");
    expect(textarea().value).toBe("");
  });

  test("a file the browser cannot open shows the error instead of failing silently", async () => {
    renderForm();
    const input = screen.getByTestId("field-file-input-csv-input") as HTMLInputElement;
    const file = new File(["a;b"], "locked.csv", { type: "text/csv" });
    file.arrayBuffer = () => Promise.reject(new Error("NotReadableError"));
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => screen.getByTestId("field-file-input-error-csv"));
    expect(screen.getByTestId("field-file-input-error-csv").textContent).toContain("locked.csv");
    expect(textarea().value).toBe("");
  });

  test("a UTF-8 byte order mark does not end up in the value", async () => {
    renderForm();
    pick("bom.csv", new Uint8Array([0xef, 0xbb, 0xbf, 0x61, 0x3b, 0x62]));

    await waitFor(() => expect(textarea().value).toBe("a;b"));
  });
});

describe("actionForm text field with fileInput and load", () => {
  test("the loaded CSV text survives a submit and no loading state replaces the form", async () => {
    const importWithLoad: ActionFormScreenDefinition = {
      ...importForm,
      fields: {
        ...importForm.fields,
        label: { type: "text" },
      },
      layout: { sections: [{ fields: ["label", "csv"] }] },
      load: { query: "crm:query:import-defaults", singleton: true },
    };
    let loads = 0;
    let writes = 0;
    render(
      <DispatcherProvider
        dispatcher={createMockDispatcher({
          query: async () => {
            loads += 1;
            return { isSuccess: true, data: { label: "Spring" } };
          },
          write: async () => {
            writes += 1;
            return { isSuccess: true, data: {} };
          },
        })}
      >
        <NavProvider
          value={{
            route: { screenId: "crm:screen:import" },
            navigate: () => {},
            replace: () => {},
            hrefFor: () => "",
            searchParams: {},
            setSearchParams: () => {},
          }}
        >
          <KumikoScreen
            schema={{ featureName: "crm", entities: {}, screens: [importWithLoad] }}
            qn="crm:screen:import"
          />
        </NavProvider>
      </DispatcherProvider>,
    );
    await waitFor(() => screen.getByTestId("field-file-input-csv-input"));
    pick("a.csv", new TextEncoder().encode("name\nAda\n"));
    await waitFor(() => expect(textarea().value).toBe("name\nAda\n"));

    fireEvent.click(screen.getByTestId("render-edit-submit"));

    await waitFor(() => expect(writes).toBe(1));
    expect(screen.queryByTestId("render-edit-form")).not.toBeNull();
    expect(textarea().value).toBe("name\nAda\n");
    expect(loads).toBe(1);
  });
});
