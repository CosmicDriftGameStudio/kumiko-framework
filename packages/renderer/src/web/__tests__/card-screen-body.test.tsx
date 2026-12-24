import { describe, expect, test } from "bun:test";
import { defaultPrimitives } from "../primitives/index.tsx";
import { render, screen } from "./test-utils.tsx";

const { Card } = defaultPrimitives;

describe("DefaultCard screenBody", () => {
  function mountCard(options?: { screenBody: true }) {
    render(
      <Card options={options} testId="c">
        content
      </Card>,
    );
    const card = screen.getByTestId("c");
    return { frame: card.className, shell: card.parentElement?.className ?? "" };
  }

  test("takes the form-screen shell width instead of a frame and card padding", () => {
    const { frame, shell } = mountCard({ screenBody: true });
    expect(shell).toContain("max-w-4xl");
    expect(frame).not.toContain("shadow");
    expect(frame).not.toContain("border");
  });

  test("without the option the card keeps its frame and sits directly in its parent", () => {
    const { frame, shell } = mountCard();
    expect(frame).toContain("border");
    expect(shell).not.toContain("max-w-4xl");
  });
});
