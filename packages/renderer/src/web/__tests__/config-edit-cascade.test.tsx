// Where a config value comes from: the levels below its input, and resetting an own value.
import { describe, expect, test } from "bun:test";
import { type ConfigCascadeViewProps, PrimitivesProvider } from "../../primitives.tsx";
import { defaultPrimitives } from "../primitives/index.tsx";
import {
  type ConfigSetup,
  configScreen,
  resetCommand,
  save,
  saveWith,
  setCommand,
  showConfig,
  shownIn,
} from "./_config-edit-stage.tsx";
import { click, inputOf, precedes, screen, typeInto, waitFor, within } from "./test-utils.tsx";

const site = configScreen({ siteName: { type: "text" }, note: { type: "text" } });
const inField = (field: string) => within(screen.getByTestId(`field-${field}`));

// The web view offers no reset for an own value equal to the default, the native view does.
function AlwaysResettable({ onReset, qualifiedKey, screenScope }: ConfigCascadeViewProps) {
  return (
    <button
      type="button"
      data-testid="config-cascade-reset"
      onClick={() => onReset?.(qualifiedKey ?? "", screenScope)}
    />
  );
}
const alwaysResettable: ConfigSetup = {
  frame: (view) => (
    <PrimitivesProvider value={{ ...defaultPrimitives, ConfigCascadeView: AlwaysResettable }}>
      {view}
    </PrimitivesProvider>
  ),
};

describe("the levels below the input", () => {
  test("stand once per field, never in the label; only that row aligns to the top", async () => {
    await showConfig(site, { overridden: { siteName: ["Acme", "Site"] } });
    const cascade = await screen.findByTestId("config-cascade");
    const field = screen.getByTestId("field-siteName");
    expect(field.contains(cascade)).toBe(true);
    expect(precedes(inputOf("siteName"), cascade)).toBe(true);
    expect(field.querySelector("label")?.contains(cascade)).toBe(false);
    expect(screen.queryByTestId("config-source-badge")).toBeNull();
    expect(field.hasAttribute("data-appendix-below")).toBe(true);
    expect(screen.getByTestId("field-note").hasAttribute("data-appendix-below")).toBe(false);
    expect(field.closest('[class*="has-[[data-appendix-below]]:items-start"]')).not.toBeNull();
  });

  test("a value equal to the default says nothing", async () => {
    await showConfig(site, { overridden: { siteName: ["Site", "Site"] } });
    expect(screen.queryByTestId("config-cascade")).toBeNull();
  });

  test("a read-only field shows them without a reset button, an editable one has it", async () => {
    const fields = [{ field: "siteName", readOnly: true }, "note"];
    const layout = { sections: [{ title: "Basics", fields }] };
    await showConfig(
      { ...site, layout },
      { overridden: { siteName: ["Pro", "Free"], note: ["Hi", "x"] } },
    );
    await waitFor(() => inField("note").getByTestId("config-cascade-reset"));
    inField("siteName").getByTestId("config-cascade");
    expect(inField("siteName").queryByTestId("config-cascade-reset")).toBeNull();
  });
});

describe("own values in a settings-list", () => {
  const layoutField = { type: "select", options: ["minimal", "centered", "wide"] } as const;
  const listed = configScreen(
    { siteName: { type: "text" }, layout: layoutField },
    {
      layout: {
        variant: "settings-list",
        sections: [{ title: "Basics", fields: ["siteName", "layout"] }],
      },
    },
  );
  const show = (siteName: readonly [string, string], setup: ConfigSetup = {}) =>
    showConfig(listed, { overridden: { siteName }, ...setup });
  const reset = async () => click(await screen.findByTestId("config-cascade-reset"));

  test("text and select show the own value while the levels stay closed", async () => {
    await showConfig(listed, {
      overridden: { siteName: ["Acme", "Site"], layout: ["wide", "centered"] },
    });
    await waitFor(() => inField("siteName").getByTestId("config-cascade"));
    expect(shownIn("siteName")).toBe("Acme");
    expect(inField("layout").getByRole("radio", { checked: true }).textContent).toBe("wide");
  });

  test("a reset shows the inherited value, only Save sends it", async () => {
    const { saves, dispatcher } = await show(["Acme", "Site"]);
    const button = await screen.findByTestId("config-cascade-reset");
    expect(button.textContent).toBe("Reset to default");
    expect(inField("siteName").getByRole("button", { name: "Reset to default" })).toBe(button);
    await click(button);
    await waitFor(() => expect(shownIn("siteName")).toBe("Site"));
    expect(dispatcher.sent).toEqual([]);
    await save();
    await waitFor(() => expect(saves).toEqual([[resetCommand("siteName")]]));
    expect(dispatcher.sent).toEqual([resetCommand("siteName")]);
  });

  test("typing after a reset saves the typed value instead", async () => {
    const { saves } = await show(["Acme", "Site"]);
    await reset();
    await waitFor(() => expect(shownIn("siteName")).toBe("Site"));
    await saveWith("siteName", "Beta");
    await waitFor(() => expect(saves).toEqual([[setCommand("siteName", "Beta")]]));
  });

  test("a discarded reset is forgotten, typing the inherited value saves it as own", async () => {
    const { saves } = await show(["Acme", "Site"]);
    await reset();
    await waitFor(() => expect(shownIn("siteName")).toBe("Site"));
    await click(screen.getByTestId("render-edit-discard"));
    await waitFor(() => expect(shownIn("siteName")).toBe("Acme"));
    typeInto("siteName", "");
    await saveWith("siteName", "Site");
    await waitFor(() => expect(saves).toEqual([[setCommand("siteName", "Site")]]));
  });

  test("an own value equal to the inherited one is removed at once, without Save", async () => {
    const { saves, dispatcher } = await show(["Site", "Site"], alwaysResettable);
    await reset();
    await waitFor(() => expect(dispatcher.sent).toEqual([resetCommand("siteName")]));
    expect(saves).toEqual([]);
  });

  test("a refused immediate reset shows the error and reloads nothing", async () => {
    const i18nKey = "errors.access.denied";
    const error = { code: "access_denied", httpStatus: 403, i18nKey, message: "denied" };
    const { dispatcher, asked } = await show(["Site", "Site"], {
      ...alwaysResettable,
      write: async () => ({ isSuccess: false, error }),
    });
    await reset();
    const banner = await screen.findByTestId("render-edit-form-error");
    expect(banner.textContent).toContain("You don't have permission to do this.");
    expect(dispatcher.sent).toHaveLength(1);
    // Only the read at render: a reload after the click would have landed by now.
    expect(asked("config:query:cascade")).toBe(1);
  });
});
