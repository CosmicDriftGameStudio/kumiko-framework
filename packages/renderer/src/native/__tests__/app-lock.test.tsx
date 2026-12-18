import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { act, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ComponentType, type ReactNode, useState } from "react";
import { cleanup, render, screen, waitFor } from "../../web/__tests__/test-utils.tsx";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

await import("../test-setup/react-native-web-alias.ts");
mockSafeAreaContext({ top: 0, left: 0, right: 0, bottom: 0 });
const { AppLock, untilLocked } = await import("../app-lock.tsx");
const { NativeDialog } = await import("../dialog.tsx");
const { Alert, Platform } = await import("react-native");
const { showNativeConfirm } = await import("../confirm.ts");
const { TextInput, Text, View } = await import("react-native");
type AppStateStatus = import("react-native").AppStateStatus;
type BiometricResult = import("../system-controls.ts").BiometricResult;
type LockClockReading = import("../app-lock.tsx").LockClockReading;

afterEach(cleanup);

const AFTER_SECONDS = 60;

function LockLayer({ children }: { readonly children: ReactNode }): ReactNode {
  return <View testID="lock-layer">{children}</View>;
}

function fakeAppState(): {
  readonly subscribe: (listener: (state: AppStateStatus) => void) => () => void;
  readonly change: (state: AppStateStatus) => void;
} {
  const listeners = new Set<(state: AppStateStatus) => void>();
  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    change: (state) => {
      act(() => {
        for (const listener of listeners) listener(state);
      });
    },
  };
}

function fakeClock(): {
  readonly read: () => LockClockReading;
  readonly advance: (ms: number, wallMs?: number) => void;
} {
  let monotonicMs = 1_000;
  let wallMs = Date.UTC(2026, 11, 16, 22, 0, 0);
  return {
    read: () => ({ monotonicMs, wallMs }),
    advance: (ms, wallDeltaMs = ms) => {
      monotonicMs += ms;
      wallMs += wallDeltaMs;
    },
  };
}

function biometricsAnswering(
  answers: readonly BiometricResult[],
  duringPrompt: { current: () => void },
): {
  readonly calls: () => number;
  readonly biometrics: import("../system-controls.ts").NativeBiometrics;
} {
  let calls = 0;
  return {
    calls: () => calls,
    biometrics: {
      isAvailable: async () => true,
      authenticate: async () => {
        const answer = answers[Math.min(calls, answers.length - 1)] ?? "success";
        calls += 1;
        duringPrompt.current();
        return answer;
      },
    },
  };
}

function Draft({ target }: { readonly target: string }) {
  const [text, setText] = useState("");
  return (
    <>
      <TextInput testID="draft" value={text} onChangeText={setText} />
      <Text testID="screen">{target}</Text>
    </>
  );
}

function renderLock(options: {
  readonly lockedAtStart: boolean;
  readonly answers: BiometricResult[];
  readonly target?: string;
  readonly Overlay?: ComponentType<{ readonly children: ReactNode }>;
}) {
  const appState = fakeAppState();
  const clock = fakeClock();
  const duringPrompt = { current: () => {} };
  const auth = biometricsAnswering(options.answers, duringPrompt);
  const events = { signedOut: 0, unavailable: 0 };
  const props = {
    biometrics: auth.biometrics,
    afterSeconds: AFTER_SECONDS,
    lockedAtStart: options.lockedAtStart,
    appName: "Field Notes",
    ...(options.Overlay !== undefined && { Overlay: options.Overlay }),
    clock: clock.read,
    subscribeAppState: appState.subscribe,
    onSignOut: () => {
      events.signedOut += 1;
    },
    onUnavailable: () => {
      events.unavailable += 1;
    },
  };
  const view = render(
    <AppLock {...props}>
      <Draft target={options.target ?? "home"} />
    </AppLock>,
  );
  const rerenderTarget = (target: string) =>
    view.rerender(
      <AppLock {...props}>
        <Draft target={target} />
      </AppLock>,
    );
  return { appState, clock, auth, events, rerenderTarget, duringPrompt };
}

function leaveFor(lock: ReturnType<typeof renderLock>, ms: number): void {
  lock.appState.change("inactive");
  lock.appState.change("background");
  lock.clock.advance(ms);
  lock.appState.change("active");
}

