import { mock } from "bun:test";
import { createContext, type ReactNode } from "react";

type Insets = {
  readonly top: number;
  readonly left: number;
  readonly right: number;
  readonly bottom: number;
};

const NO_INSETS: Insets = { top: 0, left: 0, right: 0, bottom: 0 };

function Passthrough({ children }: { readonly children?: ReactNode }): ReactNode {
  return children;
}

/**
 * Replaces react-native-safe-area-context for the whole test process. mock.module is process-wide
 * and @react-navigation/elements imports several of these exports by name, so a partial mock in one
 * file breaks the import in whichever file loads the sheet host next.
 */
export function mockSafeAreaContext(insets: Insets = NO_INSETS): void {
  mock.module("react-native-safe-area-context", () => ({
    useSafeAreaInsets: () => insets,
    useSafeAreaFrame: () => ({ x: 0, y: 0, width: 390, height: 844 }),
    initialWindowMetrics: null,
    SafeAreaInsetsContext: createContext(null),
    SafeAreaFrameContext: createContext(null),
    SafeAreaProvider: Passthrough,
    SafeAreaView: Passthrough,
  }));
}
