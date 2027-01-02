// What a read-only field shows: contact links, formats, structured values and plain text per type.

import { describe, expect, test } from "bun:test";
import { render, screen } from "@testing-library/react";
import { ColumnRenderersProvider } from "../../app/column-renderers.tsx";
import { type EditFieldViewModel, EMPTY_VALUE_PLACEHOLDER } from "../../headless/index.ts";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import { PrimitivesProvider } from "../../primitives.tsx";
import { createMockDispatcher, createStubPrimitives } from "../../testing.ts";
import { FieldRendererOutput, readOnlyDisplayText } from "../render-field-read-only.tsx";
import {
  type FieldOverrides,
  type FieldSetup,
  showField,
  viewField,
} from "./_render-field-stage.tsx";

const showReadOnly = (field: FieldOverrides, setup: FieldSetup = {}) =>
  showField(viewField({ readOnly: true, ...field }), setup);

/** The text of a field in a detail view, where values are not drawn as disabled inputs. */
const textOf = (field: FieldOverrides, locale = "en-US") =>
  showReadOnly(field, { locale, valueDisplay: "text" }).texts.find(
    (text) => text.testId === "field-value-title",
  )?.children;

describe("read-only contact formats", () => {
  test.each<[string, FieldOverrides, string]>([
    ["email", { format: "email", value: "ada@example.com" }, "mailto:ada@example.com"],
    [
      "a phone number keeps digits and a leading plus only",
      { format: "phone", value: "+49 (30) 123-45" },
      "tel:+493012345",
    ],
    ["a phone number without plus", { format: "phone", value: "030 / 123" }, "tel:030123"],
  ])("%s is an underlined link with the value as text", (_name, field, href) => {
    const [link] = showReadOnly(field, { valueDisplay: "text" }).links;
    expect(link).toMatchObject({ href, children: field.value });
    expect(link?.className).toContain("underline");
  });

  test.each<[string, FieldOverrides, string]>([
    ["an empty email", { format: "email", value: "" }, EMPTY_VALUE_PLACEHOLDER],
    ["a url", { format: "url", value: "https://example.com" }, "https://example.com"],
    ["a phone value without digits", { format: "phone", value: "n/a" }, "n/a"],
  ])("%s stays plain text", (_name, field, text) => {
    const shown = showReadOnly(field, { valueDisplay: "text" });
    expect(shown.links).toEqual([]);
    expect(shown.texts.at(-1)?.children).toBe(text);
  });
});

test("a select fed by a query shows the label of its value, not the stored id", async () => {
  const dispatcher = createMockDispatcher({
    query: async () => ({
      isSuccess: true,
      data: { rows: [{ value: "id-1", label: "Deploy bot" }] },
    }),
  });
  showReadOnly(
    {
      type: "select",
      value: "id-1",
      selectOptionsQuery: { query: "shop:query:bots", payload: {} },
    },
    { valueDisplay: "text", dispatcher },
  );
  await screen.findByText("Deploy bot");
  expect(screen.queryByText("id-1")).toBeNull();
});

