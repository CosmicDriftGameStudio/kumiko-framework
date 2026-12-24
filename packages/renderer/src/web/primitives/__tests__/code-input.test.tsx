import { beforeEach, describe, expect, mock, test } from "bun:test";
import { fireEvent, render, screen } from "@testing-library/react";
import { type ReactNode, useState } from "react";
import { defaultPrimitives } from "../index.tsx";

const { Input } = defaultPrimitives;
const onComplete = mock((_code: string) => {});

beforeEach(() => {
  onComplete.mockClear();
});

function ControlledCodeInput(props: { readonly autoFocus?: boolean }): ReactNode {
  const [value, setValue] = useState("");
  return (
    <Input
      kind="code"
      id="code"
      name="code"
      length={6}
      value={value}
      onChange={setValue}
      onComplete={onComplete}
      testId="code"
      {...props}
    />
  );
}

const typedCode = () => screen.getByTestId<HTMLInputElement>("code").value;

function type(value: string): void {
  fireEvent.change(screen.getByTestId("code"), { target: { value } });
}

function activeCellIndex(): number {
  const cells = Array.from(document.querySelectorAll("[data-active]"));
  return cells.findIndex((cell) => cell.getAttribute("data-active") === "true");
}

describe("code input", () => {
  test("pasted '123 456' becomes 123456 and completes once", () => {
    render(<ControlledCodeInput />);
    type("123 456");
    expect(typedCode()).toBe("123456");
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onComplete).toHaveBeenCalledWith("123456");
  });

  test("digit by digit completes only on the sixth", () => {
    render(<ControlledCodeInput />);
    type("1");
    type("12");
    type("123");
    type("1234");
    type("12345");
    expect(onComplete).not.toHaveBeenCalled();
    type("123456");
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  test("non-digits are discarded", () => {
    render(<ControlledCodeInput />);
    type("a1-b2");
    expect(typedCode()).toBe("12");
    type("12ab");
    expect(typedCode()).toBe("12");
    expect(onComplete).not.toHaveBeenCalled();
  });

  test("backspace moves the active cell back", () => {
    render(<ControlledCodeInput />);
    type("123");
    expect(activeCellIndex()).toBe(3);
    type("12");
    expect(activeCellIndex()).toBe(2);
  });

  test("clearing and completing again fires onComplete again, once", () => {
    render(<ControlledCodeInput />);
    type("123456");
    type("");
    type("654321");
    expect(onComplete).toHaveBeenCalledTimes(2);
    expect(onComplete).toHaveBeenLastCalledWith("654321");
  });

  test("an insertion into a full code is discarded and does not complete a shifted code", () => {
    render(<ControlledCodeInput />);
    type("123456");
    onComplete.mockClear();
    type("1293456");
    expect(typedCode()).toBe("123456");
    expect(onComplete).not.toHaveBeenCalled();
  });

  test("autoFocus focuses the input, its absence does not", () => {
    const { unmount } = render(<ControlledCodeInput autoFocus />);
    expect(document.activeElement).toBe(screen.getByTestId("code"));
    unmount();
    render(<ControlledCodeInput />);
    expect(document.activeElement).not.toBe(screen.getByTestId("code"));
  });
});
