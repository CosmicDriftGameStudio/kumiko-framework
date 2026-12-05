import { describe, expect, test } from "bun:test";
import { render, screen } from "../../web/__tests__/test-utils.tsx";
import { defaultPrimitives } from "../../web/primitives/index.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { Text } = await import("react-native");
const { createGapCollector } = await import("../gaps.ts");
const { createCustomScreenPlaceholder, createPlaceholder, GapCollectorProvider } = await import(
  "../placeholders.tsx"
);
const { createNativePrimitives } = await import("../primitives.tsx");

const OPEN_INCIDENT = "Störung offen";

describe("createNativePrimitives", () => {
  test("covers every required entry of the primitive contract", () => {
    const native = Object.keys(createNativePrimitives());
    const required = Object.keys(defaultPrimitives).filter((name) => name !== "Chart");
    expect(required.filter((name) => !native.includes(name))).toEqual([]);
  });

  test("only Button, DataTable, Text and Heading are real, every other entry is a placeholder", () => {
    const registry = createNativePrimitives();
    const placeholders = Object.entries(registry)
      .filter(([, component]) => String(component.displayName).startsWith("NativePlaceholder("))
      .map(([name]) => name);
    expect(Object.keys(registry).filter((name) => !placeholders.includes(name))).toEqual([
      "Button",
      "DataTable",
      "Text",
      "Heading",
    ]);
  });
});

describe("placeholders", () => {
  test("a placeholder is labelled, reports its name and still renders its children", () => {
    const collector = createGapCollector();
    const Banner = createPlaceholder<{ readonly children?: string }>("Banner");
    render(
      <GapCollectorProvider collector={collector}>
        <Banner>{OPEN_INCIDENT}</Banner>
      </GapCollectorProvider>,
    );
    expect(screen.getByText("Noch nicht nativ: Banner")).toBeTruthy();
    expect(screen.getByText(OPEN_INCIDENT)).toBeTruthy();
    expect(collector.names()).toEqual(["Banner"]);
  });

  test("a nested placeholder reports too, and the same name is listed once", () => {
    const collector = createGapCollector();
    const Section = createPlaceholder<{ readonly children?: React.ReactNode }>("Section");
    const Field = createPlaceholder<object>("Field");
    render(
      <GapCollectorProvider collector={collector}>
        <Section>
          <Field />
          <Field />
          <Text>echt</Text>
        </Section>
      </GapCollectorProvider>,
    );
    expect(collector.names()).toEqual(["Field", "Section"]);
    expect(screen.getByText("echt")).toBeTruthy();
  });

  test("an unregistered custom screen shows the notice and reports custom:<id>", () => {
    const collector = createGapCollector();
    const Missing = createCustomScreenPlaceholder("monitor-detail");
    render(
      <GapCollectorProvider collector={collector}>
        <Missing />
      </GapCollectorProvider>,
    );
    expect(screen.getByText("Diese Maske gibt es in der App noch nicht.")).toBeTruthy();
    expect(collector.names()).toEqual(["custom:monitor-detail"]);
  });
});
