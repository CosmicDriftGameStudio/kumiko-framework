import { afterEach, describe, expect, mock, test } from "bun:test";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ComponentType } from "react";
import type { ToastProps } from "../../headless/contracts/index.ts";

await import("../test-setup/react-native-web-alias.ts");
const { NativeToast, NativeToastHost, useNativeToast } = await import("../toast.tsx");
const { NativeThemeProvider } = await import("../theme.tsx");
const { DARK_COLORS } = await import("../palette.ts");

function manualScheduler() {
  const timers = new Map<number, () => void>();
  let next = 0;
  return {
    schedule: (run: () => void) => {
      next += 1;
      const id = next;
      timers.set(id, run);
      return () => {
        timers.delete(id);
      };
    },
    pending: () => timers.size,
    elapse: () => {
      const due = [...timers.values()];
      timers.clear();
      for (const run of due) run();
    },
  };
}

function Trigger({ title, intent = "success" }: { title: string; intent?: ToastProps["intent"] }) {
  const toast = useNativeToast();
  return (
    <button type="button" onClick={() => toast({ intent, title, description: `${title} detail` })}>
      {`show ${title}`}
    </button>
  );
}

afterEach(cleanup);

function WithAction({ onActionPress }: { onActionPress: () => void }) {
  const toast = useNativeToast();
  return (
    <button
      type="button"
      onClick={() =>
        toast({
          intent: "success",
          title: "Saved",
          action: { label: "Undo", onPress: onActionPress },
        })
      }
    >
      show Saved
    </button>
  );
}

describe("NativeToast", () => {
  test("binds the Toast contract props: title, description and tap to dismiss", () => {
    const Toast: ComponentType<ToastProps> = NativeToast;
    const onDismiss = mock(() => {});
    render(
      <Toast intent="info" title="Saved" description="All changes stored" onDismiss={onDismiss} />,
    );
    screen.getByText("Saved");
    screen.getByText("All changes stored");
    fireEvent.click(screen.getByTestId("toast"));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  test("an error is announced as an alert, other intents as status", () => {
    const { unmount } = render(<NativeToast intent="error" title="Failed" />);
    expect(screen.getByTestId("toast").getAttribute("role")).toBe("alert");
    unmount();
    render(<NativeToast intent="success" title="Done" />);
    expect(screen.getByTestId("toast").getAttribute("role")).toBe("status");
  });

  test("the capsule takes the text colour of the page as its fill", () => {
    render(
      <NativeThemeProvider theme={DARK_COLORS}>
        <NativeToast intent="warning" title="Careful" />
      </NativeThemeProvider>,
    );
    const style = screen.getByTestId("toast").style;
    expect(style.backgroundColor).toBe("rgba(236, 235, 231, 1.00)");
  });
});

describe("NativeToastHost", () => {
  test("a toast appears with its title and disappears after the duration", () => {
    const scheduler = manualScheduler();
    render(
      <NativeToastHost schedule={scheduler.schedule}>
        <Trigger title="One" />
      </NativeToastHost>,
    );
    expect(screen.queryByTestId("toast")).toBeNull();
    fireEvent.click(screen.getByText("show One"));
    screen.getByText("One");
    screen.getByText("One detail");
    act(() => scheduler.elapse());
    expect(screen.queryByTestId("toast")).toBeNull();
  });

  test("a new toast replaces the current one and restarts the timer", () => {
    const scheduler = manualScheduler();
    render(
      <NativeToastHost schedule={scheduler.schedule}>
        <Trigger title="One" />
        <Trigger title="Two" />
      </NativeToastHost>,
    );
    fireEvent.click(screen.getByText("show One"));
    fireEvent.click(screen.getByText("show Two"));
    expect(screen.queryByText("One")).toBeNull();
    screen.getByText("Two");
    expect(scheduler.pending()).toBe(1);
  });

  test("tapping the toast closes it", () => {
    const scheduler = manualScheduler();
    render(
      <NativeToastHost schedule={scheduler.schedule}>
        <Trigger title="One" />
      </NativeToastHost>,
    );
    fireEvent.click(screen.getByText("show One"));
    fireEvent.click(screen.getByTestId("toast"));
    expect(screen.queryByTestId("toast")).toBeNull();
    expect(scheduler.pending()).toBe(0);
  });

  test("a toast with an action shows it on the capsule and runs it", () => {
    const scheduler = manualScheduler();
    const onPress = mock(() => {});
    render(
      <NativeToastHost schedule={scheduler.schedule}>
        <WithAction onActionPress={onPress} />
      </NativeToastHost>,
    );
    fireEvent.click(screen.getByText("show Saved"));
    fireEvent.click(screen.getByTestId("toast-action"));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  test("the action is not nested inside another pressable, and dismiss still works beside it", () => {
    const onDismiss = mock(() => {});
    render(
      <NativeToast
        intent="success"
        title="Saved"
        onDismiss={onDismiss}
        action={{ label: "Undo", onPress: () => {} }}
      />,
    );
    const action = screen.getByTestId("toast-action");
    expect(action.parentElement?.closest("[tabindex]")).toBeNull();
    fireEvent.click(screen.getByText("Saved"));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  test("without a host the notify function does nothing", () => {
    render(<Trigger title="One" />);
    fireEvent.click(screen.getByText("show One"));
    expect(screen.queryByTestId("toast")).toBeNull();
  });
});
