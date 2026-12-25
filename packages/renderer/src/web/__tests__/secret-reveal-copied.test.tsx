import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { DefaultSecretReveal } from "../primitives/secret-reveal.tsx";
import { CopyButton } from "../primitives/share-actions.tsx";
import { act, fireEvent, render, screen } from "./test-utils.tsx";

const values = [{ label: "Token", value: "hunter2-token", copyable: true, multiline: false }];

beforeEach(() => {
  window.getSelection()?.removeAllRanges();
});

afterEach(() => {
  mock.restore();
});

async function press(name: string): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });
}

function showReveal() {
  const onCopied = mock((_value: string) => {});
  render(
    <DefaultSecretReveal
      values={values}
      copyLabel="Copy"
      copiedLabel="Copied"
      onCopied={onCopied}
    />,
  );
  return onCopied;
}

describe("onCopied web", () => {
  test("a CopyButton reports after the clipboard took the text", async () => {
    const write = spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    const onCopied = mock(() => {});
    render(<CopyButton text="x" label="Copy" copiedLabel="Copied" onCopied={onCopied} />);
    await press("Copy");
    expect(write).toHaveBeenCalledWith("x");
    expect(onCopied).toHaveBeenCalledTimes(1);
  });

  test("a refused clipboard reports nothing", async () => {
    spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("denied"));
    const onCopied = showReveal();
    await press("Copy");
    expect(onCopied).not.toHaveBeenCalled();
  });

  test("the reveal's copy control reports the copied value", async () => {
    spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    const onCopied = showReveal();
    await press("Copy");
    expect(onCopied.mock.calls).toEqual([["hunter2-token"]]);
  });

  test("copying the whole value by hand reports it", () => {
    const onCopied = showReveal();
    const value = screen.getByText("hunter2-token");
    window.getSelection()?.selectAllChildren(value);
    fireEvent.copy(value);
    expect(onCopied.mock.calls).toEqual([["hunter2-token"]]);
  });

  test("a selection that starts at the label reports the value too", () => {
    const onCopied = showReveal();
    const label = screen.getByText("Token");
    const from = label.firstChild;
    const to = screen.getByText("hunter2-token").firstChild;
    if (from === null || to === null) throw new Error("label or value has no text node");
    window.getSelection()?.setBaseAndExtent(from, 0, to, "hunter2-token".length);
    fireEvent.copy(label);
    expect(onCopied.mock.calls).toEqual([["hunter2-token"]]);
  });

  test("copying only a part by hand reports nothing", () => {
    const onCopied = showReveal();
    const value = screen.getByText("hunter2-token");
    const text = value.firstChild;
    if (text === null) throw new Error("the value has no text node");
    window.getSelection()?.setBaseAndExtent(text, 0, text, 4);
    fireEvent.copy(value);
    expect(onCopied).not.toHaveBeenCalled();
  });
});
