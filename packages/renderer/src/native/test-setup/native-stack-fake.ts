import { mock } from "bun:test";
import { createElement, type ReactNode } from "react";

// Method syntax makes the parameter bivariant, so stand-ins with narrower props fit without a cast.
type LooseComponent = { render(props: object): ReactNode }["render"];

type StackRenderers = {
  readonly navigator: (props: object) => ReactNode;
  readonly screen: (props: object) => ReactNode;
};

// navigation.tsx builds its Stack once, when it is first imported; a per-file fake would stay bound to whichever
// file loaded it first. The module always gets these dispatchers, and each file's tests switch the behavior.
let active: StackRenderers | undefined;

function Navigator(props: object): ReactNode {
  return active?.navigator(props) ?? null;
}
function Screen(props: object): ReactNode {
  return active?.screen(props) ?? null;
}

/** Registers the process-wide fake of the native stack (the real one needs native modules). */
export function mockNativeStack(): void {
  mock.module("@react-navigation/native-stack", () => ({
    createNativeStackNavigator: () => ({ Navigator, Screen }),
  }));
}

/** Makes the given stand-ins answer; call from `beforeAll`. */
export function activateNativeStack(stack: {
  readonly Navigator: LooseComponent;
  readonly Screen: LooseComponent;
}): void {
  active = {
    navigator: (props) => createElement(stack.Navigator, props),
    screen: (props) => createElement(stack.Screen, props),
  };
}

/** Call from `afterAll` so later files in the same process never see this file's stand-ins. */
export function deactivateNativeStack(): void {
  active = undefined;
}