describe("read-only text per field type", () => {
  const day = { type: "date", value: "2024-03-05" };
  const noon = { type: "timestamp", value: "2024-03-05T12:00:00Z" };
  const optionLabels = { a: "Alpha", b: "Beta" };
  const secret = { format: "password", value: "s3cr3t" } as const;

  test.each<[string, FieldOverrides, string, string]>([
    ["a number, en-US", { type: "number", value: 2021 }, "en-US", "2,021"],
    ["a number, de-DE", { type: "number", value: 2021 }, "de-DE", "2.021"],
    ["no grouping, en-US", { type: "number", value: 2021, grouping: false }, "en-US", "2021"],
    ["no grouping, de-DE", { type: "number", value: 2021, grouping: false }, "de-DE", "2021"],
    ["a select option", { type: "select", value: "a", optionLabels }, "en-US", "Alpha"],
    ["an unknown option", { type: "select", value: "zzz", optionLabels }, "en-US", "zzz"],
    [
      "several options",
      { type: "multiSelect", value: ["a", "b"], optionLabels },
      "en-US",
      "Alpha, Beta",
    ],
    ["no options", { type: "multiSelect", value: [] }, "en-US", EMPTY_VALUE_PLACEHOLDER],
    ["plain text", { value: "plain" }, "en-US", "plain"],
    ["a password as a fixed mask", secret, "en-US", "••••••••"],
    ["an empty password", { ...secret, value: "" }, "en-US", "—"],
  ])("%s", (_name, field, locale, text) => {
    expect(textOf(field, locale)).toBe(text);
  });

  test.each([day, noon])("dateLocale wins over the app locale: %o", (field) => {
    const german = textOf({ ...field, dateLocale: "de-DE" });
    expect(german).not.toBe(textOf(field));
  });

  test("prefix and suffix stay beside the value, an empty value shows neither", () => {
    const address = { prefix: "https://", suffix: { field: "domain" } } as const;
    const shown = (field: FieldOverrides) =>
      showReadOnly(field, { valueDisplay: "text", row: { domain: ".example.org" } }).texts.find(
        (text) => text.testId === "field-value-title",
      )?.children;
    expect(shown({ ...address, value: "acme" })).toBe("https://acme.example.org");
    expect(shown({ ...address, value: "" })).toBe(EMPTY_VALUE_PLACEHOLDER);
    expect(shown({ type: "number", suffix: "days", value: 3 })).toBe("3 days");
  });

  test("a German date is written with a leading zero", () => {
    expect(textOf({ ...day, dateLocale: "de-DE" })).toContain("05");
  });

  test("a locatedTimestamp prefers utc over at, an empty one shows the placeholder", () => {
    const at = { at: "2024-03-05T12:00:00", tz: "Europe/Berlin", utc: "2024-03-05T11:00:00Z" };
    expect(textOf({ type: "locatedTimestamp", value: at })).toBe(
      textOf({ type: "timestamp", value: at.utc }),
    );
    const empty = { type: "locatedTimestamp", value: { at: "", tz: "UTC" } };
    expect(textOf(empty)).toBe(EMPTY_VALUE_PLACEHOLDER);
  });

  test.each([
    ["de", "text", true, "Ja"],
    ["de", "text", false, "Nein"],
    ["en", "text", true, "Yes"],
    ["en", "text", false, "No"],
    ["en", "boolean", true, "Yes"],
    ["en", "boolean", false, "No"],
  ])("in %s a boolean in a %s field: %s reads %s", (locale, type, value, text) => {
    const words: Record<string, string> =
      locale === "de"
        ? { "kumiko.boolean.yes": "Ja", "kumiko.boolean.no": "Nein" }
        : { "kumiko.boolean.yes": "Yes", "kumiko.boolean.no": "No" };
    const translate = (key: string) => words[key] ?? key;
    expect(readOnlyDisplayText(viewField({ type, value }), locale, translate)).toBe(text);
  });
});

describe("a declared format", () => {
  const statusKey = "contact:entity:contact:field:status:option:";
  const status = { format: "enumOption", keyPrefix: statusKey } as const;
  const translations = {
    de: { [`${statusKey}active`]: "Aktiv" },
    en: { [`${statusKey}active`]: "Active" },
  };
  const area = { format: "unit", unit: "m2" } as const;

  test.each<[string, EditFieldViewModel["renderer"], unknown, string, string]>([
    ["enumOption in de", status, "active", "de", "Aktiv"],
    ["enumOption in en", status, "active", "en", "Active"],
    ["enumOption without a label keeps the raw value", status, "archived", "de", "archived"],
    ["enumOption without a value", status, null, "de", "—"],
    ["m² under de-DE", area, 58, "de-DE", "58 m²"],
    ["m² under en-US", area, 58.5, "en-US", "58.5 m²"],
    ["a unit Intl knows", { format: "unit", unit: "km" }, 3, "en-US", "3 km"],
    ["its own locale wins", { ...area, locale: "de-DE" }, 58, "en-US", "58 m²"],
    ["a number under de-DE", { format: "number" }, 1234.5, "de-DE", "1.234,5"],
    [
      "an undefined locale still takes the app locale",
      { format: "number", locale: undefined },
      1234.5,
      "de-DE",
      "1.234,5",
    ],
  ])("%s", (_name, renderer, value, locale, text) => {
    const { texts } = showReadOnly({ renderer, value }, { locale, translations });
    expect(texts.at(-1)?.children).toBe(text);
  });
});

