import { mock } from "bun:test";
import { createContext, type ReactNode } from "react";

type Insets = {
  readonly top: number;
  readonly left: number;
  readonly right: number;
  readonly bottom: number;
};

const NO_INSETS: Insets = { top: 0, left: 0, right: 0, bottom: 0 };
let insets = NO_INSETS;

function Passthrough({ children }: { readonly children?: ReactNode }): ReactNode {
  return children;
}

// Registered once for the whole test process: @react-navigation/elements imports several of these
// exports by name, so a partial mock breaks whichever file loads the sheet host next, and mocking
// again evicts importers that are already loaded, which then hold other contexts than the
// rendered tree (oven-sh/bun#51180).
mock.module("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => insets,
  useSafeAreaFrame: () => ({ x: 0, y: 0, width: 390, height: 844 }),
  initialWindowMetrics: null,
  SafeAreaInsetsContext: createContext(null),
  SafeAreaFrameContext: createContext(null),
  SafeAreaProvider: Passthrough,
  SafeAreaView: Passthrough,
}));

export function mockSafeAreaContext(next: Insets = NO_INSETS): void {
  insets = next;
}
