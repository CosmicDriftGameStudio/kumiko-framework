import { expect, test } from "bun:test";
import { StepBar } from "../widgets/step-bar.tsx";
import { render, screen, within } from "./test-utils.tsx";

test("a stacked StepBar lists every step with its subtitle", () => {
  render(
    <StepBar
      steps={["Placed", "Paid"]}
      currentIndex={1}
      compactLabel="Paid"
      orientation="stacked"
      subtitles={["21 Aug", undefined]}
      testId="stages"
    />,
  );
  const list = screen.getByTestId("stages");
  expect(list.tagName).toBe("OL");
  expect(within(list).getAllByRole("listitem")).toHaveLength(2);
  within(list).getByText("21 Aug");
});
