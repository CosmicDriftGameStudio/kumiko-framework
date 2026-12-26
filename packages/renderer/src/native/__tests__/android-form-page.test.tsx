import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { previewSlotProps } from "../../app/action-form-preview.tsx";
import { RenderEditActionButton } from "../../components/render-edit-action-button.tsx";
import { PrimitivesProvider } from "../../primitives.tsx";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

mockSafeAreaContext();
await import("../test-setup/react-native-web-alias.ts");
const { Platform } = await import("react-native");
const { SafeAreaInsetsContext } = await import("react-native-safe-area-context");
const { createNativePrimitives } = await import("../primitives.tsx");
const { NativeForm } = await import("../form.tsx");
const { NativeButton } = await import("../button.tsx");
const { NativeSheet } = await import("../sheet.tsx");
const { WindowInsetsContext } = await import("../bottom-bar.tsx");
const { ScreenHeaderContext } = await import("../screen-header.ts");
const { ScreenTitleContext } = await import("../screen-title-context.ts");
const { titleLines } = await import("../title-lines.ts");

const originalOs = Platform.OS;
beforeEach(() => {
  Object.defineProperty(Platform, "OS", { value: "android", configurable: true });
});
afterEach(() => {
  cleanup();
  Object.defineProperty(Platform, "OS", { value: originalOs, configurable: true });
});

const primitives = createNativePrimitives();
const hint = previewSlotProps({ query: "q", placement: "docked" }, () => (
  <span>Two items will be removed</span>
));

function renderForm(form: React.ReactNode) {
  const labels: string[] = [];
  const titles: string[] = [];
  render(
    <PrimitivesProvider value={primitives}>
      <ScreenTitleContext value="Edit">
        <ScreenHeaderContext
          value={{
            setSpec: (spec) => {
              for (const button of spec.buttons ?? []) labels.push(button.label);
            },
            enableLargeTitle: () => {},
            setTitle: (title) => void titles.push(title),
          }}
        >
          {form}
        </ScreenHeaderContext>
      </ScreenTitleContext>
    </PrimitivesProvider>,
  );
  return { labels, titles };
}

const save = (
  <NativeButton type="submit" testId="save">
    Save changes
  </NativeButton>
);

describe("a form on an Android page", () => {
  test("names the save button in the bar shortly and drops the bar title under a large heading", () => {
    const { labels, titles } = renderForm(
      <NativeForm onSubmit={() => {}} actions={save} title="Edit “Mail”">
        <span />
      </NativeForm>,
    );
    expect(labels.at(-1)).toBe("Save");
    expect(titles.at(-1)).toBe("");
  });

  test("keeps the bar title when the form has no heading of its own", () => {
    const { titles } = renderForm(
      <NativeForm onSubmit={() => {}} actions={save}>
        <span />
      </NativeForm>,
    );
    expect(titles).toEqual([]);
  });

  test("shows the docked hint at the top without a field and below the fields with one", () => {
    renderForm(<NativeForm onSubmit={() => {}}>{hint.belowSections?.({})}</NativeForm>);
    expect(screen.queryByTestId("form-dock")).toBeNull();
    screen.getByText("Two items will be removed");
    cleanup();
    renderForm(
      <NativeForm onSubmit={() => {}}>
        <primitives.Field id="name" label="Name">
          <span />
        </primitives.Field>
        {hint.belowSections?.({})}
      </NativeForm>,
    );
    expect(screen.getByTestId("form-dock").textContent).toBe("Two items will be removed");
  });

  test("paints a destructive action row in the destructive colour", () => {
    renderForm(
      <NativeForm
        onSubmit={() => {}}
        actions={save}
        secondaryActions={
          <>
            <NativeButton variant="danger-ghost" testId="reference">
              Referenz
            </NativeButton>
            <RenderEditActionButton
              action={{ id: "drop", label: "Löschen", style: "danger", onPress: () => {} }}
              iconOnly={false}
              outlinedDanger
              Button={NativeButton}
              Dialog={primitives.Dialog}
              onError={() => {}}
            />
          </>
        }
      >
        <span />
      </NativeForm>,
    );
    const colorOf = (label: string) => getComputedStyle(screen.getByText(label)).color;
    expect(colorOf("Löschen")).toBe(colorOf("Referenz"));
  });
});

test("a sheet over the bottom bar keeps its docked hint above the gesture area", () => {
  render(
    <PrimitivesProvider value={primitives}>
      <WindowInsetsContext value={{ top: 0, left: 0, right: 0, bottom: 24 }}>
        <SafeAreaInsetsContext value={{ top: 0, left: 0, right: 0, bottom: 0 }}>
          <NativeSheet visible title="Neu" onClose={() => {}}>
            <NativeForm onSubmit={() => {}}>
              <primitives.Field id="name" label="Name">
                <span />
              </primitives.Field>
              {hint.belowSections?.({})}
            </NativeForm>
          </NativeSheet>
        </SafeAreaInsetsContext>
      </WindowInsetsContext>
    </PrimitivesProvider>,
  );
  expect(getComputedStyle(screen.getByTestId("form-dock")).paddingBottom).toBe("32px");
});

test("a single word never takes a second line, where it would break inside the word", () => {
  expect(titleLines("Bearbeiten")).toBe(1);
  expect(titleLines("Komponente bearbeiten")).toBe(2);
  expect(titleLines("E-Mail-Versand")).toBe(2);
  expect(titleLines("Ping-Adresse")).toBe(1);
});
