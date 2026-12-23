import { describe, expect, mock, test } from "bun:test";
import { type ReactElement, useState } from "react";
import { DispatcherProvider } from "../../../index.ts";
import {
  createMockDispatcher,
  fireEvent,
  type MockQueryHandler,
  render,
  screen,
  waitFor,
} from "../../__tests__/test-utils.tsx";
import { AiTextArea, AiTextField, type AiTextFieldProps } from "../ai-text-field.tsx";

function renderWithDispatcher(ui: ReactElement, query: MockQueryHandler) {
  const dispatcher = createMockDispatcher({ query });
  return render(<DispatcherProvider dispatcher={dispatcher}>{ui}</DispatcherProvider>);
}

// Real controlled-component loop: onChange feeds back into `value` so
// Tab-accept sees the actually-typed text, not a stale prop. Plain
// `mock()`-only setups (no state) can't exercise this — that's a test
// bug we hit and fixed once already (see git history), keep it this way.
function ControlledAiTextField(
  props: Omit<AiTextFieldProps, "value" | "onChange"> & {
    readonly initialValue: string;
    readonly onChangeSpy?: (v: string) => void;
  },
) {
  const { initialValue, onChangeSpy, ...rest } = props;
  const [value, setValue] = useState(initialValue);
  return (
    <AiTextField
      {...rest}
      value={value}
      onChange={(v) => {
        setValue(v);
        onChangeSpy?.(v);
      }}
    />
  );
}

type FieldProps = Partial<Parameters<typeof ControlledAiTextField>[0]>;

function renderField(props: FieldProps, query: MockQueryHandler) {
  const onChangeSpy = mock((_v: string) => {});
  renderWithDispatcher(
    <ControlledAiTextField
      label="Title"
      id="title"
      name="title"
      initialValue=""
      testId="title"
      onChangeSpy={onChangeSpy}
      {...props}
    />,
    query,
  );
  return onChangeSpy;
}

const textReply = (text: string) => async () => ({
  isSuccess: true as const,
  data: { type: "text", text, usage: { inputTokens: 1, outputTokens: 1 } },
});
const failing = async () => ({
  isSuccess: false as const,
  error: { code: "internal", httpStatus: 500, i18nKey: "errors.internal", message: "kaputt" },
});

const input = () => screen.getByTestId("title-input") as HTMLInputElement;
const type = (value: string) => fireEvent.change(input(), { target: { value } });
const shown = (text: string) =>
  waitFor(() => expect(screen.queryByText(text)).toBeTruthy(), { timeout: 1000 });

const GHOST: FieldProps = { actions: [], completionDebounceMs: 5 };
const PLAIN: FieldProps = { actions: [], completion: false };