describe("app lock", () => {
  test("a restored session starts locked and the prompt opens by itself once", async () => {
    const lock = renderLock({ lockedAtStart: true, answers: ["success"] });
    screen.getByTestId("app-lock");
    screen.getByText("Field Notes");
    await waitFor(() => expect(screen.queryByTestId("app-lock")).toBeNull());
    expect(lock.auth.calls()).toBe(1);
  });

  test("right after a sign-in there is no lock", () => {
    const lock = renderLock({ lockedAtStart: false, answers: ["success"] });
    expect(screen.queryByTestId("app-lock")).toBeNull();
    expect(lock.auth.calls()).toBe(0);
  });

  test("leaving the foreground covers the app, and a short absence only lifts the cover", () => {
    const lock = renderLock({ lockedAtStart: false, answers: ["success"] });
    lock.appState.change("inactive");
    screen.getByTestId("app-cover");
    expect(screen.getByTestId("draft").closest("[aria-hidden='true']")).not.toBeNull();
    lock.clock.advance((AFTER_SECONDS - 1) * 1000);
    lock.appState.change("active");
    expect(screen.queryByTestId("app-cover")).toBeNull();
    expect(screen.queryByTestId("app-lock")).toBeNull();
    expect(lock.auth.calls()).toBe(0);
  });

  test("after the given time away the lock asks again", async () => {
    const lock = renderLock({ lockedAtStart: false, answers: ["cancelled"] });
    leaveFor(lock, AFTER_SECONDS * 1000);
    screen.getByTestId("app-lock");
    await screen.findByTestId("app-lock-cancelled");
    expect(lock.auth.calls()).toBe(1);
  });

  test("a wall clock set back does not shorten the absence", () => {
    const lock = renderLock({ lockedAtStart: false, answers: ["cancelled"] });
    lock.appState.change("background");
    lock.clock.advance(AFTER_SECONDS * 1000, -60 * 60 * 1000);
    lock.appState.change("active");
    screen.getByTestId("app-lock");
  });

  test("the content stays mounted and hidden from screen readers behind the lock", async () => {
    const lock = renderLock({ lockedAtStart: false, answers: ["cancelled", "success"] });
    fireEvent.change(screen.getByTestId("draft"), { target: { value: "half a sentence" } });
    leaveFor(lock, AFTER_SECONDS * 1000);
    await screen.findByTestId("app-lock-cancelled");
    expect(screen.getByTestId("draft").closest("[aria-hidden='true']")).not.toBeNull();
    await userEvent.setup().click(screen.getByTestId("app-lock-unlock"));
    await waitFor(() => expect(screen.queryByTestId("app-lock")).toBeNull());
    screen.getByDisplayValue("half a sentence");
    expect(screen.getByTestId("draft").closest("[aria-hidden='true']")).toBeNull();
  });

  test("a notification opened while locked shows its screen after unlocking", async () => {
    const lock = renderLock({ lockedAtStart: true, answers: ["cancelled", "success"] });
    await screen.findByTestId("app-lock-cancelled");
    lock.rerenderTarget("ticket 42");
    screen.getByTestId("app-lock");
    await userEvent.setup().click(screen.getByTestId("app-lock-unlock"));
    await waitFor(() => expect(screen.queryByTestId("app-lock")).toBeNull());
    screen.getByText("ticket 42");
  });

  test("cancelling offers sign-out", async () => {
    const lock = renderLock({ lockedAtStart: true, answers: ["cancelled"] });
    await userEvent.setup().click(await screen.findByTestId("app-lock-sign-out"));
    expect(lock.events.signedOut).toBe(1);
  });

  test("without biometrics or passcode the password is asked for", async () => {
    const lock = renderLock({ lockedAtStart: true, answers: ["unavailable"] });
    await waitFor(() => expect(lock.events.unavailable).toBe(1));
  });

  test("with a layer above the system's own windows, cover and lock page live in it and not in the page", async () => {
    const lock = renderLock({
      lockedAtStart: false,
      answers: ["cancelled", "success"],
      Overlay: LockLayer,
    });
    expect(screen.queryByTestId("lock-layer")).toBeNull();
    fireEvent.change(screen.getByTestId("draft"), { target: { value: "open sheet text" } });
    lock.appState.change("inactive");
    expect(screen.getByTestId("app-cover").closest("[data-testid='lock-layer']")).not.toBeNull();
    expect(screen.getByTestId("draft").closest("[data-testid='lock-layer']")).toBeNull();
    lock.appState.change("active");
    expect(screen.queryByTestId("lock-layer")).toBeNull();
    leaveFor(lock, AFTER_SECONDS * 1000);
    await screen.findByTestId("app-lock-cancelled");
    expect(screen.getByTestId("app-lock").closest("[data-testid='lock-layer']")).not.toBeNull();
    expect(
      screen.getByTestId("app-lock-unlock").closest("[data-testid='lock-layer']"),
    ).not.toBeNull();
    await userEvent.setup().click(screen.getByTestId("app-lock-unlock"));
    await waitFor(() => expect(screen.queryByTestId("lock-layer")).toBeNull());
    screen.getByDisplayValue("open sheet text");
  });

  test("without a layer the cover is a view in the page as before", () => {
    const lock = renderLock({ lockedAtStart: false, answers: ["success"] });
    lock.appState.change("inactive");
    screen.getByTestId("app-cover");
    expect(screen.queryByTestId("lock-layer")).toBeNull();
  });

  test("the system prompt sending the app to inactive is no absence", async () => {
    const lock = renderLock({ lockedAtStart: false, answers: ["success"] });
    lock.duringPrompt.current = () => {
      lock.appState.change("inactive");
      lock.clock.advance(2 * AFTER_SECONDS * 1000);
      lock.appState.change("active");
    };
    leaveFor(lock, AFTER_SECONDS * 1000);
    await waitFor(() => expect(screen.queryByTestId("app-lock")).toBeNull());
    expect(screen.queryByTestId("app-cover")).toBeNull();
    expect(lock.auth.calls()).toBe(1);
  });
});

