import { describe, expect, mock, test } from "bun:test";
import { translationValueOtherText } from "@cosmicdrift/kumiko-framework/ui-types";
import { fireEvent, screen } from "@testing-library/react";
import * as z from "zod";
import { stubDispatcher } from "../../__tests__/stub-dispatcher.ts";
import { buildFormSchema } from "../../app/form-schema.ts";
import type { DispatcherError, SubmitResult } from "../../headless/index.ts";
import { kumikoDefaultTranslations } from "../../i18n-defaults.ts";
import {
  type EditSetup,
  formError,
  input,
  itemScreen,
  saveButton,
  settle,
  showEdit,
  textField,
} from "./_render-edit-stage.tsx";

const succeed = async (): Promise<SubmitResult<unknown>> => ({
  validationBlocked: false,
  isSuccess: true,
  data: {},
});
const failWith = (error: DispatcherError) => async (): Promise<SubmitResult<unknown>> => ({
  validationBlocked: false,
  isSuccess: false,
  error,
});
const conflict: DispatcherError = {
  code: "conflict",
  httpStatus: 409,
  i18nKey: "errors.conflict",
  message: "conflict",
};
const REQUIRED = "kumiko.errors.required";

const typeName = (value: string) => fireEvent.change(input("name"), { target: { value } });
const save = () => settle(() => fireEvent.click(saveButton()));
const nameIssues = () => screen.queryAllByTestId("field-kumiko-edit-name-issue");
const errorText = () => screen.getByTestId("render-edit-form-error-key").textContent;

/** Types a name and saves; returns the results the caller is told. */
async function saveName(setup: EditSetup, name = "Ada") {
  const results: SubmitResult<unknown>[] = [];
  showEdit({ onSubmit: (result) => results.push(result), ...setup });
  typeName(name);
  await save();
  return results;
}

describe("the result of a save", () => {
  test("a success is reported to the caller", async () => {
    expect(await saveName({ customSubmit: succeed })).toEqual([await succeed()]);
  });

  test("a failure is reported and shown in the banner", async () => {
    const customSubmit = mock(failWith(conflict));
    const results = await saveName({ customSubmit });
    expect(results).toEqual([{ validationBlocked: false, isSuccess: false, error: conflict }]);
    expect(customSubmit).toHaveBeenCalledTimes(1);
    expect(formError()).not.toBeNull();
    expect(errorText()).not.toBe("");
  });

  const generic = kumikoDefaultTranslations["en"]?.["errors.unprocessable"] ?? "missing";

  test.each([
    ["a known", "items.name_taken", "This name is already taken."],
    ["an unknown", "items.other", translationValueOtherText(generic)],
  ])("the banner shows the text of %s unprocessable reason", async (_name, reason, text) => {
    const message = `unprocessable: ${reason}`;
    const i18nKey = "errors.unprocessable";
    const error = { code: "unprocessable", httpStatus: 422, i18nKey, message, details: { reason } };
    const translations = { "items.name_taken": "This name is already taken." };
    await saveName({ customSubmit: failWith(error), translations });
    expect(errorText()).toBe(text);
  });
});

describe("the save button", () => {
  test("is disabled until something changed", () => {
    showEdit();
    expect(saveButton().disabled).toBe(true);
    typeName("X");
    expect(saveButton().disabled).toBe(false);
  });

  // A secretMint step without input can never become dirty.
  test("is enabled in a form without fields", () => {
    showEdit({ screen: itemScreen([]), entity: { name: "empty", fields: {} } });
    expect(saveButton().disabled).toBe(false);
  });
});

describe("a cleared required field blocks the save with one message", () => {
  // A text default replaces only undefined on the server, never a cleared "".
  const entityWith = (extra: object) => ({
    name: "item",
    fields: { name: { ...textField, required: true, ...extra } },
  });
  const derived = buildFormSchema(entityWith({}), itemScreen(), "update");

  test.each<[string, z.ZodType | undefined, object]>([
    ["without a schema of the caller", undefined, {}],
    ["with a schema that does not mention the field", z.object({}).passthrough(), {}],
    ["with the schema derived from the fields", derived, {}],
    ["with a length rule for the same field", z.object({ name: z.string().min(1) }), {}],
    ["with a failing schema, both apply", z.object({ items: z.array(z.unknown()).min(1) }), {}],
    ["in create mode with a default", undefined, { default: "accrual" }],
  ])("%s", async (_name, schema, extra) => {
    const customSubmit = mock(succeed);
    const entity = entityWith(extra);
    const results = await saveName({ entity, initial: { name: "seed" }, schema, customSubmit }, "");
    expect(results).toEqual([{ validationBlocked: true, isSuccess: false }]);
    expect(customSubmit).not.toHaveBeenCalled();
    expect(nameIssues().map((issue) => issue.textContent)).toEqual(["kumiko.validation.required"]);
  });
});

describe("a custom action", () => {
  test("runs on click", async () => {
    const onPress = mock();
    showEdit({ actions: [{ id: "ping", label: "Ping", onPress }] });
    await settle(() => fireEvent.click(screen.getByTestId("render-edit-action-ping")));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  test("shows its failure in the action banner", async () => {
    const onPress = () => Promise.reject(new Error("action exploded"));
    showEdit({ actions: [{ id: "boom", label: "Boom", onPress }] });
    await settle(() => fireEvent.click(screen.getByTestId("render-edit-action-boom")));
    const banner = screen.getByTestId("render-edit-action-error");
    expect(banner.textContent).toContain("action exploded");
  });
});

describe("writeCommand", () => {
  const writeCommand = "items:write:item:update";
  const failing = (error: DispatcherError) =>
    stubDispatcher({ write: () => ({ isSuccess: false, error }) }).dispatcher;

  test("dispatches the values and reports the success", async () => {
    const { dispatcher, writes } = stubDispatcher();
    const results = await saveName({ writeCommand, dispatcher });
    expect(results).toMatchObject([{ isSuccess: true }]);
    expect(writes).toMatchObject([{ type: writeCommand, payload: { name: "Ada" } }]);
    expect(writes).toHaveLength(1);
  });

  test("a failure without field issues shows the banner", async () => {
    const results = await saveName({ writeCommand, dispatcher: failing(conflict) });
    expect(results).toMatchObject([{ isSuccess: false }]);
    expect(formError()).not.toBeNull();
  });

  test("a failure with field issues shows them at the field only", async () => {
    const fields = [{ path: "name", code: "too_small", i18nKey: REQUIRED }];
    const invalid = { ...conflict, code: "validation_failed", details: { fields } };
    await saveName({ writeCommand, dispatcher: failing(invalid) });
    expect(nameIssues()).toHaveLength(1);
    expect(formError()).toBeNull();
  });
});

// `version` has no field of its own, so the banner stays next to the field error.
test.each([
  ["typing clears the field error and the banner", "validation_failed", "Adal", 0, false],
  ["without typing both stay", "validation_failed", undefined, 1, true],
  ["a version conflict keeps the banner", "version_conflict", "Adal", 0, true],
])("after a failed save: %s", async (_name, code, typed, issues, hasBanner) => {
  const fields = ["name", "version"].map((path) => ({ path, code: "custom", i18nKey: REQUIRED }));
  await saveName({ customSubmit: failWith({ ...conflict, code, details: { fields } }) });
  expect(formError()).not.toBeNull();
  expect(nameIssues()).toHaveLength(1);
  await settle(() => typed && typeName(typed));
  expect(nameIssues()).toHaveLength(issues);
  expect(formError() !== null).toBe(hasBanner);
});
