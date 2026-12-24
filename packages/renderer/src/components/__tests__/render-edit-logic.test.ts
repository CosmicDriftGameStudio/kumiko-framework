import { describe, expect, test } from "bun:test";
import type {
  DispatcherError,
  EditFieldViewModel,
  EditSectionViewModel,
  SubmitResult,
} from "../../headless/index.ts";
import {
  filterEditSections,
  findFirstErroringSectionIndex,
  hasEditableSection,
  hasIssueWithoutRenderedField,
  isDispatcherRejection,
  resolveExtensionEntityId,
  shouldNotifyCaller,
} from "../render-edit-logic.ts";

const error: DispatcherError = {
  code: "internal_error",
  httpStatus: 500,
  i18nKey: "kumiko.errors.internal",
  message: "boom",
};

const editField = (field: string, state?: "readOnly" | "hidden"): EditFieldViewModel => ({
  field,
  label: field,
  type: "text",
  value: "",
  visible: state !== "hidden",
  readOnly: state === "readOnly",
  required: false,
});

/** A fields section; a name is an editable field. */
const section = (...fields: (string | EditFieldViewModel)[]) => ({
  kind: "fields" as const,
  columns: 1,
  visible: true,
  fields: fields.map((field) => (typeof field === "string" ? editField(field) : field)),
});

const extensionSection: EditSectionViewModel = {
  kind: "extension",
  title: "Custom",
  component: {},
  contributesToFormSubmit: false,
};

// Mount and save resolve the same id: a section mounted against the existing row but saved to null
// lost its data silently.
test.each([
  ["the prop wins over the row id", "entity-42", "row-7", "entity-42"],
  ["without a prop the row id counts", undefined, "row-42", "row-42"],
  ["create mode has neither", undefined, null, null],
  ["a null prop forces null", null, "row-42", null],
])("resolveExtensionEntityId: %s", (_name, prop, rowId, expected) => {
  expect(resolveExtensionEntityId(prop, rowId)).toBe(expected);
});

// Only a saved record whose extensions failed stays silent: the caller would navigate away and take
// the extension error with it.
test.each<[string, SubmitResult<unknown>, boolean, boolean]>([
  [
    "saved, extensions failed",
    { validationBlocked: false, isSuccess: true, data: {} },
    false,
    false,
  ],
  ["saved with extensions", { validationBlocked: false, isSuccess: true, data: {} }, true, true],
  ["write failed", { validationBlocked: false, isSuccess: false, error }, true, true],
  ["write failed (flag off)", { validationBlocked: false, isSuccess: false, error }, false, true],
  ["validation blocked", { validationBlocked: true, isSuccess: false }, true, true],
])("shouldNotifyCaller: %s", (_name, result, extensionsPersisted, expected) => {
  expect(shouldNotifyCaller(result, extensionsPersisted)).toBe(expected);
});

// Without an editable field there is no Save button at all, a disabled one reads as broken.
test.each<[string, EditSectionViewModel[], boolean]>([
  [
    "only read-only fields",
    [section(editField("a", "readOnly"), editField("b", "readOnly"))],
    false,
  ],
  ["one editable field", [section(editField("a", "readOnly"), "b")], true],
  [
    "an editable field in a later section",
    [section(editField("a", "readOnly")), section("b")],
    true,
  ],
  ["an extension", [extensionSection], false],
  [
    "an extension that joins the form submit",
    [{ ...extensionSection, contributesToFormSubmit: true }],
    true,
  ],
  ["no sections", [], false],
  // It has a submit button of its own.
  [
    "a writeForm section",
    [{ kind: "writeForm", columns: 1, handler: "orders:write:add", fields: [editField("a")] }],
    false,
  ],
  ["a hidden section", [{ ...section("a"), visible: false }], false],
  ["a hidden field", [section(editField("a", "hidden"))], false],
  [
    "a hidden editable field next to a read-only one",
    [section(editField("a", "readOnly"), editField("b", "hidden"))],
    false,
  ],
])("hasEditableSection: %s", (_name, sections, expected) => {
  expect(hasEditableSection(sections)).toBe(expected);
});

describe("filterEditSections", () => {
  test("without a filter returns the same array", () => {
    const sections = [section("a", "b")];
    expect(filterEditSections(sections, undefined)).toBe(sections);
  });

  test.each<[string, EditSectionViewModel[], string[], EditSectionViewModel[]]>([
    ["keeps the named fields", [section("a", "b", "c")], ["a", "c"], [section("a", "c")]],
    ["drops a section left empty", [section("a", "b"), section("c")], ["c"], [section("c")]],
    ["keeps every extension", [extensionSection, section("a")], ["zzz"], [extensionSection]],
  ])("%s", (_name, sections, filter, expected) => {
    expect(filterEditSections(sections, filter)).toEqual(expected);
  });
});

// The banner is the only place for an issue no field shows.
test.each<[string, string[], EditSectionViewModel, string[] | undefined, boolean]>([
  ["a rendered field", ["title"], section("title", "body"), undefined, false],
  ["a nested path of a rendered field", ["tasks.2.title"], section("tasks"), undefined, false],
  ["version", ["version"], section("title"), undefined, true],
  ["(root)", ["(root)"], section("title"), undefined, true],
  ["a hidden field", ["b"], section("a", editField("b", "hidden")), undefined, true],
  ["one with and one without a field", ["title", "version"], section("title"), undefined, true],
  ["no issue", [], section("title"), undefined, true],
  ["a derived total next to a shown issue", ["lines", "vat"], section("lines"), ["vat"], false],
  ["a derived total alone", ["vat"], section("lines"), ["vat"], true],
])("hasIssueWithoutRenderedField: %s", (_name, paths, shown, derived, expected) => {
  const derivedFields = derived && new Set(derived);
  expect(hasIssueWithoutRenderedField(paths, [shown], derivedFields)).toBe(expected);
});

test.each<[string, EditSectionViewModel[], string[], number | undefined]>([
  [
    "skips a hidden field",
    [section(editField("b", "hidden")), section("count")],
    ["b", "count"],
    1,
  ],
  ["skips a hidden section", [{ ...section("a"), visible: false }, section("a")], ["a"], 1],
  ["finds a nested path by its first segment", [section("tasks")], ["tasks.2.title"], 0],
  ["undefined without a shown error", [section(editField("b", "hidden"))], ["b"], undefined],
])("findFirstErroringSectionIndex: %s", (_name, sections, paths, expected) => {
  expect(findFirstErroringSectionIndex(sections, paths)).toBe(expected);
});

test.each([
  [error, true],
  [true, false],
  [{ isSuccess: true }, false],
  [null, false],
  [undefined, false],
  ["x", false],
])("isDispatcherRejection(%p) is %p", (value, expected) => {
  expect(isDispatcherRejection(value)).toBe(expected);
});