describe("AiTextField", () => {
  test("plain typing calls onChange like a normal text field", () => {
    const onChangeSpy = renderField(PLAIN, textReply(""));
    type("hi");
    expect(onChangeSpy).toHaveBeenCalledWith("hi");
  });

  test("ghost-text: shows suggestion, Tab accepts it appended to the typed text", async () => {
    const onChangeSpy = renderField(GHOST, textReply("fox"));
    type("the quick brown ");
    await shown("fox");
    fireEvent.keyDown(input(), { key: "Tab" });
    expect(onChangeSpy).toHaveBeenLastCalledWith("the quick brown fox");
  });

  test("ghost-text: Esc discards the suggestion without calling onChange", async () => {
    const onChangeSpy = renderField(GHOST, textReply("there"));
    type("hi ");
    await shown("there");
    onChangeSpy.mockClear();
    fireEvent.keyDown(input(), { key: "Escape" });
    expect(screen.queryByText("there")).toBeNull();
    expect(onChangeSpy).not.toHaveBeenCalled();
  });

  test("feature_disabled → toolbar hides, field stays usable (graceful degradation)", async () => {
    renderField({ completionDebounceMs: 5 }, async () => ({
      isSuccess: false as const,
      error: {
        code: "feature_disabled",
        httpStatus: 403,
        message: "off",
        i18nKey: "errors.feature.disabled",
      },
    }));
    type("hi ");
    await waitFor(() => expect(screen.queryByRole("button")).toBeNull(), { timeout: 1000 });
    screen.getByTestId("title-input");
  });

  test("correct action: opens dialog, runs immediately, apply calls onChange with the result", async () => {
    const query = async (_type: string, payload: unknown) => {
      const mode = (payload as { mode: string }).mode;
      if (mode !== "correct") throw new Error(`unexpected mode ${mode}`);
      return textReply("the cat sat")();
    };
    const onChangeSpy = renderField(
      { initialValue: "teh cat sat", completion: false, actions: ["correct"] },
      query,
    );
    fireEvent.click(screen.getByRole("button", { name: "Correct" }));
    await waitFor(() => expect(screen.queryByText("the cat sat")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    expect(onChangeSpy).toHaveBeenCalledWith("the cat sat");
  });
});

describe("AiTextField ghost-text overlay — scroll sync", () => {
  /** Renders, types and waits for the ghost text; returns the overlay mirroring the input. */
  async function renderGhostOverlay() {
    renderField(GHOST, textReply("fox"));
    type("the quick brown ");
    await shown("fox");
    const overlay = input().parentElement?.querySelector('[aria-hidden="true"]') as HTMLDivElement;
    expect(overlay).toBeTruthy();
    return overlay;
  }
  const scrollInputTo = (left: number) =>
    Object.defineProperty(input(), "scrollLeft", { value: left, writable: true });

  test("Tab/Escape aside: overlay mirrors the input's scrollLeft on an interactive scroll", async () => {
    const overlay = await renderGhostOverlay();
    // Interactive scroll (e.g. arrow-key caret move) — caught by the onScroll handler.
    scrollInputTo(50);
    fireEvent.scroll(input());
    expect(overlay.scrollLeft).toBe(50);
  });

  test("overlay resyncs on typing even without a `scroll` event (Chrome doesn't fire one for caret-follow auto-scroll)", async () => {
    const overlay = await renderGhostOverlay();
    // Chrome auto-scrolls to reveal the caret WITHOUT a `scroll` event; only the
    // value/suggestion-keyed layout effect (not onScroll) can catch this.
    scrollInputTo(120);
    type("the quick brown f");
    await shown("fox");
    expect(overlay.scrollLeft).toBe(120);
  });
});

describe("AiTextArea", () => {
  test("renders a textarea with the given rows", () => {
    const onChange = mock((_v: string) => {});
    renderWithDispatcher(
      <AiTextArea
        label="Body"
        id="body"
        name="body"
        value=""
        onChange={onChange}
        rows={6}
        actions={[]}
        completion={false}
        testId="body"
      />,
      async () => ({ isSuccess: true, data: {} }),
    );
    const el = screen.getByTestId("body-input") as HTMLTextAreaElement;
    expect(el.tagName).toBe("TEXTAREA");
    expect(el.getAttribute("rows")).toBe("6");
  });
});

describe("AiTextField endAction", () => {
  const dictate = { icon: <svg data-testid="mic" />, ariaLabel: "Dictate", onClick: () => {} };

  test("renders an icon button inside the control and fires onClick without touching the value", () => {
    const onClick = mock(() => {});
    const onChangeSpy = renderField(
      { ...PLAIN, initialValue: "Termin", endAction: { ...dictate, onClick } },
      failing,
    );
    const button = screen.getByRole("button", { name: "Dictate" });
    expect(input().className).toContain("pr-11");
    expect(button.parentElement?.contains(input())).toBe(true);
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(onChangeSpy).not.toHaveBeenCalled();
  });

  test("pressed state is exposed as aria-pressed", () => {
    renderField({ ...PLAIN, endAction: { ...dictate, pressed: true } }, failing);
    const button = screen.getByRole("button", { name: "Dictate" });
    expect(button.getAttribute("aria-pressed")).toBe("true");
  });
});
