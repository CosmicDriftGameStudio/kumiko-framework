import { describe, expect, test } from "bun:test";
import type { ComponentType } from "react";
import type { CardProps, TextProps } from "../../primitives.tsx";
import { render, screen } from "../../web/__tests__/test-utils.tsx";
import { defaultPrimitives } from "../../web/primitives/index.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { NativeCard } = await import("../card.tsx");
const { NativeText } = await import("../text.tsx");

function describeCardContract(
  name: string,
  Card: ComponentType<CardProps>,
  Text: ComponentType<TextProps>,
): void {
  describe(`Card contract: ${name}`, () => {
    test("body children and the testId are shown", () => {
      render(
        <Card testId="card">
          <Text>Body content</Text>
        </Card>,
      );
      screen.getByTestId("card");
      screen.getByText("Body content");
    });

    test("title, subtitle, header actions, header content and footer slots are shown", () => {
      render(
        <Card
          slots={{
            title: "Plan",
            subtitle: "Billed monthly",
            headerActions: <Text>Switch plan</Text>,
            headerContent: <Text>Header content</Text>,
            footer: <Text>Footer content</Text>,
          }}
        >
          <Text>Body content</Text>
        </Card>,
      );
      for (const text of [
        "Plan",
        "Billed monthly",
        "Switch plan",
        "Header content",
        "Footer content",
        "Body content",
      ]) {
        screen.getByText(text);
      }
    });

    test("a header slot replaces the default title row", () => {
      render(
        <Card slots={{ header: <Text>Custom header</Text>, title: "Ignored title" }}>
          <Text>Body content</Text>
        </Card>,
      );
      screen.getByText("Custom header");
      expect(screen.queryByText("Ignored title")).toBeNull();
    });

    test("options variants still show title and children", () => {
      render(
        <Card
          slots={{ title: "Plan", footer: <Text>Footer content</Text> }}
          options={{
            padded: false,
            radius: "lg",
            framed: false,
            headerLayout: "inline",
            titleStyle: "label",
            footerBordered: false,
            footerInset: false,
          }}
        >
          <Text>Body content</Text>
        </Card>,
      );
      screen.getByText("Plan");
      screen.getByText("Body content");
      screen.getByText("Footer content");
    });
  });
}

describeCardContract("web", defaultPrimitives.Card, defaultPrimitives.Text);
describeCardContract("native", NativeCard, NativeText);
