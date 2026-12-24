import { afterEach, beforeEach, describe, expect, type Mock, spyOn, test } from "bun:test";
import type { EditLayout } from "@cosmicdrift/kumiko-framework/ui-types";
import {
  editScreen,
  entityWith,
  mount,
  section,
  settle,
  submitButton,
  submitForm,
  typeInto,
  wizardScreen,
} from "./_render-edit-stage.tsx";
import { fireEvent, screen } from "./test-utils.tsx";

let answerUpload: (body: object, status: number) => void;
let fetchSpy: Mock<typeof fetch>;

beforeEach(() => {
  const upload = () =>
    new Promise<Response>((resolve) => {
      answerUpload = (body, status) => resolve(new Response(JSON.stringify(body), { status }));
    });
  fetchSpy = spyOn(globalThis, "fetch").mockImplementation(Object.assign(upload, fetch));
});
afterEach(() => fetchSpy.mockRestore());

function mountClaim(layout: EditLayout) {
  const submitted: unknown[] = [];
  mount({
    screen: editScreen(layout),
    entity: entityWith({
      name: { type: "text" },
      belege: { type: "files", display: "dropzone" },
      scan: { type: "file" },
    }),
    initial: { name: "", belege: [], scan: null },
    customSubmit: async ({ values }) => {
      submitted.push(values);
      return { isSuccess: true, validationBlocked: false, data: undefined };
    },
  });
  return submitted;
}

function pickFile(field: string) {
  const input = screen.getByTestId(`field-${field}`).querySelector('input[type="file"]');
  if (input === null) throw new Error(`no file input in ${field}`);
  Object.defineProperty(input, "files", {
    value: [new File(["%PDF"], "a.pdf", { type: "application/pdf" })],
    configurable: true,
  });
  return settle(() => fireEvent.change(input));
}

describe("RenderEdit holds back submit while an upload runs", () => {
  test.each([
    ["a dropzone upload", "belege", { id: "file-1" }, 201, ["file-1"]],
    ["a failed upload", "belege", {}, 500, []],
    ["a single-file upload", "scan", { id: "file-1" }, 201, "file-1"],
  ])("%s blocks button and form submit until it is answered", async (...row) => {
    const [, field, body, status, value] = row;
    const submitted = mountClaim({ sections: [{ fields: ["name", "belege", "scan"] }] });
    typeInto("name", "Claim");
    expect(submitButton().disabled).toBe(false);

    await pickFile(field);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(submitButton().disabled).toBe(true);
    await submitForm();
    expect(submitted).toStrictEqual([]);

    await settle(() => answerUpload(body, status));
    expect(submitButton().disabled).toBe(false);
    await submitForm();
    expect(submitted).toHaveLength(1);
    expect(submitted[0]).toMatchObject({ [field]: value });
  });

  test("the wizard's save-and-close button is disabled too", async () => {
    const sections = [section("Files", "belege"), section("Name", "name")];
    mountClaim(wizardScreen({ sections, wizard: { saveAndCloseOnCreate: true } }).layout);
    const saveClose = screen.getByTestId<HTMLButtonElement>("render-edit-wizard-save-close");
    expect(saveClose.disabled).toBe(false);

    await pickFile("belege");
    expect(saveClose.disabled).toBe(true);
    await settle(() => answerUpload({ id: "file-1" }, 201));
    expect(saveClose.disabled).toBe(false);
  });
});
