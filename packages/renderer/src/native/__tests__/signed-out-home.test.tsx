import { afterEach, expect, spyOn, test } from "bun:test";
import type { ComponentProps, ReactNode } from "react";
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
const { BackHandler, Dimensions, Platform, Pressable, Text } = await import("react-native");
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

function SignUpWelcome({ openSignUp }: { readonly openSignUp: () => void }): ReactNode {
  return (
    <Pressable testID="start-free" onPress={openSignUp}>
      <Text>Start free</Text>
    </Pressable>
  );
}

function Brand(): ReactNode {
  return <Text testID="sign-in-brand">Acme</Text>;
}

type RootProps = Partial<ComponentProps<typeof KumikoNativeRoot>>;

function renderRoot(props: RootProps = {}): void {
  render(<KumikoNativeRoot serverUrl={SERVER} {...props} />);
}

const signUpApp: RootProps = { signedOutHome: SignUpWelcome, accountActions: { signUp: true } };

const click = (testId: string) => fireEvent.click(screen.getByTestId(testId));
const type = (testId: string, value: string) =>
  fireEvent.change(screen.getByTestId(testId), { target: { value } });
const textOf = (testId: string) => screen.getByTestId(testId).textContent;

function onAndroidWithBackKey(run: (pressBack: () => void) => void): void {
  const previousOs = Platform.OS;
  Platform.OS = "android";
  let press: ((event: never) => boolean | null | undefined) | undefined;
  const listen = spyOn(BackHandler, "addEventListener").mockImplementation((_event, handler) => {
    press = handler;
    return { remove: () => {} };
  });
  try {
    run(() =>
      act(() => {
        expect(press?.(undefined as never)).toBe(true);
      }),
    );
  } finally {
    listen.mockRestore();
    Platform.OS = previousOs;
  }
}

test("without a session the app's own page shows, and the sign-in leads back to it", () => {
  renderRoot({ signedOutHome: Welcome });
  expect(screen.queryByTestId("login-email")).toBeNull();

  click("welcome");
  screen.getByTestId("login-email");

  click("login-back");
  screen.getByTestId("welcome");
});

test("openSignUp leads straight to the sign-up page", () => {
  renderRoot(signUpApp);
  click("start-free");
  expect(screen.queryByTestId("login-email")).toBeNull();
  expect(textOf("email-request-intro")).toContain("set your password");
});

test("from the directly opened sign-up the arrow leads back to the start page", () => {
  renderRoot(signUpApp);
  click("start-free");
  expect(screen.getByTestId("email-request-back").getAttribute("aria-label")).toBe("Back");
  click("email-request-back");
  screen.getByTestId("start-free");
});

test("from the directly opened sign-up the Android back key leads back to the start page", () => {
  onAndroidWithBackKey((pressBack) => {
    renderRoot(signUpApp);
    click("start-free");
    pressBack();
    screen.getByTestId("start-free");
  });
});

test("from the directly opened sign-up, having an account leads to the sign-in", () => {
  renderRoot({ ...signUpApp, signInBrand: <Text>Acme</Text> });
  click("start-free");
  click("email-request-have-account");
  screen.getByTestId("login-email");
});

test("openSignUp opens the sign-in when the app has no sign-up", () => {
  renderRoot({ signedOutHome: SignUpWelcome });
  click("start-free");
  screen.getByTestId("login-email");
});

test("without a page of its own the app starts on the sign-in, which leads nowhere back", () => {
  renderRoot();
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
  renderRoot({ signedOutHome: Welcome, systemControls: { secureStorage } });
  await waitFor(() => screen.getByTestId("login-session-expired"));
});

test("a refused request after a password change does not turn it into an expired session", () => {
  expect(settledEndReason("password-changed", "expired")).toBe("password-changed");
  expect(settledEndReason("expired", "password-changed")).toBe("password-changed");
  expect(settledEndReason(undefined, "expired")).toBe("expired");
});

