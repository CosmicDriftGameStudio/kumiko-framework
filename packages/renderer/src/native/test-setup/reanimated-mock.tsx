import { mock } from "bun:test";
import { type ReactNode, useEffect, useRef } from "react";

// The real reanimated needs the native runtime. Reactions are kept so a test can feed a drag value and run them.
type Reaction = {
  prepare: () => unknown;
  react: (current: never, previous: never) => void;
  previous: unknown;
};
const reactions = new Set<Reaction>();

/** Re-evaluates every mounted reaction, as the UI thread would after the shared value changed. */
export function runReactions(): void {
  for (const reaction of reactions) {
    const current = reaction.prepare();
    const previous = reaction.previous;
    reaction.previous = current;
    Reflect.apply(reaction.react, undefined, [current, previous]);
  }
}

function useAnimatedReaction(
  prepare: () => unknown,
  react: (current: never, previous: never) => void,
): void {
  const latest = useRef<Reaction>({ prepare, react, previous: null });
  latest.current.prepare = prepare;
  latest.current.react = react;
  useEffect(() => {
    const reaction = latest.current;
    reactions.add(reaction);
    return () => {
      reactions.delete(reaction);
    };
  }, []);
}

const webEntry = Bun.resolveSync("react-native-web", import.meta.dir);
const web: { readonly View: (props: { readonly children?: ReactNode }) => ReactNode } =
  await import(webEntry);

mock.module("react-native-reanimated", () => ({
  default: { View: web.View },
  useAnimatedReaction,
  useAnimatedStyle: (style: () => object) => style(),
}));
mock.module("react-native-worklets", () => ({
  scheduleOnRN: (run: (...args: never[]) => void, ...args: never[]) => run(...args),
}));
