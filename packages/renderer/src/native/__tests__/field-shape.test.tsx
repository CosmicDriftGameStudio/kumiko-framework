import { afterEach, describe, expect, test } from "bun:test";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { NativeField } = await import("../field.tsx");
const { NativeInput } = await import("../input.tsx");

afterEach(cleanup);

const noop = (): void => {};

describe("NativeField as a grouped row", () => {
  test("a required empty line shows the required placeholder and no star", () => {
    render(
      <NativeField id="title" label="Titel" required>
        <NativeInput kind="text" id="title" name="title" value="" onChange={noop} />
      </NativeField>,
    );
    expect(screen.getByRole("textbox", { name: "Titel" }).getAttribute("placeholder")).toBe(
      "Required",
    );
    expect(screen.queryByText("*")).toBeNull();
  });

  test("an optional empty line shows no placeholder", () => {
    render(
      <NativeField id="note" label="Notiz">
        <NativeInput kind="text" id="note" name="note" value="" onChange={noop} />
      </NativeField>,
    );
    expect(screen.getByRole("textbox", { name: "Notiz" }).getAttribute("placeholder")).toBeNull();
  });

  test("a multi-line input carries the field name as its placeholder and has no name row", () => {
    render(
      <NativeField id="body" label="Beschreibung" required>
        <NativeInput kind="textarea" id="body" name="body" value="" onChange={noop} />
      </NativeField>,
    );
    expect(screen.getByRole("textbox", { name: "Beschreibung" }).getAttribute("placeholder")).toBe(
      "Beschreibung",
    );
    expect(screen.queryAllByText("Beschreibung")).toHaveLength(0);
  });

  test("the description and the error stand under the group", () => {
    render(
      <NativeField
        id="title"
        label="Titel"
        description="Wird öffentlich gezeigt."
        issues={[{ path: "title", code: "required", i18nKey: "kumiko.validation.required" }]}
      >
        <NativeInput kind="text" id="title" name="title" value="" onChange={noop} />
      </NativeField>,
    );
    screen.getByText("Wird öffentlich gezeigt.");
    screen.getByRole("alert");
  });

  test("a locked choice with a value reads as one line, name and value, without chevron", () => {
    render(
      <NativeField id="incident" label="Vorfall">
        <NativeInput
          kind="select"
          id="incident"
          name="incident"
          options={[{ value: "1", label: "Sluggish API" }]}
          value="1"
          onChange={noop}
          disabled
        />
      </NativeField>,
    );
    const row = screen.getByRole("combobox", { name: "Vorfall" });
    expect(row.textContent).toBe("Vorfall: Sluggish API");
  });
});
