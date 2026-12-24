import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import { type ComponentProps, type ReactNode, useState } from "react";
import { act, fireEvent, render, screen, waitFor } from "../../web/__tests__/test-utils.tsx";
import type { BiometricResult } from "../system-controls.ts";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";
import { setPlatform } from "./native-test-utils.tsx";

mockSafeAreaContext({ top: 0, left: 0, right: 0, bottom: 0 });
const { AppLock, untilLocked } = await import("../app-lock.tsx");
const { NativeDialog } = await import("../dialog.tsx");
const { showNativeConfirm } = await import("../confirm.ts");
const { Alert, Platform, Text, TextInput, View } = await import("react-native");
type AppStateStatus = import("react-native").AppStateStatus;

const AWAY_LIMIT_MS = 60_000;

function LockLayer({ children }: { readonly children: ReactNode }): ReactNode {
  return <View testID="lock-layer">{children}</View>;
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

type LockSetup = Pick<Partial<ComponentProps<typeof AppLock>>, "lockedAtStart" | "Overlay"> & {
  /** What the biometric prompts end with, in order; the last one repeats. */
  readonly answers?: readonly BiometricResult[];
};

/** An app behind the lock; its clock and foreground state move only by hand. */
function renderLock({ answers = ["success"], lockedAtStart = false, ...props }: LockSetup = {}) {
  const listeners = new Set<(state: AppStateStatus) => void>();
  let monotonicMs = 1_000;
  let wallMs = Date.UTC(2026, 11, 16, 22, 0, 0);
  const events = { prompts: 0, signedOut: 0, unavailable: 0 };
  const duringPrompt = { current: () => {} };
  const authenticate = async () => {
    const answer = answers[events.prompts] ?? answers.at(-1) ?? "success";
    events.prompts += 1;
    duringPrompt.current();
    return answer;
  };
  const app = (target: string) => (
    <AppLock
      biometrics={{ isAvailable: async () => true, authenticate }}
      afterSeconds={AWAY_LIMIT_MS / 1000}
      lockedAtStart={lockedAtStart}
      appName="Field Notes"
      clock={() => ({ monotonicMs, wallMs })}
      subscribeAppState={(listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      }}
      onSignOut={() => {
        events.signedOut += 1;
      }}
      onUnavailable={() => {
        events.unavailable += 1;
      }}
      {...props}
    >
      <Draft target={target} />
    </AppLock>
  );
  const view = render(app("home"));
  const change = (state: AppStateStatus) =>
    act(() => {
      for (const listener of listeners) listener(state);
    });
  const advance = (ms: number, wallDeltaMs = ms) => {
    monotonicMs += ms;
    wallMs += wallDeltaMs;
  };
  const leaveFor = (ms: number) => {
    change("inactive");
    change("background");
    advance(ms);
    change("active");
  };
  const showTarget = (target: string) => view.rerender(app(target));
  return { events, duringPrompt, change, advance, leaveFor, showTarget };
}

const locked = () => screen.getByTestId("app-lock");
const notLocked = () => expect(screen.queryByTestId("app-lock")).toBeNull();
const promptCancelled = () => screen.findByTestId("app-lock-cancelled");
const type = (value: string) =>
  fireEvent.change(screen.getByTestId("draft"), { target: { value } });
const hiddenPart = () => screen.getByTestId("draft").closest("[aria-hidden='true']");
const layerAround = (testId: string) =>
  screen.getByTestId(testId).closest("[data-testid='lock-layer']");

async function unlock(): Promise<void> {
  await userEvent.setup().click(screen.getByTestId("app-lock-unlock"));
  await waitFor(notLocked);
}

describe("app lock", () => {
  test("a restored session starts locked and the prompt opens by itself once", async () => {
    const { events } = renderLock({ lockedAtStart: true });
    locked();
    screen.getByText("Field Notes");
    await waitFor(notLocked);
    expect(events.prompts).toBe(1);
  });

  test("right after a sign-in there is no lock", () => {
    const { events } = renderLock();
    notLocked();
    expect(events.prompts).toBe(0);
  });

  test("leaving the foreground covers the app, a short absence only lifts the cover", () => {
    const { change, advance, events } = renderLock();
    change("inactive");
    screen.getByTestId("app-cover");
    expect(screen.queryByTestId("lock-layer")).toBeNull();
    expect(hiddenPart()).not.toBeNull();
    advance(AWAY_LIMIT_MS - 1000);
    change("active");
    expect(screen.queryByTestId("app-cover")).toBeNull();
    notLocked();
    expect(events.prompts).toBe(0);
  });

  test("after the given time away the lock asks again", async () => {
    const { leaveFor, events } = renderLock({ answers: ["cancelled"] });
    leaveFor(AWAY_LIMIT_MS);
    locked();
    await promptCancelled();
    expect(events.prompts).toBe(1);
  });

  test("a wall clock set back does not shorten the absence", () => {
    const { change, advance } = renderLock({ answers: ["cancelled"] });
    change("background");
    advance(AWAY_LIMIT_MS, -60 * 60 * 1000);
    change("active");
    locked();
  });

  test("the content stays mounted and hidden from screen readers behind the lock", async () => {
    const { leaveFor } = renderLock({ answers: ["cancelled", "success"] });
    type("half a sentence");
    leaveFor(AWAY_LIMIT_MS);
    await promptCancelled();
    expect(hiddenPart()).not.toBeNull();
    await unlock();
    screen.getByDisplayValue("half a sentence");
    expect(hiddenPart()).toBeNull();
  });

  test("a notification opened while locked shows its screen after unlocking", async () => {
    const { showTarget } = renderLock({ lockedAtStart: true, answers: ["cancelled", "success"] });
    await promptCancelled();
    showTarget("ticket 42");
    locked();
    await unlock();
    screen.getByText("ticket 42");
  });

  test("cancelling offers sign-out", async () => {
    const { events } = renderLock({ lockedAtStart: true, answers: ["cancelled"] });
    await userEvent.setup().click(await screen.findByTestId("app-lock-sign-out"));
    expect(events.signedOut).toBe(1);
  });

  test("without biometrics or passcode the password is asked for", async () => {
    const { events } = renderLock({ lockedAtStart: true, answers: ["unavailable"] });
    await waitFor(() => expect(events.unavailable).toBe(1));
  });

  test("a layer above the system's own windows takes cover and lock page", async () => {
    const { change, leaveFor } = renderLock({
      answers: ["cancelled", "success"],
      Overlay: LockLayer,
    });
    expect(screen.queryByTestId("lock-layer")).toBeNull();
    type("open sheet text");
    change("inactive");
    expect(layerAround("app-cover")).not.toBeNull();
    expect(layerAround("draft")).toBeNull();
    change("active");
    expect(screen.queryByTestId("lock-layer")).toBeNull();
    leaveFor(AWAY_LIMIT_MS);
    await promptCancelled();
    expect(layerAround("app-lock")).not.toBeNull();
    expect(layerAround("app-lock-unlock")).not.toBeNull();
    await unlock();
    expect(screen.queryByTestId("lock-layer")).toBeNull();
    screen.getByDisplayValue("open sheet text");
  });

  test("the system prompt sending the app to inactive is no absence", async () => {
    const { duringPrompt, change, advance, leaveFor, events } = renderLock();
    duringPrompt.current = () => {
      change("inactive");
      advance(2 * AWAY_LIMIT_MS);
      change("active");
    };
    leaveFor(AWAY_LIMIT_MS);
    await waitFor(notLocked);
    expect(screen.queryByTestId("app-cover")).toBeNull();
    expect(events.prompts).toBe(1);
  });
});

/** A question whose two ways out are written down. */
function askedQuestion() {
  const calls: string[] = [];
  const confirm = () => void calls.push("confirm");
  const cancel = () => void calls.push("cancel");
  return { calls, confirm, cancel, press: untilLocked(confirm, cancel) };
}

describe("a question that is open when the lock engages", () => {
  test.each([
    ["the lock page takes the cancel path", AWAY_LIMIT_MS, ["cancel"]],
    ["a short absence still confirms", AWAY_LIMIT_MS - 1000, ["confirm"]],
  ])("%s", (_name, awayMs, outcome) => {
    const { leaveFor } = renderLock({ answers: ["cancelled"] });
    const { press, calls } = askedQuestion();
    leaveFor(awayMs);
    press();
    expect(calls).toEqual(outcome);
  });

  test("one opened over the lock page confirms only after the unlock", async () => {
    renderLock({ lockedAtStart: true, answers: ["cancelled", "success"] });
    const { calls, confirm, cancel } = askedQuestion();
    await promptCancelled();
    untilLocked(confirm, cancel)();
    expect(calls).toEqual(["cancel"]);
    await unlock();
    untilLocked(confirm, cancel)();
    expect(calls).toEqual(["cancel", "confirm"]);
  });

  test("without a lock the confirm runs with its arguments", () => {
    const received: string[] = [];
    untilLocked((word: string) => received.push(word))("delete");
    expect(received).toEqual(["delete"]);
  });
});

describe("a system question on screen when the lock engages", () => {
  const originalOs = Platform.OS;
  const originalPrompt = Object.getOwnPropertyDescriptor(Alert, "prompt");
  const promptSpy = mock((..._args: unknown[]) => {});
  let alertSpy: ReturnType<typeof spyOn<typeof Alert, "alert">>;

  beforeEach(() => {
    promptSpy.mockClear();
    alertSpy = spyOn(Alert, "alert");
    Object.defineProperty(Alert, "prompt", { value: promptSpy, configurable: true });
  });
  afterEach(() => {
    alertSpy.mockRestore();
    Object.defineProperty(Platform, "OS", { value: originalOs, configurable: true });
    if (originalPrompt) Object.defineProperty(Alert, "prompt", originalPrompt);
    else Reflect.deleteProperty(Alert, "prompt");
  });

  /** Presses the confirm button of the newest question, with the word typed into a prompt. */
  function pressConfirm(typed?: string): void {
    const asked = typed === undefined ? alertSpy : promptSpy;
    const buttons: unknown = asked.mock.lastCall?.[2];
    const button: unknown = Array.isArray(buttons) ? buttons[1] : undefined;
    const isButton = button instanceof Object && "onPress" in button;
    if (!isButton || typeof button.onPress !== "function") throw new Error("no confirm button");
    const { onPress } = button;
    act(() => onPress(typed));
  }

  function openDialog() {
    const events: string[] = [];
    render(
      <NativeDialog
        open
        onOpenChange={(open) => events.push(`open:${open}`)}
        title="Delete?"
        onConfirm={() => void events.push("confirm")}
      />,
    );
    return events;
  }

  function openConfirm(typeToConfirm?: string) {
    const { calls, confirm, cancel } = askedQuestion();
    const labels = { title: "Delete?", confirmLabel: "Delete", destructive: true };
    const spec = { ...labels, typeToConfirm, onConfirm: confirm, onCancel: cancel };
    showNativeConfirm(spec, (key) => key);
    return calls;
  }

  test("confirming the dialog then neither confirms nor leaves it open", () => {
    const { leaveFor } = renderLock({ answers: ["cancelled"] });
    const events = openDialog();
    leaveFor(AWAY_LIMIT_MS);
    pressConfirm();
    expect(events).toEqual(["open:false"]);
  });

  test("confirming the dialog without a lock confirms", async () => {
    const events = openDialog();
    pressConfirm();
    await waitFor(() => expect(events).toEqual(["confirm", "open:false"]));
  });

  test.each([
    { question: "Android dialog", os: "android" },
    { question: "iOS alert", os: "ios" },
    { question: "iOS word prompt", os: "ios", word: "delete" },
  ] as const)("the $question takes the cancel path", ({ os, ...asked }) => {
    setPlatform(os);
    const word = "word" in asked ? asked.word : undefined;
    const { leaveFor } = renderLock({ answers: [word ? "success" : "cancelled"] });
    const calls = openConfirm(word);
    leaveFor(AWAY_LIMIT_MS);
    pressConfirm(word);
    expect(calls).toEqual(["cancel"]);
  });

  test("the iOS word prompt repeated after a wrong word still honours the lock", async () => {
    setPlatform("ios");
    const { leaveFor } = renderLock();
    const calls = openConfirm("delete");
    pressConfirm("wrong");
    expect(promptSpy).toHaveBeenCalledTimes(2);
    leaveFor(AWAY_LIMIT_MS);
    await waitFor(notLocked);
    pressConfirm("delete");
    expect(calls).toEqual(["cancel"]);
  });

  test("without a lock the iOS word prompt confirms the right word", () => {
    setPlatform("ios");
    const calls = openConfirm("delete");
    pressConfirm("Delete");
    expect(calls).toEqual(["confirm"]);
  });
});
