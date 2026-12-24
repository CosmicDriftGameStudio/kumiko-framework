import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { buildFormSchema } from "../../app/form-schema.ts";
import type { DispatcherError } from "../../headless/index.ts";
import {
  type EditOptions,
  type EditProps,
  editScreen,
  entityWith,
  fieldInput,
  mount,
  press,
  rejectingWith,
  section,
  submitForm,
} from "./_render-edit-stage.tsx";
import { screen, waitFor } from "./test-utils.tsx";

const entity = entityWith({
  title: { type: "text", required: true },
  notes: { type: "text", required: true },
});
const twoFields = editScreen({ sections: [section("Basics", "title", "notes")] });
const schema = buildFormSchema(entity, twoFields, "create");
const showForm = (title: string, notes: string, props: EditProps = {}, options?: EditOptions) =>
  mount({ screen: twoFields, entity, schema, initial: { title, notes }, ...props }, options);

const locked: DispatcherError = {
  code: "unprocessable",
  httpStatus: 422,
  i18nKey: "errors.validation.custom",
  message: "locked",
};

let scrolled: Element[] = [];
beforeEach(() => {
  scrolled = [];
  spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element) {
    scrolled.push(this);
  });
});
afterEach(() => mock.restore());

async function expectOnlyBannerScrolledIntoView(): Promise<void> {
  const banner = await screen.findByTestId("render-edit-form-error");
  await waitFor(() => expect(scrolled.length).toBeGreaterThan(0));
  expect(scrolled.every((element) => element.contains(banner))).toBe(true);
}
const focused = (field: string) =>
  waitFor(() => expect(document.activeElement).toBe(fieldInput(field)));

describe("focus the first invalid field after a failed submit", () => {
  test("client-side validation focuses the first invalid field and scrolls it into view", async () => {
    showForm("", "");
    await submitForm();
    await focused("title");
    expect(scrolled).toContain(fieldInput("title"));
  });

  test("server-side field errors focus the first invalid field on every failed submit", async () => {
    const issue = { path: "notes", code: "custom", i18nKey: "errors.validation.custom" };
    showForm("Ok", "x", {}, { write: rejectingWith(issue) });
    await submitForm();
    await focused("notes");
    fieldInput("title").focus();
    await submitForm();
    await focused("notes");
    expect(document.activeElement).toBe(fieldInput("notes"));
  });

  test("a refusal no field can show scrolls the error banner into view", async () => {
    showForm("Ok", "x", {}, { write: async () => ({ isSuccess: false, error: locked }) });
    await submitForm();
    await expectOnlyBannerScrolledIntoView();
    expect(document.activeElement).toBe(document.body);
  });

  test("a rejected delete brings the banner into view, not a field that is still invalid", async () => {
    showForm("", "x", { onDelete: () => locked });
    await submitForm();
    await waitFor(() => expect(scrolled).toEqual([fieldInput("title")]));
    scrolled.length = 0;
    await press("render-edit-delete");
    await press("render-edit-delete-dialog-confirm");
    await expectOnlyBannerScrolledIntoView();
    expect(scrolled).not.toContain(fieldInput("title"));
  });
});
