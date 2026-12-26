import { describe, expect, test } from "bun:test";
import { defaultPrimitives } from "../primitives/index.tsx";
import { render, screen } from "./test-utils.tsx";

const { Card } = defaultPrimitives;

describe("DefaultCard flat", () => {
  test("drops the shadow and keeps the frame", () => {
    render(
      <>
        <Card options={{ flat: true }} testId="flat">
          content
        </Card>
        <Card testId="default">content</Card>
      </>,
    );
    const flat = screen.getByTestId("flat").className;
    const shadowClass = "shadow-[var(--card-shadow)]";
    expect(screen.getByTestId("default").className).toContain(shadowClass);
    expect(flat).not.toContain(shadowClass);
    expect(flat).toContain("border bg-card");
  });
});
