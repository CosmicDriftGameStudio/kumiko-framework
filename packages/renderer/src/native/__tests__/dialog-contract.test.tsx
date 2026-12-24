import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { act, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { Alert } = await import("react-native");
const { NativeDialog } = await import("../dialog.tsx");
const { NativeToastHost } = await import("../toast.tsx");
const { finishModalCloseAnimation } = await import("./modal-animation.ts");

afterEach(cleanup);

type AlertButton = {
  readonly text?: string;
  readonly style?: string;
  readonly onPress?: () => void;
};

let alertSpy: ReturnType<typeof spyOn<typeof Alert, "alert">>;
beforeEach(() => {
  alertSpy = spyOn(Alert, "alert");
});
afterEach(() => alertSpy.mockRestore());

function alertButtons(): readonly AlertButton[] {
  const buttons: unknown = alertSpy.mock.calls[0]?.[2];
  return Array.isArray(buttons) ? buttons : [];
}

function withToasts(node: ReactElement): ReactElement {
  return <NativeToastHost>{node}</NativeToastHost>;
}

describe("Dialog native: bare dialog asks the system", () => {
  test("opening asks exactly once with title, description and two buttons, also after a re-render", () => {
    const props = {
      title: "Mieter löschen?",
      description: "Nicht rückgängig.",
      onConfirm: () => {},
    };
    const { rerender } = render(<NativeDialog {...props} open onOpenChange={() => {}} />);
    rerender(<NativeDialog {...props} open onOpenChange={() => {}} />);
    expect(alertSpy).toHaveBeenCalledTimes(1);
    expect(alertSpy.mock.calls[0]?.[0]).toBe("Mieter löschen?");
    expect(alertSpy.mock.calls[0]?.[1]).toBe("Nicht rückgängig.");
    expect(alertButtons().map((button) => button.text)).toStrictEqual(["Cancel", "Confirm"]);
    expect(alertButtons()[0]?.style).toBe("cancel");
  });

  test("a closed dialog asks nothing", () => {
    render(<NativeDialog open={false} onOpenChange={() => {}} title="x" onConfirm={() => {}} />);
    expect(alertSpy).not.toHaveBeenCalled();
  });

  test("danger marks confirm as destructive and hideCancel leaves one button", () => {
    render(
      <NativeDialog
        open
        onOpenChange={() => {}}
        title="x"
        variant="danger"
        hideCancel
        confirmLabel="Löschen"
        onConfirm={() => {}}
      />,
    );
    expect(alertButtons()).toHaveLength(1);
    expect(alertButtons()[0]?.text).toBe("Löschen");
    expect(alertButtons()[0]?.style).toBe("destructive");
  });

  test("confirm runs onConfirm and then closes; cancel only closes", async () => {
    const order: string[] = [];
    const onConfirm = mock(async () => {
      order.push("confirm");
    });
    const onOpenChange = mock((open: boolean) => {
      order.push(`open:${open}`);
    });
    render(<NativeDialog open onOpenChange={onOpenChange} title="x" onConfirm={onConfirm} />);
    alertButtons()[0]?.onPress?.();
    expect(onConfirm).not.toHaveBeenCalled();
    expect(onOpenChange).toHaveBeenCalledWith(false);
    onOpenChange.mockClear();
    alertButtons()[1]?.onPress?.();
    await waitFor(() => expect(order.at(-1)).toBe("open:false"));
    expect(order.slice(-2)).toEqual(["confirm", "open:false"]);
  });

  test("a failing confirm shows the error as a toast and still closes", async () => {
    const onOpenChange = mock((_open: boolean) => {});
    const onConfirm = mock(() => Promise.reject(new Error("Server sagt nein")));
    render(
      withToasts(<NativeDialog open onOpenChange={onOpenChange} title="x" onConfirm={onConfirm} />),
    );
    alertButtons()[1]?.onPress?.();
    const toast = await screen.findByTestId("toast");
    expect(toast.textContent).toContain("Server sagt nein");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

describe("Dialog native: dialog with content is a sheet", () => {
  test("shows title, description and content, and nothing while closed", async () => {
    const { rerender } = render(
      <NativeDialog
        open
        onOpenChange={() => {}}
        title="Vorfall öffnen"
        description="Beschreibung"
        onConfirm={() => {}}
      >
        <input aria-label="Titel" />
      </NativeDialog>,
    );
    screen.getByText("Vorfall öffnen");
    screen.getByText("Beschreibung");
    screen.getByLabelText("Titel");
    expect(alertSpy).not.toHaveBeenCalled();
    rerender(
      <NativeDialog
        open={false}
        onOpenChange={() => {}}
        title="Vorfall öffnen"
        onConfirm={() => {}}
      >
        <input aria-label="Titel" />
      </NativeDialog>,
    );
    await finishModalCloseAnimation();
    expect(screen.queryByText("Vorfall öffnen")).toBeNull();
  });

  test("a double tap confirms once; success closes", async () => {
    const user = userEvent.setup();
    const onConfirm = mock(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));
    const onOpenChange = mock((_open: boolean) => {});
    render(
      <NativeDialog open onOpenChange={onOpenChange} title="t" onConfirm={onConfirm}>
        <span>Inhalt</span>
      </NativeDialog>,
    );
    const confirm = screen.getByRole("button", { name: "Confirm" });
    await user.dblClick(confirm);
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  test("a failing confirm keeps the sheet and its input and shows the error inside the sheet", async () => {
    const user = userEvent.setup();
    const onOpenChange = mock((_open: boolean) => {});
    const onConfirm = mock(() => Promise.reject(new Error("Nein")));
    render(
      withToasts(
        <NativeDialog open onOpenChange={onOpenChange} title="t" onConfirm={onConfirm}>
          <input aria-label="Titel" defaultValue="Eingabe" />
        </NativeDialog>,
      ),
    );
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    await screen.findByText("Nein");
    screen.getByText("Action failed");
    expect(onOpenChange).not.toHaveBeenCalled();
    expect((screen.getByLabelText("Titel") as HTMLInputElement).value).toBe("Eingabe");
  });

  test("typeToConfirm without content asks the system with a text field; a wrong word keeps the dialog open", async () => {
    const prompt = mock((..._args: unknown[]) => {});
    Object.defineProperty(Alert, "prompt", { value: prompt, configurable: true, writable: true });
    const onConfirm = mock(() => {});
    const onOpenChange = mock((_open: boolean) => {});
    render(
      withToasts(
        <NativeDialog
          open
          onOpenChange={onOpenChange}
          title="t"
          typeToConfirm="löschen"
          onConfirm={onConfirm}
        />,
      ),
    );
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(screen.queryByLabelText("Type “löschen” to confirm")).toBeNull();
    const confirmButton = (call: number): { onPress?: (typed?: string) => void } => {
      const buttons: unknown = prompt.mock.calls[call]?.[2];
      return Array.isArray(buttons) ? (buttons[1] ?? {}) : {};
    };
    confirmButton(0).onPress?.("lösch");
    expect(onConfirm).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(prompt).toHaveBeenCalledTimes(2);
    await act(async () => confirmButton(1).onPress?.("löschen"));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  test("hideCancel leaves out the cancel button", () => {
    render(
      <NativeDialog open onOpenChange={() => {}} title="t" hideCancel onConfirm={() => {}}>
        <span>x</span>
      </NativeDialog>,
    );
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
  });
});

describe("Dialog native: conditional content", () => {
  for (const empty of [null, false]) {
    test(`children=${String(empty)} still asks the system, no sheet`, () => {
      render(
        <NativeDialog open onOpenChange={() => {}} title="Löschen?" onConfirm={() => {}}>
          {empty}
        </NativeDialog>,
      );
      expect(alertSpy).toHaveBeenCalledTimes(1);
      expect(screen.queryByText("Löschen?")).toBeNull();
    });
  }
});
