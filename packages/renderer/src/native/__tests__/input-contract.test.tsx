import { afterEach, describe, expect, mock, test } from "bun:test";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ComponentType, type ReactNode, useState } from "react";
import type { InputProps } from "../../primitives.tsx";
import { render as renderInLocale } from "../../web/__tests__/test-utils.tsx";
import { defaultPrimitives } from "../../web/primitives/index.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { NativeInput } = await import("../input.tsx");
const { NativeField } = await import("../field.tsx");
const { NativeForm } = await import("../form.tsx");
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
  test("a pick-only file input reports itself as a gap, as the picked files cannot be read natively", () => {
    const collector = createGapCollector();
    render(
      <GapCollectorProvider collector={collector}>
        <NativeInput
          kind="file"
          id="f"
          name="f"
          value={null}
          onChange={() => {}}
          onFilesPicked={() => {}}
        />
      </GapCollectorProvider>,
    );
    expect(collector.names()).toEqual(["Input file onFilesPicked"]);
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

function LocaleNumberHarness({
  locale,
  initial,
  onChange,
  fillWith,
  integer,
}: {
  readonly locale: string;
  readonly initial: number | "";
  readonly onChange: (next: number | undefined) => void;
  readonly fillWith?: number;
  readonly integer?: boolean;
}): ReactNode {
  const [value, setValue] = useState<number | "">(initial);
  return (
    <>
      <NativeInput
        kind="number"
        id="amount"
        name="amount"
        value={value}
        locale={locale}
        integer={integer}
        testId="amount"
        onChange={(next) => {
          setValue(next ?? "");
          onChange(next);
        }}
      />
      {fillWith === undefined ? null : (
        <button type="button" onClick={() => setValue(fillWith)}>
          fill
        </button>
      )}
    </>
  );
}

describe("NativeInput number", () => {
  test.each(["en", "de"])(
    "comma and dot both read as the decimal separator in %s",
    async (locale) => {
      for (const typed of ["12,5", "12.5"]) {
        const onChange = mock((_next: number | undefined) => {});
        const { unmount } = render(
          <LocaleNumberHarness locale={locale} initial="" onChange={onChange} />,
        );
        await userEvent.type(screen.getByTestId("amount"), typed);
        expect(onChange).toHaveBeenLastCalledWith(12.5);
        unmount();
      }
    },
  );

  test("a negative number can be typed", async () => {
    const onChange = mock((_next: number | undefined) => {});
    render(<LocaleNumberHarness locale="en" initial="" onChange={onChange} />);
    await userEvent.type(screen.getByTestId("amount"), "-3");
    expect(onChange).toHaveBeenLastCalledWith(-3);
  });

  test("an unreadable draft stays visible after leaving the field and reports no value", async () => {
    const onChange = mock((_next: number | undefined) => {});
    renderInLocale(<LocaleNumberHarness locale="en" initial="" onChange={onChange} />);
    const box = screen.getByTestId("amount") as HTMLInputElement;
    await userEvent.type(box, "abc");
    await userEvent.tab();
    expect(box.value).toBe("abc");
    expect(onChange).toHaveBeenLastCalledWith(undefined);
    for (const call of onChange.mock.calls) expect(Number.isNaN(call[0])).toBe(false);
    screen.getByRole("alert");
  });

  test("a draft that could be a grouped thousand is rejected instead of read as a decimal", async () => {
    const onChange = mock((_next: number | undefined) => {});
    renderInLocale(<LocaleNumberHarness locale="de" initial="" onChange={onChange} />);
    const box = screen.getByTestId("amount") as HTMLInputElement;
    await userEvent.type(box, "1.234");
    await userEvent.tab();
    expect(onChange).toHaveBeenLastCalledWith(undefined);
    expect(box.value).toBe("1.234");
    screen.getByRole("alert");
  });

  test("the same digits with the other separator are a decimal", async () => {
    const onChange = mock((_next: number | undefined) => {});
    render(<LocaleNumberHarness locale="de" initial="" onChange={onChange} />);
    await userEvent.type(screen.getByTestId("amount"), "1,234");
    expect(onChange).toHaveBeenLastCalledWith(1.234);
  });

  test("more digits than a number can hold are rejected", async () => {
    const onChange = mock((_next: number | undefined) => {});
    render(<LocaleNumberHarness locale="en" initial="" integer onChange={onChange} />);
    await userEvent.type(screen.getByTestId("amount"), "12345678901234567890");
    expect(onChange).toHaveBeenLastCalledWith(undefined);
  });

  test("a value the host sets while the field has focus replaces the draft", async () => {
    render(<LocaleNumberHarness locale="en" initial="" onChange={() => {}} fillWith={7} />);
    const box = screen.getByTestId("amount") as HTMLInputElement;
    await userEvent.type(box, "12");
    fireEvent.click(screen.getByText("fill"));
    expect(box.value).toBe("7");
  });
});

function CodeHarness({ onComplete }: { readonly onComplete: (code: string) => void }): ReactNode {
  const [value, setValue] = useState("");
  return (
    <>
      <NativeInput
        kind="code"
        id="code"
        name="code"
        length={6}
        value={value}
        testId="code"
        onChange={setValue}
        onComplete={onComplete}
      />
      <button type="button" onClick={() => setValue("")}>
        clear
      </button>
    </>
  );
}

describe("NativeInput code", () => {
  test("a code pasted again after the host cleared the value completes again", () => {
    const onComplete = mock((_code: string) => {});
    render(<CodeHarness onComplete={onComplete} />);
    const box = screen.getByTestId("code");
    fireEvent.change(box, { target: { value: "123456" } });
    fireEvent.click(screen.getByText("clear"));
    fireEvent.change(box, { target: { value: "123456" } });
    expect(onComplete).toHaveBeenCalledTimes(2);
  });
});

describe("NativeInput in a form", () => {
  test("return on a single-line input submits the form once, on a multiline one it does not", () => {
    const onSubmit = mock(() => {});
    renderInLocale(
      <NativeForm onSubmit={onSubmit}>
        <NativeInput kind="text" id="t" name="t" value="" onChange={() => {}} />
        <NativeInput kind="textarea" id="a" name="a" value="" onChange={() => {}} />
      </NativeForm>,
    );
    const [single, multi] = screen.getAllByRole("textbox");
    if (single === undefined || multi === undefined) throw new Error("expected two inputs");
    fireEvent.keyDown(multi, { key: "Enter" });
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.keyDown(single, { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  test("return does not submit while a number draft is unreadable", async () => {
    const onSubmit = mock(() => {});
    renderInLocale(
      <NativeForm onSubmit={onSubmit}>
        <LocaleNumberHarness locale="en" initial="" onChange={() => {}} />
      </NativeForm>,
    );
    const box = screen.getByTestId("amount");
    await userEvent.type(box, "abc");
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  test("the input is found by the label of its field", () => {
    renderInLocale(
      <NativeField id="name" label="Full name">
        <NativeInput kind="text" id="name-input" name="name" value="" onChange={() => {}} />
      </NativeField>,
    );
    screen.getByLabelText("Full name", { selector: "input" });
  });
});