describe("a system question that is open when the lock engages", () => {
  test("its confirm does nothing after the lock page engaged and the cancel path runs", () => {
    const lock = renderLock({ lockedAtStart: false, answers: ["cancelled"] });
    const calls: string[] = [];
    const confirm = untilLocked(
      () => calls.push("confirm"),
      () => calls.push("cancel"),
    );
    leaveFor(lock, AFTER_SECONDS * 1000);
    confirm();
    expect(calls).toEqual(["cancel"]);
  });

  test("a question opened while the lock page is up does not confirm, and does after the unlock", async () => {
    renderLock({ lockedAtStart: true, answers: ["cancelled", "success"] });
    const calls: string[] = [];
    const press = (): void =>
      untilLocked(
        () => calls.push("confirm"),
        () => calls.push("cancel"),
      )();
    await screen.findByTestId("app-lock-cancelled");
    press();
    expect(calls).toEqual(["cancel"]);
    await userEvent.setup().click(screen.getByTestId("app-lock-unlock"));
    await waitFor(() => expect(screen.queryByTestId("app-lock")).toBeNull());
    press();
    expect(calls).toEqual(["cancel", "confirm"]);
  });

  test("without a lock the confirm runs with its arguments", () => {
    const received: string[] = [];
    untilLocked((word: string) => received.push(word))("delete");
    expect(received).toEqual(["delete"]);
  });

  test("a short absence only covers the app and the confirm still runs", () => {
    const lock = renderLock({ lockedAtStart: false, answers: ["success"] });
    const calls: string[] = [];
    const confirm = untilLocked(
      () => calls.push("confirm"),
      () => calls.push("cancel"),
    );
    leaveFor(lock, (AFTER_SECONDS - 1) * 1000);
    confirm();
    expect(calls).toEqual(["confirm"]);
  });

  describe("in the dialog", () => {
    type AlertButton = { readonly text?: string; readonly onPress?: () => void };
    let alertSpy: ReturnType<typeof spyOn<typeof Alert, "alert">>;
    beforeEach(() => {
      alertSpy = spyOn(Alert, "alert");
    });
    afterEach(() => alertSpy.mockRestore());

    function confirmButton(): AlertButton {
      const buttons: unknown = alertSpy.mock.calls[0]?.[2];
      const button = Array.isArray(buttons) ? buttons[1] : undefined;
      if (button === undefined) throw new Error("the alert has no confirm button");
      return button;
    }

    test("confirming after the lock engaged neither confirms nor leaves the dialog open", () => {
      const lock = renderLock({ lockedAtStart: false, answers: ["cancelled"] });
      const events: string[] = [];
      render(
        <NativeDialog
          open
          onOpenChange={(open) => events.push(`open:${open}`)}
          title="Delete?"
          onConfirm={() => {
            events.push("confirm");
          }}
        />,
      );
      leaveFor(lock, AFTER_SECONDS * 1000);
      act(() => confirmButton().onPress?.());
      expect(events).toEqual(["open:false"]);
    });

    test("confirming without a lock confirms", async () => {
      const events: string[] = [];
      render(
        <NativeDialog
          open
          onOpenChange={() => {}}
          title="Delete?"
          onConfirm={() => {
            events.push("confirm");
          }}
        />,
      );
      act(() => confirmButton().onPress?.());
      await waitFor(() => expect(events).toEqual(["confirm"]));
    });
  });
});

