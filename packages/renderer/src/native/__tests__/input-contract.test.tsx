import { afterEach, describe, expect, mock, test } from "bun:test";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ComponentType, type ReactNode, useState } from "react";
import type { InputProps } from "../../primitives.tsx";
import { defaultPrimitives } from "../../web/primitives/index.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { NativeInput } = await import("../input.tsx");
const { createGapCollector } = await import("../gaps.ts");
const { GapCollectorProvider } = await import("../placeholders.tsx");

afterEach(cleanup);

function TextHarness({
  Input,
  kind,
  initial,
  onChange,
  disabled,
  testId,
}: {
  readonly Input: ComponentType<InputProps>;
  readonly kind: "text" | "textarea" | "password";
  readonly initial: string;
  readonly onChange: (next: string) => void;
  readonly disabled?: boolean;
  readonly testId?: string;
}): ReactNode {
  const [value, setValue] = useState(initial);
  const change = (next: string): void => {
    setValue(next);
    onChange(next);
  };
  return (
    <Input
      kind={kind}
      id="field"
      name="field"
      value={value}
      onChange={change}
      disabled={disabled}
      testId={testId}
    />
  );
}

function NumberHarness({
  Input,
  initial,
  onChange,
}: {
  readonly Input: ComponentType<InputProps>;
  readonly initial: number | "";
  readonly onChange: (next: number | undefined) => void;
}): ReactNode {
  const [value, setValue] = useState<number | "">(initial);
  return (
    <Input
      kind="number"
      id="amount"
      name="amount"
      value={value}
      locale="en-US"
      onChange={(next) => {
        setValue(next ?? "");
        onChange(next);
      }}
    />
  );
}

function BooleanHarness({
  Input,
  onChange,
}: {
  readonly Input: ComponentType<InputProps>;
  readonly onChange: (next: boolean) => void;
}): ReactNode {
  const [value, setValue] = useState(false);
  return (
    <Input
      kind="boolean"
      id="flag"
      name="flag"
      value={value}
      onChange={(next) => {
        setValue(next);
        onChange(next);
      }}
    />
  );
}

function describeInputContract(name: string, Input: ComponentType<InputProps>): void {
  describe(`Input contract: ${name}`, () => {
    test.each(["text", "textarea"] as const)(
      "%s shows its value and reports typing",
      async (kind) => {
        const onChange = mock((_next: string) => {});
        render(<TextHarness Input={Input} kind={kind} initial="Ada" onChange={onChange} />);
        const box = screen.getByRole("textbox");
        expect((box as HTMLInputElement).value).toBe("Ada");
        await userEvent.type(box, "x");
        expect(onChange).toHaveBeenLastCalledWith("Adax");
      },
    );

    test("disabled accepts no typing", async () => {
      const onChange = mock((_next: string) => {});
      render(<TextHarness Input={Input} kind="text" initial="Ada" onChange={onChange} disabled />);
      await userEvent.type(screen.getByRole("textbox"), "x");
      expect(onChange).not.toHaveBeenCalled();
    });

    test("password hides its value from the text content", () => {
      render(
        <TextHarness
          Input={Input}
          kind="password"
          initial="hunter2"
          onChange={() => {}}
          testId="secret"
        />,
      );
      expect((screen.getByTestId("secret") as HTMLInputElement).type).toBe("password");
      expect(screen.queryByText("hunter2")).toBeNull();
    });

    test("number shows the formatted value and reports typing as a number", async () => {
      const onChange = mock((_next: number | undefined) => {});
      render(<NumberHarness Input={Input} initial={1234.5} onChange={onChange} />);
      const box = screen.getByRole("textbox") as HTMLInputElement;
      expect(box.value).toBe("1,234.5");
      await userEvent.clear(box);
      expect(onChange).toHaveBeenLastCalledWith(undefined);
      await userEvent.type(box, "12.5");
      expect(onChange).toHaveBeenLastCalledWith(12.5);
    });

    test("boolean switch reports the toggled value", async () => {
      const onChange = mock((_next: boolean) => {});
      render(<BooleanHarness Input={Input} onChange={onChange} />);
      await userEvent.click(screen.getByRole("switch"));
      expect(onChange).toHaveBeenLastCalledWith(true);
    });
  });
}

describeInputContract("web", defaultPrimitives.Input);
describeInputContract("native", NativeInput);

describe("NativeInput placeholders", () => {
  test("a kind without a native control reports itself as a gap by name", () => {
    const collector = createGapCollector();
    render(
      <GapCollectorProvider collector={collector}>
        <NativeInput
          kind="select"
          id="s"
          name="s"
          value="a"
          options={["a", "b"]}
          onChange={() => {}}
        />
      </GapCollectorProvider>,
    );
    screen.getByText("Noch nicht nativ: Input select");
    expect(collector.names()).toEqual(["Input select"]);
  });

  test("an unmappable prop on a built kind reports a gap while the control still renders", () => {
    const collector = createGapCollector();
    render(
      <GapCollectorProvider collector={collector}>
        <NativeInput
          kind="textarea"
          id="t"
          name="t"
          value=""
          onChange={() => {}}
          onSubmitShortcut={() => {}}
        />
      </GapCollectorProvider>,
    );
    screen.getByRole("textbox");
    expect(collector.names()).toEqual(["Input textarea onSubmitShortcut"]);
  });
});
