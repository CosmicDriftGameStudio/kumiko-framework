// A handler result with `downloads` shows one save button per file.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { ActionFormScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import userEvent from "@testing-library/user-event";
import {
  DispatcherProvider,
  KumikoScreen,
  NavProvider,
  TextFileSaverProvider,
} from "../../index.ts";
import { saveCsvTextAsFile, saveTextAsFile } from "../lib/save-text-file.ts";
import { createMockDispatcher, render, screen, waitFor } from "./test-utils.tsx";

const importForm: ActionFormScreenDefinition = {
  id: "import",
  type: "actionForm",
  handler: "crm:write:import",
  fields: { note: { type: "text", required: true } },
  layout: { sections: [{ fields: ["note"] }] },
};

const originalCreateObjectUrl = URL.createObjectURL;
const originalRevokeObjectUrl = URL.revokeObjectURL;
const originalAnchorClick = HTMLAnchorElement.prototype.click;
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
  URL.createObjectURL = originalCreateObjectUrl;
  URL.revokeObjectURL = originalRevokeObjectUrl;
  HTMLAnchorElement.prototype.click = originalAnchorClick;
});

function renderWithResult(data: unknown): void {
  render(
    <DispatcherProvider
      dispatcher={createMockDispatcher({ write: async () => ({ isSuccess: true, data }) })}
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
        <TextFileSaverProvider saver={saveCsvTextAsFile} mimeSaver={saveTextAsFile}>
          <KumikoScreen
            schema={{ featureName: "crm", entities: {}, screens: [importForm] }}
            qn="crm:screen:import"
          />
        </TextFileSaverProvider>
      </NavProvider>
    </DispatcherProvider>,
  );
}

async function submit(): Promise<void> {
  const user = userEvent.setup();
  const input = screen.getByTestId("field-note").querySelector("input");
  if (!input) throw new Error("expected the note input");
  await user.type(input, "x");
  await user.click(screen.getByTestId("render-edit-submit"));
}

describe("actionForm result downloads", () => {
  test("each download gets a labelled button that saves its content", async () => {
    renderWithResult({
      downloads: [
        {
          label: "Rows without mail",
          fileName: "no-mail.csv",
          mimeType: "text/csv",
          content: "a;b",
        },
        {
          label: "Error rows",
          fileName: "errors.csv",
          mimeType: "text/csv",
          content: "row;reason",
        },
      ],
    });
    await waitFor(() => screen.getByTestId("render-edit-form"));
    await submit();

    await waitFor(() => screen.getByTestId("action-form-success-download-0"));
    expect(screen.getByTestId("action-form-success-download-0").textContent).toContain(
      "Rows without mail",
    );
    expect(screen.getByTestId("action-form-success-download-1").textContent).toContain(
      "Error rows",
    );

    await userEvent.setup().click(screen.getByTestId("action-form-success-download-1"));
    expect(savedBlobs).toHaveLength(1);
    expect(await savedBlobs[0]?.text()).toContain("row;reason");
  });

  test("a result without downloads shows no download button", async () => {
    renderWithResult({});
    await waitFor(() => screen.getByTestId("render-edit-form"));
    await submit();

    await waitFor(() => expect(screen.queryByTestId("render-edit-submit")).not.toBeNull());
    expect(screen.queryByTestId("action-form-success-download-0")).toBeNull();
  });
});
