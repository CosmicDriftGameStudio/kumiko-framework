import { afterEach, describe, expect, mock, test } from "bun:test";
import { fireEvent } from "@testing-library/react";
import { type ReactNode, useState } from "react";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { NativeInput } = await import("../input.tsx");
const { NativeField } = await import("../field.tsx");

afterEach(cleanup);

function MoneyHarness(props: {
  readonly initial: number | "";
  readonly onChange: (next: number | undefined) => void;
  readonly currency?: string;
  readonly locale?: string;
}): ReactNode {
  const [value, setValue] = useState<number | "">(props.initial);
  return (
    <NativeField id="price" label="Price">
      <NativeInput
        kind="money"
        id="price"
        name="price"
        value={value}
        locale={props.locale ?? "de-DE"}
        {...(props.currency !== undefined && { currency: props.currency })}
        onChange={(next) => {
          setValue(next ?? "");
          props.onChange(next);
        }}
      />
    </NativeField>
  );
}

function priceField(): HTMLInputElement {
  return screen.getByRole("textbox", { name: "Price" }) as HTMLInputElement;
}

describe("money native", () => {
  test("typed major units are emitted as minor units", () => {
    const onChange = mock((_next: number | undefined) => {});
    render(<MoneyHarness initial="" onChange={onChange} />);
    fireEvent.focus(priceField());
    fireEvent.change(priceField(), { target: { value: "12,99" } });
    expect(onChange).toHaveBeenLastCalledWith(1299);
  });

  test("a currency without decimals takes the typed number as it is", () => {
    const onChange = mock((_next: number | undefined) => {});
    render(<MoneyHarness initial="" currency="JPY" onChange={onChange} />);
    fireEvent.focus(priceField());
    fireEvent.change(priceField(), { target: { value: "1.299" } });
    expect(onChange).toHaveBeenLastCalledWith(1299);
  });

  test("clearing the text emits undefined", () => {
    const onChange = mock((_next: number | undefined) => {});
    render(<MoneyHarness initial={1299} onChange={onChange} />);
    fireEvent.focus(priceField());
    fireEvent.change(priceField(), { target: { value: "" } });
    expect(onChange).toHaveBeenLastCalledWith(undefined);
  });

  test("text that is no amount marks the field and drops the previous amount", () => {
    const onChange = mock((_next: number | undefined) => {});
    render(<MoneyHarness initial="" onChange={onChange} />);
    fireEvent.focus(priceField());
    fireEvent.change(priceField(), { target: { value: "12,99" } });
    expect(onChange).toHaveBeenLastCalledWith(1299);
    fireEvent.change(priceField(), { target: { value: "12x" } });
    expect(onChange).toHaveBeenLastCalledWith(undefined);
    expect(priceField().getAttribute("aria-invalid")).toBe("true");
  });

  test("refocusing after unreadable text keeps the text and the error mark", () => {
    render(<MoneyHarness initial="" onChange={() => {}} />);
    fireEvent.focus(priceField());
    fireEvent.change(priceField(), { target: { value: "12,99" } });
    fireEvent.change(priceField(), { target: { value: "12x" } });
    fireEvent.blur(priceField());
    fireEvent.focus(priceField());
    expect(priceField().value).toBe("12x");
    expect(priceField().getAttribute("aria-invalid")).toBe("true");
  });

  test("editing shows the plain amount, resting shows it formatted with the currency", () => {
    render(<MoneyHarness initial={123456} onChange={() => {}} />);
    expect(priceField().value).toBe("1.234,56 €");
    fireEvent.focus(priceField());
    expect(priceField().value).toBe("1234,56");
    fireEvent.change(priceField(), { target: { value: "5" } });
    fireEvent.blur(priceField());
    expect(priceField().value).toBe("5,00 €");
  });

  test("the currency defaults to EUR", () => {
    render(<MoneyHarness initial={1299} onChange={() => {}} />);
    expect(priceField().value).toContain("€");
  });
});