describe("a question from showNativeConfirm when the lock engages", () => {
  type Button = { readonly text?: string; readonly onPress?: (typed?: string) => void };
  const originalOs = Platform.OS;
  const originalPrompt: unknown = Reflect.get(Alert, "prompt");
  const promptSpy = mock((..._args: unknown[]) => {});
  const translate = (key: string): string => key;
  let alertSpy: ReturnType<typeof spyOn<typeof Alert, "alert">>;

  function setOs(os: "ios" | "android"): void {
    Object.defineProperty(Platform, "OS", { value: os, configurable: true });
  }

  function confirmOf(calls: readonly (readonly unknown[])[], call: number): Button {
    const buttons: unknown = calls[call]?.[2];
    const button = Array.isArray(buttons) ? buttons[1] : undefined;
    if (button === undefined) throw new Error("the question has no confirm button");
    return button;
  }

  function spec(events: string[], typeToConfirm?: string) {
    return {
      title: "Delete?",
      confirmLabel: "Delete",
      destructive: true,
      typeToConfirm,
      onConfirm: () => events.push("confirm"),
      onCancel: () => events.push("cancel"),
    };
  }

  beforeEach(() => {
    promptSpy.mockClear();
    alertSpy = spyOn(Alert, "alert");
    Object.defineProperty(Alert, "prompt", {
      value: promptSpy,
      configurable: true,
      writable: true,
    });
  });
  afterEach(() => {
    alertSpy.mockRestore();
    Object.defineProperty(Platform, "OS", { value: originalOs, configurable: true });
    Object.defineProperty(Alert, "prompt", {
      value: originalPrompt,
      configurable: true,
      writable: true,
    });
  });

  test("the Android dialog does not confirm after the lock engaged and takes the cancel path", () => {
    setOs("android");
    const lock = renderLock({ lockedAtStart: false, answers: ["cancelled"] });
    const events: string[] = [];
    showNativeConfirm(spec(events), translate);
    leaveFor(lock, AFTER_SECONDS * 1000);
    act(() => confirmOf(alertSpy.mock.calls, 0).onPress?.());
    expect(events).toEqual(["cancel"]);
  });

  test("the iOS alert does not confirm after the lock engaged and takes the cancel path", () => {
    setOs("ios");
    const lock = renderLock({ lockedAtStart: false, answers: ["cancelled"] });
    const events: string[] = [];
    showNativeConfirm(spec(events), translate);
    leaveFor(lock, AFTER_SECONDS * 1000);
    act(() => confirmOf(alertSpy.mock.calls, 0).onPress?.());
    expect(events).toEqual(["cancel"]);
  });

  test("the iOS word prompt does not confirm after the lock engaged, even once unlocked", () => {
    setOs("ios");
    const lock = renderLock({ lockedAtStart: false, answers: ["success"] });
    const events: string[] = [];
    showNativeConfirm(spec(events, "delete"), translate);
    leaveFor(lock, AFTER_SECONDS * 1000);
    act(() => confirmOf(promptSpy.mock.calls, 0).onPress?.("delete"));
    expect(events).toEqual(["cancel"]);
  });

  test("the iOS word prompt repeated after a wrong word still honours a lock engaged in between", async () => {
    setOs("ios");
    const lock = renderLock({ lockedAtStart: false, answers: ["success"] });
    const events: string[] = [];
    showNativeConfirm(spec(events, "delete"), translate);
    act(() => confirmOf(promptSpy.mock.calls, 0).onPress?.("wrong"));
    expect(promptSpy.mock.calls).toHaveLength(2);
    leaveFor(lock, AFTER_SECONDS * 1000);
    await waitFor(() => expect(screen.queryByTestId("app-lock")).toBeNull());
    act(() => confirmOf(promptSpy.mock.calls, 1).onPress?.("delete"));
    expect(events).toEqual(["cancel"]);
  });

  test("without a lock the iOS word prompt confirms the right word", () => {
    setOs("ios");
    const events: string[] = [];
    showNativeConfirm(spec(events, "delete"), translate);
    act(() => confirmOf(promptSpy.mock.calls, 0).onPress?.("Delete"));
    expect(events).toEqual(["confirm"]);
  });
});
