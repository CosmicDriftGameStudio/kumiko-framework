import { afterEach, describe, expect, test } from "bun:test";
import { ExtensionSectionFallbackContext } from "../../app/extension-sections.tsx";
import { ExtensionSectionMount } from "../../components/edit-mounts.tsx";
import { PrimitivesProvider } from "../../primitives.tsx";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { createGapCollector } = await import("../gaps.ts");
const { GapCollectorProvider, WebOnlySection } = await import("../placeholders.tsx");
const { createNativePrimitives } = await import("../primitives.tsx");
const { NativeField } = await import("../field.tsx");
const { NativeForm } = await import("../form.tsx");

afterEach(cleanup);

const section = {
  kind: "extension" as const,
  contributesToFormSubmit: false,
  title: "Bisherige Updates",
  component: { react: { __component: "post-updates" }, native: null },
};

describe("extension section without a native component", () => {
  test("renders nothing of its frame or a developer text, and reports the gap", () => {
    const collector = createGapCollector();
    render(
      <PrimitivesProvider value={createNativePrimitives()}>
        <GapCollectorProvider collector={collector}>
          <ExtensionSectionFallbackContext value={WebOnlySection}>
            <NativeForm onSubmit={() => {}}>
              <NativeField id="x" label="Feld">
                <span>Feldinhalt</span>
              </NativeField>
              <ExtensionSectionMount section={section} entityName="incident" entityId={null} />
            </NativeForm>
          </ExtensionSectionFallbackContext>
        </GapCollectorProvider>
      </PrimitivesProvider>,
    );
    screen.getByText("Feldinhalt");
    expect(screen.queryByText("Bisherige Updates")).toBeNull();
    expect(screen.queryByText(/not registered/)).toBeNull();
    expect(collector.names()).toEqual(["Extension section"]);
  });

  test("without a fallback the developer hint stays, as on the web", () => {
    render(<ExtensionSectionMount section={section} entityName="incident" entityId={null} />);
    screen.getByText(/not registered in clientFeatures/);
  });
});
