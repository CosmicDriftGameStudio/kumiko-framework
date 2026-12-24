// What a form field offers beside its input: prefix and suffix, a button that fills it from a
// query, AI chips and value chips.

import { describe, expect, mock, test } from "bun:test";
import type { EditFieldSpec } from "@cosmicdrift/kumiko-framework/ui-types";
import userEvent from "@testing-library/user-event";
import { failure } from "./_action-form-stage.tsx";
import {
  type EditProps,
  editScreen,
  entityWith,
  fieldInput,
  mount,
  section,
} from "./_render-edit-stage.tsx";
import { click, createMockDispatcher, screen, waitFor } from "./test-utils.tsx";

const boom = failure("boom");
type Result = typeof boom | { readonly isSuccess: true; readonly data: unknown };
type QueryResult = Result | (() => Promise<Result>);
const answer = (data: unknown): Result => ({ isSuccess: true, data });

type FormSetup = EditProps & {
  readonly types: Readonly<Record<string, string>>;
  readonly shown: readonly EditFieldSpec[];
  /** Answers the queries of the form in order, the last one also every later query. */
  readonly results?: readonly QueryResult[];
};

function showFields({ types, shown, results = [answer({})], ...props }: FormSetup) {
  const asked: { type: string; payload: unknown }[] = [];
  const dispatcher = createMockDispatcher({
    query: async (type, payload) => {
      asked.push({ type, payload });
      const next = results[Math.min(asked.length, results.length) - 1] ?? boom;
      return typeof next === "function" ? next() : next;
    },
  });
  const entityFields = Object.entries(types).map(([name, type]) => [name, { type }]);
  const { sent } = mount(
    {
      entity: entityWith(Object.fromEntries(entityFields)),
      screen: editScreen({ sections: [section("Form", ...shown)] }),
      ...props,
    },
    { dispatcher },
  );
  return { asked, sent };
}

const fillButton = (field: string) => screen.getByTestId<HTMLButtonElement>(`field-fill-${field}`);
const fill = (field: string) => click(fillButton(field));
const fillError = (field: string) => screen.findByTestId(`field-fill-error-${field}`);
const submit = () => click(screen.getByTestId("render-edit-submit"));

describe("field prefix, suffix and fillAction", () => {
  const showSite = (props: Partial<FormSetup> = {}) =>
    showFields({
      types: { baseDomain: "text", slug: "text", seats: "number", weight: "number" },
      shown: [
        { field: "baseDomain", visible: false },
        {
          field: "slug",
          readOnly: true,
          prefix: "https://",
          suffix: { field: "baseDomain" },
          fillAction: {
            label: "Roll a name",
            query: "demo:query:suggest-slug",
            field: "suggestion",
            params: { pick: ["seats"] },
          },
        },
        { field: "seats", suffix: "seats" },
        {
          field: "weight",
          fillAction: { label: "Suggest weight", query: "demo:query:suggest-weight", field: "kg" },
        },
      ],
      initial: { baseDomain: "example.org", slug: "", seats: 3 },
      ...props,
    });

  test("a string prefix, a suffix read from another field and a string suffix", () => {
    showSite();
    expect(screen.getByTestId("input-prefix-slug").textContent).toBe("https://");
    expect(screen.getByTestId("input-suffix-slug").textContent).toBe("example.org");
    // A number field draws its suffix inside the field, right behind the number.
    expect(screen.queryByTestId("input-suffix-seats")).toBeNull();
    expect(screen.getByTestId("field-seats").textContent).toContain("seats");
    expect(screen.queryByTestId("input-prefix-seats")).toBeNull();
  });

  test("a suffix from another field renders nothing while that field is empty", () => {
    showSite({ initial: { baseDomain: "", slug: "" } });
    expect(screen.queryByTestId("input-suffix-slug")).toBeNull();
  });

  test("the button queries with the picked values, fills a readOnly field and submits it", async () => {
    const onDirtyChange = mock((_dirty: boolean) => {});
    const { asked, sent } = showSite({
      results: [answer({ suggestion: "quiet-fox" })],
      onDirtyChange,
    });
    expect(fieldInput("slug").disabled).toBe(true);
    expect(onDirtyChange).not.toHaveBeenCalledWith(true);

    await fill("slug");
    await waitFor(() => expect(fieldInput("slug").value).toBe("quiet-fox"));
    expect(asked).toEqual([{ type: "demo:query:suggest-slug", payload: { seats: 3 } }]);
    expect(onDirtyChange).toHaveBeenCalledWith(true);
    await submit();
    expect(sent.map(({ payload }) => payload)).toEqual([
      expect.objectContaining({ slug: "quiet-fox" }),
    ]);
  });

  test.each([
    ["a failed query", "slug", boom],
    ["a result that is no string or number", "slug", answer({ suggestion: { a: 1 } })],
    ["a text for a numeric field", "weight", answer({ kg: "heavy" })],
  ])("%s shows an error and leaves the value alone", async (_name, field, result) => {
    showSite({ results: [result] });
    await fill(field);
    await fillError(field);
    expect(fieldInput(field).value).toBe("");
  });

  test("the button is inert while the query runs and a later success clears the error", async () => {
    const pending = Promise.withResolvers<Result>();
    showSite({ results: [boom, () => pending.promise] });
    await fill("slug");
    await fillError("slug");

    await fill("slug");
    await waitFor(() => expect(fillButton("slug").disabled).toBe(true));
    pending.resolve(answer({ suggestion: "calm-owl" }));
    await waitFor(() => expect(fieldInput("slug").value).toBe("calm-owl"));
    expect(fillButton("slug").disabled).toBe(false);
    expect(screen.queryByTestId("field-fill-error-slug")).toBeNull();
  });

  test("a locked form keeps the fill button visible but disabled", () => {
    showSite({ disabled: true });
    expect(fillButton("slug").disabled).toBe(true);
  });
});

