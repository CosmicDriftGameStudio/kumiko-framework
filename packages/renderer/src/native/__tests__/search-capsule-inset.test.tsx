import { afterEach, describe, expect, test } from "bun:test";
import type { ReactNode } from "react";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

mockSafeAreaContext({ top: 0, left: 0, right: 0, bottom: 34 });
await import("../test-setup/react-native-web-alias.ts");
const { Platform } = await import("react-native");
const { useSearchCapsuleInset } = await import("../search-capsule-inset.ts");
const { NativeThemeProvider } = await import("../theme.tsx");
const { COLORS } = await import("../palette.ts");

const originalOs = Platform.OS;
afterEach(() => {
  cleanup();
  Object.defineProperty(Platform, "OS", { value: originalOs, configurable: true });
});

function Probe({ hasSearch }: { readonly hasSearch: boolean }): ReactNode {
  return <span data-testid="inset">{useSearchCapsuleInset(hasSearch)}</span>;
}

function inset(os: "ios" | "android", brandLook: boolean, hasSearch: boolean): string | null {
  Object.defineProperty(Platform, "OS", { value: os, configurable: true });
  render(
    <NativeThemeProvider theme={{ ...COLORS, brandLook }}>
      <Probe hasSearch={hasSearch} />
    </NativeThemeProvider>,
  );
  return screen.getByTestId("inset").textContent;
}

describe("the room below a page for the floating search capsule", () => {
  test("the iPhone system look with a search leaves the capsule height, without the safe area the scroll view adds itself", () => {
    expect(inset("ios", false, true)).toBe("64");
  });

  test("no search, the brand look and Android leave no room", () => {
    expect(inset("ios", false, false)).toBe("0");
    cleanup();
    expect(inset("ios", true, true)).toBe("0");
    cleanup();
    expect(inset("android", false, true)).toBe("0");
  });
});
