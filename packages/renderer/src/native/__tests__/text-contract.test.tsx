import { describe, expect, test } from "bun:test";
import { render, screen } from "@testing-library/react";
import type { ComponentType } from "react";
import type { HeadingProps, TextProps } from "../../primitives.tsx";
import { defaultPrimitives } from "../../web/primitives/index.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { NativeHeading, NativeText } = await import("../text.tsx");

function describeTextContract(name: string, Text: ComponentType<TextProps>): void {
  describe(`Text contract: ${name}`, () => {
    test.each(["body", "small", "code", "required-mark", "muted"] as const)(
      "variant %s shows its children",
      (variant) => {
        render(<Text variant={variant}>Hello</Text>);
        screen.getByText("Hello");
      },
    );

    test("testId is found by test id", () => {
      render(<Text testId="greeting">Hello</Text>);
      screen.getByTestId("greeting");
    });

    test("concealed still shows its children", () => {
      render(<Text concealed>Secret</Text>);
      screen.getByText("Secret");
    });

    test("decorative text is hidden from the accessibility tree", () => {
      render(
        <Text decorative variant="muted">
          /
        </Text>,
      );
      expect(screen.getByText("/").closest("[aria-hidden='true']")).not.toBeNull();
    });
  });
}

function describeHeadingContract(name: string, Heading: ComponentType<HeadingProps>): void {
  describe(`Heading contract: ${name}`, () => {
    test.each(["page", "section", "group"] as const)(
      "variant %s is found as a heading by its name",
      (variant) => {
        render(<Heading variant={variant}>Title</Heading>);
        screen.getByRole("heading", { name: "Title" });
      },
    );

    test("testId is found by test id", () => {
      render(<Heading testId="title">Title</Heading>);
      screen.getByTestId("title");
    });
  });
}

describeTextContract("web", defaultPrimitives.Text);
describeTextContract("native", NativeText);
describeHeadingContract("web", defaultPrimitives.Heading);
describeHeadingContract("native", NativeHeading);

describe("native Text on a phone", () => {
  test("narrow wording replaces the children", () => {
    render(<NativeText narrow="Short">Long wording</NativeText>);
    screen.getByText("Short");
    expect(screen.queryByText("Long wording")).toBeNull();
  });
});
