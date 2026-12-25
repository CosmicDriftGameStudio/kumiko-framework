import type { ChangeEvent, KeyboardEvent, ReactNode } from "react";
import { colorSwatchValue } from "../../headless/color-swatch-value.ts";
import { cn } from "../lib/cn.ts";
import { Input as UiInput } from "../ui/input.tsx";
import { Textarea } from "../ui/textarea.tsx";
import { AiTextEndActionButton, endActionPaddingClass } from "../widgets/ai-text-end-action.tsx";
import { CodeInput } from "./code-input.tsx";
import {
  fieldIconFor,
  textareaMinHeight,
  withFieldIcon,
  withInputAddons,
  withTrailingAction,
} from "./field.tsx";
import type { KindRenderer, PropsOfKind } from "./input-shared.ts";

function withEndAction(props: PropsOfKind<"text">, input: ReactNode): ReactNode {
  if (props.endAction === undefined) return input;
  return (
    <div className="relative">
      {input}
      <AiTextEndActionButton
        action={props.endAction}
        multiline={false}
        disabled={props.disabled === true}
        testId={props.testId}
      />
    </div>
  );
}

export const renderTextKind: KindRenderer<"text"> = (props, { common, textInputRef }) =>
  withInputAddons(
    props,
    withEndAction(
      props,
      withFieldIcon(
        props.icon,
        <UiInput
          type="text"
          ref={textInputRef}
          {...common}
          {...props.dataAttributes}
          data-testid={props.testId}
          readOnly={props.readOnly}
          value={props.value}
          onChange={(e: ChangeEvent<HTMLInputElement>) => props.onChange(e.target.value)}
          onKeyDown={props.onKeyDown}
          {...(props.placeholder !== undefined && { placeholder: props.placeholder })}
          {...(props.autoComplete !== undefined && { autoComplete: props.autoComplete })}
          {...(props.format === "url" && {
            inputMode: "url" as const,
            autoCapitalize: "none",
            autoCorrect: "off",
          })}
          className={cn(
            fieldIconFor(props.icon) !== undefined ? "pl-8" : undefined,
            endActionPaddingClass(props.endAction),
          )}
        />,
      ),
    ),
  );

export const renderCodeKind: KindRenderer<"code"> = (props) => <CodeInput {...props} />;

export const renderEmailKind: KindRenderer<"email"> = (props, { common }) => (
  <UiInput
    type="email"
    {...common}
    data-testid={props.testId}
    value={props.value}
    onChange={(e: ChangeEvent<HTMLInputElement>) => props.onChange(e.target.value)}
    {...(props.placeholder !== undefined && { placeholder: props.placeholder })}
    autoComplete={props.autoComplete ?? "email"}
  />
);

export const renderColorKind: KindRenderer<"color"> = (props, { common }) => (
  <UiInput
    type="color"
    {...common}
    aria-label={props.ariaLabel}
    value={colorSwatchValue(props.value, props.fallback)}
    onChange={(e: ChangeEvent<HTMLInputElement>) => props.onChange(e.target.value)}
    className="w-[38px] shrink-0 cursor-pointer p-1 max-md:w-11 [&::-moz-color-swatch]:border-none [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:border-none"
  />
);

export const renderMonthKind: KindRenderer<"month"> = (props, { common }) => (
  <UiInput
    type="month"
    {...common}
    data-testid={props.testId}
    value={props.value}
    onChange={(e: ChangeEvent<HTMLInputElement>) => props.onChange(e.target.value)}
  />
);

export const renderPasswordKind: KindRenderer<"password"> = (props, { common, textInputRef }) =>
  withTrailingAction(
    props.trailingAction,
    withFieldIcon(
      props.icon,
      <UiInput
        ref={textInputRef}
        type="password"
        {...common}
        data-testid={props.testId}
        value={props.value}
        onChange={(e: ChangeEvent<HTMLInputElement>) => props.onChange(e.target.value)}
        {...(props.placeholder !== undefined && { placeholder: props.placeholder })}
        autoComplete={props.autoComplete ?? "current-password"}
        className={cn(
          props.trailingAction !== undefined && "pr-9",
          props.icon !== undefined && "pl-8",
        )}
      />,
    ),
    true,
  );

type TextareaShortcutInput = Pick<PropsOfKind<"textarea">, "onKeyDown" | "onSubmitShortcut">;

function textareaShortcutProps({ onKeyDown, onSubmitShortcut }: TextareaShortcutInput) {
  if (onSubmitShortcut === undefined && onKeyDown === undefined) return {};
  return {
    ...(onSubmitShortcut !== undefined && {
      "aria-keyshortcuts": "Control+Enter Meta+Enter",
    }),
    onKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => {
      onKeyDown?.(e);
      // Lets a caller that already handles Ctrl/Cmd+Enter (e.g. an
      // "Enter sends" handler that ignores only Shift) opt out of the
      // shortcut instead of submitting twice.
      if (e.defaultPrevented) return;
      if (onSubmitShortcut === undefined || e.key !== "Enter" || !(e.metaKey || e.ctrlKey)) return;
      e.preventDefault();
      onSubmitShortcut();
    },
  };
}

export const renderTextareaKind: KindRenderer<"textarea"> = (props, { common }) => (
  <Textarea
    {...common}
    {...props.dataAttributes}
    readOnly={props.readOnly}
    value={props.value}
    onChange={(e: ChangeEvent<HTMLTextAreaElement>) => props.onChange(e.target.value)}
    rows={props.rows ?? 4}
    className={cn(
      "resize-y",
      props.readOnly === true && "border-border bg-muted/50 text-muted-foreground shadow-none",
    )}
    {...(props.placeholder !== undefined && { placeholder: props.placeholder })}
    style={textareaMinHeight(props.rows ?? 4)}
    {...textareaShortcutProps(props)}
  />
);
