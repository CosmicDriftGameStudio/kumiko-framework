import { describe, expect, test } from "bun:test";
import { fireEvent } from "@testing-library/react";
import { act } from "react";
import { defaultPrimitives } from "../primitives/index.tsx";
import { render, screen } from "./test-utils.tsx";

const { Input } = defaultPrimitives;

const PLANS = [
  { value: "free", label: "Free" },
  { value: "pro", label: "Pro" },
] as const;

function open(): Promise<void> {
  return act(async () => {
    fireEvent.click(screen.getByTestId("combobox-plan"));
  });
}

describe("select primitive with emptyLabel", () => {
  test("shows the label while empty and offers it as the option that clears", async () => {
    const picked: string[] = [];
    render(
      <Input
        kind="select"
        id="plan"
        name="plan"
        value="pro"
        onChange={(v) => picked.push(v)}
        options={PLANS}
        display="dropdown"
        emptyLabel="Kein Plan"
      />,
    );
    await open();
    await act(async () => {
      fireEvent.click(screen.getByText("Kein Plan"));
    });
    expect(picked).toEqual([""]);
  });

  test("a required select does not offer the clearing row", async () => {
    render(
      <Input
        kind="select"
        id="plan"
        name="plan"
        value="pro"
        onChange={() => {}}
        options={PLANS}
        display="dropdown"
        required
        emptyLabel="Kein Plan"
      />,
    );
    await open();
    expect(screen.queryByText("Kein Plan")).toBeNull();
  });
});
