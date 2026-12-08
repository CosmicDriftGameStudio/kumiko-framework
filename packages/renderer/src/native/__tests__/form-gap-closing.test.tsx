import { afterEach, describe, expect, mock, test } from "bun:test";
import { fireEvent } from "@testing-library/react";
import type { ReactNode } from "react";
import { ExtensionSectionFallbackContext } from "../../app/extension-sections.tsx";
import { ExtensionSectionMount } from "../../components/edit-mounts.tsx";
import { createStaticLocaleResolver, LocaleProvider } from "../../index.ts";
import { PrimitivesProvider } from "../../primitives.tsx";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";

import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

mockSafeAreaContext();
await import("../test-setup/react-native-web-alias.ts");
const { createGapCollector } = await import("../gaps.ts");
const { GapCollectorProvider, WebOnlySection } = await import("../placeholders.tsx");
const { createNativePrimitives } = await import("../primitives.tsx");
const { SystemControlsContext } = await import("../system-controls.ts");
const { NativeField } = await import("../field.tsx");
const { NativeForm } = await import("../form.tsx");
const { NativeGridCell } = await import("../grid.tsx");
const { NativeInput } = await import("../input.tsx");

afterEach(cleanup);

const noop = (): void => {};

const symbolNames: string[] = [];
function RecordingSymbol({ name }: { readonly name: string }): ReactNode {
  symbolNames.push(name);
  return null;
}

function Host({ children }: { readonly children: ReactNode }): ReactNode {
  return (
    <LocaleProvider
      resolver={createStaticLocaleResolver()}
      fallbackBundles={[{ en: { "app.hint": "Prüfe die Signatur." } }]}
    >
      <PrimitivesProvider value={createNativePrimitives()}>
        <ExtensionSectionFallbackContext value={WebOnlySection}>
          {children}
        </ExtensionSectionFallbackContext>
      </PrimitivesProvider>
    </LocaleProvider>
  );
}

describe("grid cell onFieldBlur", () => {
  test.each(["text", "number", "money"] as const)(
    "leaving a %s input inside the cell calls it, without a gap",
    (kind) => {
      const onFieldBlur = mock(noop);
      const collector = createGapCollector();
      render(
        <GapCollectorProvider collector={collector}>
          <NativeGridCell onFieldBlur={onFieldBlur}>
            {kind === "text" ? (
              <NativeInput kind="text" id="f" name="f" value="" onChange={noop} />
            ) : (
              <NativeInput kind={kind} id="f" name="f" value="" onChange={noop} />
            )}
          </NativeGridCell>
        </GapCollectorProvider>,
      );
      const box = screen.getByRole("textbox");
      fireEvent.focus(box);
      expect(onFieldBlur).not.toHaveBeenCalled();
      fireEvent.blur(box);
      expect(onFieldBlur).toHaveBeenCalledTimes(1);
      expect(collector.names()).toEqual([]);
    },
  );
});

describe("text input icon", () => {
  test("draws the symbol of the icon key when the binding brings one, and reports no gap", () => {
    symbolNames.length = 0;
    const collector = createGapCollector();
    render(
      <GapCollectorProvider collector={collector}>
        <SystemControlsContext value={{ Symbol: RecordingSymbol }}>
          <NativeInput kind="text" id="m" name="m" value="" icon="mail" onChange={noop} />
        </SystemControlsContext>
      </GapCollectorProvider>,
    );
    expect(symbolNames).toEqual(["mail"]);
    expect(collector.names()).toEqual([]);
  });

  test("draws nothing without a symbol binding", () => {
    const collector = createGapCollector();
    render(
      <GapCollectorProvider collector={collector}>
        <NativeInput kind="text" id="m" name="m" value="" icon="mail" onChange={noop} />
      </GapCollectorProvider>,
    );
    expect(collector.names()).toEqual([]);
  });
});

describe("form sectionNav", () => {
  test("is left out on purpose and reports no gap", () => {
    const collector = createGapCollector();
    render(
      <GapCollectorProvider collector={collector}>
        <NativeForm onSubmit={noop} sectionNav={[{ id: "a", title: "A" }]}>
          <NativeField id="x" label="Feld">
            <NativeInput kind="text" id="x" name="x" value="" onChange={noop} />
          </NativeField>
        </NativeForm>
      </GapCollectorProvider>,
    );
    expect(collector.names()).toEqual([]);
  });
});

describe("extension section with a native hint", () => {
  const hintSection = {
    kind: "extension" as const,
    contributesToFormSubmit: false,
    title: "Signatur",
    component: { react: { __component: "WebhookSignatureHint" }, native: { hint: "app.hint" } },
  };

  test("draws the section title and the translated text, without a gap", () => {
    const collector = createGapCollector();
    render(
      <GapCollectorProvider collector={collector}>
        <Host>
          <ExtensionSectionMount section={hintSection} entityName="webhook" entityId={null} />
        </Host>
      </GapCollectorProvider>,
    );
    screen.getByText("Signatur");
    screen.getByText("Prüfe die Signatur.");
    expect(collector.names()).toEqual([]);
  });

  test("without a native branch the section stays a gap", () => {
    const collector = createGapCollector();
    render(
      <GapCollectorProvider collector={collector}>
        <Host>
          <ExtensionSectionMount
            section={{ ...hintSection, component: { react: { __component: "X" } } }}
            entityName="webhook"
            entityId={null}
          />
        </Host>
      </GapCollectorProvider>,
    );
    expect(screen.queryByText("Signatur")).toBeNull();
    expect(collector.names()).toEqual(["Extension section"]);
  });
});