test("the Android back key closes an inner step first, then the sign-in", () => {
  onAndroidWithBackKey((pressBack) => {
    renderRoot({ signedOutHome: Welcome, accountActions: { signUp: true } });
    click("welcome");
    click("login-sign-up");
    expect(screen.queryByTestId("login-email")).toBeNull();

    pressBack();
    screen.getByTestId("login-email");

    pressBack();
    screen.getByTestId("welcome");
  });
});

test("without signInBrand the sign-in shows no brand and no intro line", () => {
  renderRoot({ accountActions: { signUp: true } });
  expect(screen.queryByTestId("sign-in-brand")).toBeNull();
  expect(screen.queryByTestId("login-intro")).toBeNull();
  expect(textOf("login-sign-up")).toBe("Sign up for free");
});

test("with signInBrand the sign-in shows the brand, the intro and the account links", () => {
  renderRoot({
    signInBrand: <Brand />,
    signInBackdrop: <Text testID="sign-in-backdrop">dots</Text>,
    accountActions: { signUp: true, resetPassword: true },
  });
  expect(textOf("sign-in-backdrop")).toBe("dots");
  expect(textOf("sign-in-brand")).toBe("Acme");
  expect(textOf("login-intro")).toBe("Sign in to your account.");
  expect(textOf("login-forgot-password")).toBe("Forgot password?");
  expect(textOf("login-sign-up")).toBe("Sign up for free");
});

function renderAtWidth(width: number, props: RootProps): void {
  const dimensions = spyOn(Dimensions, "get").mockReturnValue({
    width,
    height: 800,
    scale: 2,
    fontScale: 1,
  });
  try {
    renderRoot({ ...props, signInAside: <Text testID="aside-content">Pitch</Text> });
  } finally {
    dimensions.mockRestore();
  }
}

test("with signInBrand and signInAside a wide window shows the aside beside the card", () => {
  renderAtWidth(1180, { signInBrand: <Brand /> });
  screen.getByTestId("sign-in-aside");
  screen.getByTestId("aside-content");
});

test("signInAside needs signInBrand", () => {
  renderAtWidth(1180, {});
  expect(screen.queryByTestId("sign-in-aside")).toBeNull();
});

test("the brand sign-in button pressed too early says what is missing", () => {
  renderRoot({ signInBrand: <Brand /> });
  expect(screen.queryByTestId("login-submit-incomplete")).toBeNull();
  click("login-submit");
  expect(textOf("login-submit-incomplete")).toBe("Fill in all fields correctly first.");
});

test("the too-early hint goes away once the form is valid and does not return when a field is emptied again", () => {
  renderRoot({ signInBrand: <Brand /> });
  click("login-submit");
  screen.getByTestId("login-submit-incomplete");
  type("login-email", "a@example.test");
  type("login-password", "secret-pass-1");
  expect(screen.queryByTestId("login-submit-incomplete")).toBeNull();
  type("login-password", "");
  expect(screen.queryByTestId("login-submit-incomplete")).toBeNull();
  click("login-submit");
  screen.getByTestId("login-submit-incomplete");
});

test("with signInBrand the forgot-password link leads to the reset page, still with the brand", () => {
  renderRoot({ signInBrand: <Brand />, accountActions: { resetPassword: true } });
  click("login-forgot-password");
  expect(screen.queryByTestId("login-email")).toBeNull();
  expect(textOf("email-request-intro")).toContain("reset the password");
  expect(textOf("sign-in-brand")).toBe("Acme");
});

test("with signInBrand the sign-up page offers the way back to the sign-in", () => {
  renderRoot({ signInBrand: <Brand />, accountActions: { signUp: true } });
  click("login-sign-up");
  expect(textOf("email-request-intro")).toContain("set your password");
  expect(textOf("email-request-have-account")).toBe("Sign in");
  click("email-request-have-account");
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