describe("fillAction on a date field and fillAction.visible", () => {
  const showCampaign = (...results: Result[]) =>
    showFields({
      types: { mode: "text", startsOn: "date", note: "text" },
      shown: [
        "mode",
        {
          field: "startsOn",
          fillAction: { label: "Suggest start", query: "demo:query:start", field: "date" },
        },
        {
          field: "note",
          fillAction: {
            label: "Suggest note",
            query: "demo:query:note",
            field: "text",
            visible: { field: "mode", eq: "advanced" },
          },
        },
      ],
      initial: { mode: "basic", startsOn: "", note: "" },
      ...(results.length > 0 && { results }),
    });

  test("the date input keeps a minimum width, the button wraps below it", () => {
    showCampaign();
    const addons = screen.getByTestId("field-startsOn").querySelector("[data-slot=input-addons]");
    expect(addons?.className).toContain("flex-wrap");
    const inputSlot = fieldInput("startsOn").closest("div[class*=flex-1]");
    expect(addons?.contains(inputSlot)).toBe(true);
    expect(inputSlot?.className).toContain("min-w-44");
    expect(inputSlot?.className).not.toContain("min-w-0");
  });

  test("writes the ISO date from the query into the field", async () => {
    const { sent } = showCampaign(answer({ date: "2026-03-05" }));
    await fill("startsOn");
    await waitFor(() => expect(fieldInput("startsOn").value).toContain("2026"));
    await submit();
    expect(sent.map(({ payload }) => payload)).toEqual([
      expect.objectContaining({ startsOn: "2026-03-05" }),
    ]);
  });

  test.each([
    ["a non-ISO string", "05.03.2026"],
    ["a number", 20260305],
  ])("a date field counts %s as a failed fill", async (_name, date) => {
    showCampaign(answer({ date }));
    await fill("startsOn");
    await fillError("startsOn");
    expect(fieldInput("startsOn").value).toBe("");
  });

  test("the button is absent until its visible condition holds, the input stays", async () => {
    showCampaign();
    expect(screen.queryByTestId("field-fill-note")).toBeNull();
    expect(fieldInput("note").value).toBe("");
    await userEvent.clear(fieldInput("mode"));
    await userEvent.type(fieldInput("mode"), "advanced");
    expect((await screen.findByTestId("field-fill-note")).textContent).toBe("Suggest note");
  });
});

