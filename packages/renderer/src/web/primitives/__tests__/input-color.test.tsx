import { describe, expect, mock, test } from "bun:test";
import { fireEvent, render, screen } from "@testing-library/react";
import { defaultPrimitives } from "../index.tsx";

const { Input } = defaultPrimitives;
const field = { id: "accent", name: "accent", fallback: "#336699", ariaLabel: "Accent" };

function swatch(): HTMLInputElement {
  const element = screen.getByLabelText("Accent");
  if (!(element instanceof HTMLInputElement)) throw new Error("color input missing");
  return element;
}

describe("color input", () => {
  test("reports the chosen code", () => {
    const onChange = mock((_value: string) => {});
    render(<Input kind="color" {...field} value="#112233" onChange={onChange} />);
    expect(swatch().type).toBe("color");
    expect(swatch().value).toBe("#112233");
    fireEvent.change(swatch(), { target: { value: "#aabbcc" } });
    expect(onChange.mock.calls).toEqual([["#aabbcc"]]);
  });

  test.each(["", "#abc", "#11223344"])("shows the fallback for %p and reports nothing", (value) => {
    const onChange = mock((_value: string) => {});
    render(<Input kind="color" {...field} value={value} onChange={onChange} />);
    expect(swatch().value).toBe("#336699");
    expect(onChange).not.toHaveBeenCalled();
  });

  test("disabled locks the swatch", () => {
    render(<Input kind="color" {...field} value="#112233" onChange={() => {}} disabled />);
    expect(swatch().disabled).toBe(true);
  });
});
