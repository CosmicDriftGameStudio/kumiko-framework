import { afterEach, expect, spyOn, test } from "bun:test";
import type { ReactNode } from "react";
import { BackHandler, Platform, Pressable, Text } from "react-native";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "../../web/__tests__/test-utils.tsx";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

mockSafeAreaContext({ top: 0, left: 0, right: 0, bottom: 0 });

await import("../test-setup/react-native-web-alias.ts");
const { KumikoNativeRoot } = await import("../kumiko-native-root.tsx");

const SERVER = "https://srv.test";

let fetchSpy: { readonly mockRestore: () => void } | undefined;
afterEach(() => {
  cleanup();
  fetchSpy?.mockRestore();
  fetchSpy = undefined;
});

function Welcome({ openSignIn }: { readonly openSignIn: () => void }): ReactNode {
  return (
    <Pressable testID="welcome" onPress={openSignIn}>
      <Text>Welcome</Text>
    </Pressable>
  );
}

test("without a session the app's own page shows, and the sign-in leads back to it", () => {
  render(<KumikoNativeRoot serverUrl={SERVER} signedOutHome={Welcome} />);
  expect(screen.queryByTestId("login-email")).toBeNull();

  fireEvent.click(screen.getByTestId("welcome"));
  screen.getByTestId("login-email");

  fireEvent.click(screen.getByTestId("login-back"));
  screen.getByTestId("welcome");
});

test("without a page of its own the app starts on the sign-in, which leads nowhere back", () => {
  render(<KumikoNativeRoot serverUrl={SERVER} />);
  screen.getByTestId("login-email");
  expect(screen.queryByTestId("login-back")).toBeNull();
});

test("a session the server ended goes straight to the sign-in", async () => {
  fetchSpy = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(async () => new Response("{}", { status: 401 }), {
      preconnect: fetch.preconnect,
    }),
  );
  const secureStorage = {
    getItem: async () => "old-token",
    setItem: async () => {},
    removeItem: async () => {},
  };
  render(
    <KumikoNativeRoot
      serverUrl={SERVER}
      signedOutHome={Welcome}
      systemControls={{ secureStorage }}
    />,
  );
  await waitFor(() => screen.getByTestId("login-session-expired"));
});

test("the Android back key closes an inner step first, then the sign-in", () => {
  const previousOs = Platform.OS;
  Platform.OS = "android";
  let press: ((event: never) => boolean | null | undefined) | undefined;
  const listen = spyOn(BackHandler, "addEventListener").mockImplementation((_event, handler) => {
    press = handler;
    return { remove: () => {} };
  });
  try {
    render(
      <KumikoNativeRoot
        serverUrl={SERVER}
        signedOutHome={Welcome}
        accountActions={{ signUp: true }}
      />,
    );
    fireEvent.click(screen.getByTestId("welcome"));
    fireEvent.click(screen.getByTestId("login-sign-up"));
    expect(screen.queryByTestId("login-email")).toBeNull();

    act(() => {
      expect(press?.(undefined as never)).toBe(true);
    });
    screen.getByTestId("login-email");

    act(() => {
      expect(press?.(undefined as never)).toBe(true);
    });
    screen.getByTestId("welcome");
  } finally {
    listen.mockRestore();
    Platform.OS = previousOs;
  }
});