// JsonView gets the raw value; a flat string is only the fallback where no JsonView exists.
describe("structured values reach JsonView unchanged", () => {
  const circular: Record<string, unknown> = { name: "job-1" };
  circular["self"] = circular;
  const nested = { user: { id: 1, roles: ["admin", "billing"] } };

  test.each<[string, unknown, EditFieldViewModel["renderer"]]>([
    ["format json", nested, { format: "json" }],
    ["format json with a circular value", circular, { format: "json" }],
    ["a jsonb field without a renderer, inside its banner", nested, undefined],
  ])("%s", (_name, value, renderer) => {
    const shown = showReadOnly({ type: "jsonb", value, renderer });
    expect(shown.jsonViews.at(-1)?.value).toBe(value);
    expect(shown.texts).toEqual([]);
  });

  test("the declared indent is passed on", () => {
    const renderer = { format: "json", indent: 4 } as const;
    const { jsonViews } = showReadOnly({ type: "jsonb", value: { a: 1 }, renderer });
    expect(jsonViews.at(-1)?.indent).toBe(4);
  });
});

const SourceCell = () => <span data-testid="source-cell">cell</span>;
const nativePrimitives = createStubPrimitives({
  Text: ({ children, testId }) => <span data-testid={testId}>{children}</span>,
  FileValueList: ({ fileIds }) => <div data-testid="file-line">{fileIds.join(",")}</div>,
});

// The phone registers no React cells, so it takes the native format; the web keeps its cell.
describe("a renderer with a React cell and a native format", () => {
  const cell = { react: { __component: "source-file-link" } };
  const withNativeFormat = { ...cell, native: { format: "file" } } as const;

  test.each([
    ["without the cell registered it draws the file line", withNativeFormat, false, "file-line"],
    ["with the cell registered the cell stays in charge", withNativeFormat, true, "source-cell"],
    ["only the React cell named: the plain value", cell, false, "field-value-fileRefId"],
  ])("%s", (_name, renderer, isRegistered, drawn) => {
    render(
      <LocaleProvider resolver={createStaticLocaleResolver()}>
        <PrimitivesProvider value={nativePrimitives}>
          <ColumnRenderersProvider value={isRegistered ? { "source-file-link": SourceCell } : {}}>
            <FieldRendererOutput
              field={viewField({ field: "fileRefId", value: "file-1", readOnly: true })}
              renderer={renderer}
              appLocale="en-US"
            />
          </ColumnRenderersProvider>
        </PrimitivesProvider>
      </LocaleProvider>,
    );
    const all = ["file-line", "source-cell", "field-value-fileRefId"];
    expect(all.filter((testId) => screen.queryByTestId(testId) !== null)).toEqual([drawn]);
    expect(screen.getByTestId(drawn).textContent).toBe(isRegistered ? "cell" : "file-1");
  });
});

const marked: (boolean | undefined)[] = [];
function MarkProbe({ required }: { readonly required?: boolean }) {
  marked.push(required);
  return null;
}

test("a required field nobody can change is not marked as required", () => {
  showField(viewField({ required: true }), { primitives: { Field: MarkProbe } });
  showReadOnly({ required: true }, { primitives: { Field: MarkProbe } });
  expect(marked).toEqual([true, false]);
});
