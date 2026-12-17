import { afterEach, expect, spyOn, test } from "bun:test";
import type { ReactNode } from "react";
import { BackHandler, Dimensions, Platform, Pressable, Text } from "react-native";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "../../web/__tests__/test-utils.tsx";
import { mockNativeStack } from "../test-setup/native-stack-fake.ts";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

mockSafeAreaContext({ top: 0, left: 0, right: 0, bottom: 0 });

mockNativeStack();
await import("../test-setup/react-native-web-alias.ts");
const { KumikoNativeRoot } = await import("../kumiko-native-root.tsx");
const { settledEndReason } = await import("../kumiko-native-app.tsx");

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

function SignUpWelcome({ openSignUp }: { readonly openSignUp: () => void }): ReactNode {
  return (
    <Pressable testID="start-free" onPress={openSignUp}>
      <Text>Start free</Text>
    </Pressable>
  );
}

test("openSignUp leads straight to the sign-up page", () => {
  render(
    <KumikoNativeRoot
      serverUrl={SERVER}
      signedOutHome={SignUpWelcome}
      accountActions={{ signUp: true }}
    />,
  );
  fireEvent.click(screen.getByTestId("start-free"));
  expect(screen.queryByTestId("login-email")).toBeNull();
  expect(screen.getByTestId("email-request-intro").textContent).toContain("activation link");
});

test("from the directly opened sign-up the arrow leads back to the start page", () => {
  render(
    <KumikoNativeRoot
      serverUrl={SERVER}
      signedOutHome={SignUpWelcome}
      accountActions={{ signUp: true }}
    />,
  );
  fireEvent.click(screen.getByTestId("start-free"));
  expect(screen.getByTestId("email-request-back").getAttribute("aria-label")).toBe("Back");
  fireEvent.click(screen.getByTestId("email-request-back"));
  screen.getByTestId("start-free");
});

test("from the directly opened sign-up the Android back key leads back to the start page", () => {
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
        signedOutHome={SignUpWelcome}
        accountActions={{ signUp: true }}
      />,
    );
    fireEvent.click(screen.getByTestId("start-free"));
    act(() => {
      expect(press?.(undefined as never)).toBe(true);
    });
    screen.getByTestId("start-free");
  } finally {
    listen.mockRestore();
    Platform.OS = previousOs;
  }
});

test("from the directly opened sign-up, having an account leads to the sign-in", () => {
  render(
    <KumikoNativeRoot
      serverUrl={SERVER}
      signedOutHome={SignUpWelcome}
      signInBrand={<Text>Acme</Text>}
      accountActions={{ signUp: true }}
    />,
  );
  fireEvent.click(screen.getByTestId("start-free"));
  fireEvent.click(screen.getByTestId("email-request-have-account"));
  screen.getByTestId("login-email");
});