describe("fillAction error message and facts", () => {
  const showVoucher = (result: Result) =>
    showFields({
      types: { code: "text" },
      shown: [
        {
          field: "code",
          fillAction: {
            label: "Suggest code",
            query: "demo:query:suggest-code",
            field: "code",
            facts: [{ field: "validUntil", label: "demo.fill.validUntil", type: "date" }],
          },
        },
      ],
      initial: { code: "" },
      results: [result],
    });
  const GENERIC = "Could not fetch a suggestion";
  const DATE_FORMAT = "Invalid date, e.g. 2026-10-20.";

  test.each([
    ["errors.validation.invalid_format.date", DATE_FORMAT, GENERIC],
    ["errors.not-in-any-bundle", `${GENERIC}.`, DATE_FORMAT],
  ])("a failure with the message %s shows %p", async (i18nKey, shown, absent) => {
    showVoucher(failure("no suggestion", i18nKey));
    await fill("code");
    const { textContent } = await fillError("code");
    expect(textContent).toContain(shown);
    expect(textContent).not.toContain(absent);
  });

  test("facts appear under the field after a fill and vanish on a manual edit", async () => {
    showVoucher(answer({ code: "SAVE10", validUntil: "2027-03-05" }));
    expect(screen.queryByText("demo.fill.validUntil")).toBeNull();
    await fill("code");

    await screen.findByText("demo.fill.validUntil");
    const field = screen.getByTestId("field-code");
    expect(field.textContent).toContain("2027");
    expect(field.textContent).not.toContain("2027-03-05");
    // The facts grow only this cell, so its row has to align to the top.
    expect(field.querySelector("[data-appendix-below]")).not.toBeNull();

    await userEvent.type(fieldInput("code"), "x");
    await waitFor(() => expect(screen.queryByText("demo.fill.validUntil")).toBeNull());
  });
});

describe("chips on a field", () => {
  const showOffer = (...results: QueryResult[]) =>
    showFields({
      types: {
        note: "longText",
        price: "money",
        seats: "number",
        suggestions: "jsonb",
        priceSuggestions: "jsonb",
      },
      shown: [
        { field: "suggestions", visible: false },
        { field: "priceSuggestions", visible: false },
        {
          field: "note",
          aiAssist: {
            query: "demo:query:draft-note",
            resultField: "message",
            chips: [
              { label: "Shorter", params: { style: "short" } },
              { label: "Warranty", params: { mentionWarranty: true } },
            ],
            prompt: { param: "instruction", placeholder: "Tell the AI" },
          },
        },
        { field: "price", valueChips: { from: "priceSuggestions" } },
        { field: "seats", suffix: "seats", valueChips: { from: "suggestions" } },
      ],
      initial: {
        note: "hi there",
        price: null,
        seats: null,
        suggestions: [3, 5],
        priceSuggestions: [300, 500],
      },
      results,
    });
  const noteText = () => screen.getByTestId("field-note").querySelector("textarea")?.value;
  const aiChip = (index: number) =>
    screen.getByTestId<HTMLButtonElement>(`field-ai-chip-note-${index}`);
  const valueChip = (chip: string) => screen.getByTestId(`field-value-chip-${chip}`);

  test("AI chips stack, a second click takes one out, the prompt adds the instruction", async () => {
    const { asked } = showOffer(answer({ message: "Drafted" }));
    const askedWith = (...payloads: object[]) =>
      waitFor(() =>
        expect(asked).toEqual(
          payloads.map((payload) => ({ type: "demo:query:draft-note", payload })),
        ),
      );
    const short = { style: "short" };
    const warranty = { mentionWarranty: true };

    await click(aiChip(0));
    await askedWith(short);
    await waitFor(() => expect(noteText()).toBe("Drafted"));
    await click(aiChip(1));
    await askedWith(short, { ...short, ...warranty });
    await click(aiChip(0));
    await askedWith(short, { ...short, ...warranty }, warranty);

    await userEvent.type(screen.getByTestId("field-ai-prompt-note"), "friendlier{Enter}");
    const instructed = { ...warranty, instruction: "friendlier" };
    await askedWith(short, { ...short, ...warranty }, warranty, instructed);
  });

  test.each<[string, QueryResult]>([
    ["a failed answer", boom],
    ["a rejected request", () => Promise.reject(new Error("network"))],
  ])("%s shows the AI error, keeps the text and frees the chips", async (_name, result) => {
    showOffer(result);
    await click(aiChip(0));
    await screen.findByTestId("field-ai-error-note");
    expect(aiChip(0).disabled).toBe(false);
    expect(noteText()).toBe("hi there");
  });

  test("a value chip reads like its field, sets it and is pressed with a check", async () => {
    showOffer();
    expect(valueChip("seats-5").textContent).toBe("5 seats");
    await click(valueChip("seats-5"));
    expect(fieldInput("seats").value).toBe("5");

    expect(valueChip("price-300").textContent).toMatch(/^(\$|€)3/);
    expect(valueChip("price-300").getAttribute("aria-pressed")).toBe("false");
    await click(valueChip("price-300"));
    expect(fieldInput("price").value).toMatch(/3/);
    expect(valueChip("price-300").getAttribute("aria-pressed")).toBe("true");
    expect(valueChip("price-300").querySelector("svg")).not.toBeNull();
    expect(valueChip("price-300").textContent).not.toContain("✓");
    expect(valueChip("price-500").getAttribute("aria-pressed")).toBe("false");
  });
});
