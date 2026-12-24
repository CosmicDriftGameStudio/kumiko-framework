// Form primitives that behave like the browser's: a real <form>, a submit button that a disabled
// state really blocks, inputs one can type into. For tests about when a submit goes through.

import type { ReactNode } from "react";
import type { ButtonProps, CorePrimitives, FormProps, InputProps } from "../../primitives.tsx";
import { fireEvent, screen } from "../../web/__tests__/test-utils.tsx";

const SubmittingButton = ({ children, onClick, testId, type, disabled }: ButtonProps) => (
  <button type={type ?? "button"} data-testid={testId} disabled={disabled} onClick={onClick}>
    {children}
  </button>
);

const BrowserForm = ({ children, actions, secondaryActions, onSubmit }: FormProps): ReactNode => (
  <form
    onSubmit={(event) => {
      event.preventDefault();
      onSubmit();
    }}
  >
    {children}
    {secondaryActions}
    {actions}
  </form>
);

const TypedInput = (props: InputProps): ReactNode => {
  if (props.kind === "boolean")
    return (
      <input
        type="checkbox"
        aria-label={props.name}
        checked={props.value}
        onChange={(event) => props.onChange(event.target.checked)}
      />
    );
  if (props.kind !== "text" && props.kind !== "password") return null;
  return (
    <input
      aria-label={props.name}
      value={props.value}
      disabled={props.disabled}
      autoComplete={props.autoComplete}
      onChange={(event) => props.onChange(event.target.value)}
    />
  );
};

export const typedForm: Partial<CorePrimitives> = {
  Button: SubmittingButton,
  Form: BrowserForm,
  Input: TypedInput,
};

export const typedInput = (name: string) => screen.getByLabelText<HTMLInputElement>(name);
export const typeText = (name: string, value: string) =>
  fireEvent.change(typedInput(name), { target: { value } });
export const isDisabled = (testId: string) =>
  screen.getByTestId<HTMLButtonElement>(testId).disabled;