test("openSignUp opens the sign-in when the app has no sign-up", () => {
  render(<KumikoNativeRoot serverUrl={SERVER} signedOutHome={SignUpWelcome} />);
  fireEvent.click(screen.getByTestId("start-free"));
  screen.getByTestId("login-email");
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

test("a refused request after a password change does not turn it into an expired session", () => {
  expect(settledEndReason("password-changed", "expired")).toBe("password-changed");
  expect(settledEndReason("expired", "password-changed")).toBe("password-changed");
  expect(settledEndReason(undefined, "expired")).toBe("expired");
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

function Brand(): ReactNode {
  return <Text testID="sign-in-brand">Acme</Text>;
}

test("without signInBrand the sign-in shows no brand and no intro line", () => {
  render(<KumikoNativeRoot serverUrl={SERVER} accountActions={{ signUp: true }} />);
  expect(screen.queryByTestId("sign-in-brand")).toBeNull();
  expect(screen.queryByTestId("login-intro")).toBeNull();
  expect(screen.getByTestId("login-sign-up").textContent).toBe("Sign up for free");
});

test("with signInBrand the sign-in shows the brand, the intro and the account links", () => {
  render(
    <KumikoNativeRoot
      serverUrl={SERVER}
      signInBrand={<Brand />}
      signInBackdrop={<Text testID="sign-in-backdrop">dots</Text>}
      accountActions={{ signUp: true, resetPassword: true }}
    />,
  );
  expect(screen.getByTestId("sign-in-backdrop").textContent).toBe("dots");
  expect(screen.getByTestId("sign-in-brand").textContent).toBe("Acme");
  expect(screen.getByTestId("login-intro").textContent).toBe("Sign in to your account.");
  expect(screen.getByTestId("login-forgot-password").textContent).toBe("Forgot password?");
  expect(screen.getByTestId("login-sign-up").textContent).toBe("Sign up for free");
});

function renderAtWidth(width: number, props: { readonly brand: boolean }): void {
  const dimensions = spyOn(Dimensions, "get").mockReturnValue({
    width,
    height: 800,
    scale: 2,
    fontScale: 1,
  });
  try {
    render(
      <KumikoNativeRoot
        serverUrl={SERVER}
        {...(props.brand && { signInBrand: <Brand /> })}
        signInAside={<Text testID="aside-content">Pitch</Text>}
      />,
    );
  } finally {
    dimensions.mockRestore();
  }
}

test("with signInBrand and signInAside a wide window shows the aside beside the card", () => {
  renderAtWidth(1180, { brand: true });
  screen.getByTestId("sign-in-aside");
  screen.getByTestId("aside-content");
});

test("signInAside needs signInBrand", () => {
  renderAtWidth(1180, { brand: false });
  expect(screen.queryByTestId("sign-in-aside")).toBeNull();
});

test("the brand sign-in button pressed too early says what is missing", () => {
  render(<KumikoNativeRoot serverUrl={SERVER} signInBrand={<Brand />} />);
  expect(screen.queryByTestId("login-submit-incomplete")).toBeNull();
  fireEvent.click(screen.getByTestId("login-submit"));
  expect(screen.getByTestId("login-submit-incomplete").textContent).toBe(
    "Fill in all fields correctly first.",
  );
});

test("the too-early hint goes away once the form is valid and does not return when a field is emptied again", () => {
  render(<KumikoNativeRoot serverUrl={SERVER} signInBrand={<Brand />} />);
  fireEvent.click(screen.getByTestId("login-submit"));
  screen.getByTestId("login-submit-incomplete");
  fireEvent.change(screen.getByTestId("login-email"), { target: { value: "a@example.test" } });
  fireEvent.change(screen.getByTestId("login-password"), { target: { value: "secret-pass-1" } });
  expect(screen.queryByTestId("login-submit-incomplete")).toBeNull();
  fireEvent.change(screen.getByTestId("login-password"), { target: { value: "" } });
  expect(screen.queryByTestId("login-submit-incomplete")).toBeNull();
  fireEvent.click(screen.getByTestId("login-submit"));
  screen.getByTestId("login-submit-incomplete");
});

test("with signInBrand the forgot-password link leads to the reset page, still with the brand", () => {
  render(
    <KumikoNativeRoot
      serverUrl={SERVER}
      signInBrand={<Brand />}
      accountActions={{ resetPassword: true }}
    />,
  );
  fireEvent.click(screen.getByTestId("login-forgot-password"));
  expect(screen.queryByTestId("login-email")).toBeNull();
  expect(screen.getByTestId("email-request-intro").textContent).toContain("reset the password");
  expect(screen.getByTestId("sign-in-brand").textContent).toBe("Acme");
});

test("with signInBrand the sign-up page offers the way back to the sign-in", () => {
  render(
    <KumikoNativeRoot
      serverUrl={SERVER}
      signInBrand={<Brand />}
      accountActions={{ signUp: true }}
    />,
  );
  fireEvent.click(screen.getByTestId("login-sign-up"));
  expect(screen.getByTestId("email-request-intro").textContent).toContain("activation link");
  expect(screen.getByTestId("email-request-have-account").textContent).toBe("Sign in");
  fireEvent.click(screen.getByTestId("email-request-have-account"));
  screen.getByTestId("login-email");
});

test.each([
  ["android", true],
  ["ios", false],
] as const)("on %s the keyboard gets its room at the root: %s", (os, expected) => {
  const real = Platform.OS;
  Platform.OS = os;
  try {
    render(<KumikoNativeRoot serverUrl={SERVER} signedOutHome={Welcome} />);
    const room = screen.queryByTestId("keyboard-room");
    expect(room?.contains(screen.getByTestId("welcome")) ?? false).toBe(expected);
  } finally {
    Platform.OS = real;
  }
});
