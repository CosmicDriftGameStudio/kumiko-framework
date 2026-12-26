import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { fireEvent } from "@testing-library/react";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

await import("../test-setup/react-native-web-alias.ts");
// The real module needs the native bridge; the page only reads the insets.
mockSafeAreaContext({ top: 0, left: 0, right: 0, bottom: 0 });
const { SignInPage } = await import("../sign-in-page.tsx");
const { Platform } = await import("react-native");
const { COLORS } = await import("../palette.ts");
const { mixHex } = await import("../surface-container.ts");

afterEach(cleanup);

const originalOs = Platform.OS;
function setPlatform(os: "android" | "ios"): void {
  Object.defineProperty(Platform, "OS", { value: os, configurable: true });
}

function renderSignIn(appName: string | undefined): void {
  render(<SignInPage serverUrl="http://localhost" appName={appName} onSignedIn={() => {}} />);
}

describe("SignInPage fields", () => {
  test("email and password are rows of one card named by their placeholder", () => {
    renderSignIn(undefined);
    expect(screen.getByTestId("login-email").getAttribute("placeholder")).toBe("Email");
    expect(screen.getByTestId("login-password").getAttribute("placeholder")).toBe("Password");
    expect(screen.queryByText("Email")).toBeNull();
  });
});

describe("SignInPage submit button", () => {
  test("is named by its label, so Android drops the busy wording after a failed attempt", () => {
    renderSignIn(undefined);
    expect(screen.getByTestId("login-submit").getAttribute("aria-label")).toBe("Sign in");
  });
});

describe("SignInPage without a brand", () => {
  test("the form sits in a scroll view, so submit stays reachable when the keyboard shrinks the page", () => {
    renderSignIn(undefined);
    const scroll = screen.getByTestId("sign-in-scroll");
    expect(scroll.contains(screen.getByTestId("login-submit"))).toBe(true);
  });
});

describe("SignInPage app name", () => {
  test("the app name stands above the sign-in title", () => {
    renderSignIn("Status Desk");
    screen.getByText("Status Desk");
  });

  test("without an app name only the sign-in title shows", () => {
    renderSignIn(undefined);
    expect(screen.queryByText("Status Desk")).toBeNull();
    expect(screen.getAllByRole("heading")).toHaveLength(1);
  });
});

describe("SignInPage on Android", () => {
  beforeEach(() => setPlatform("android"));
  afterEach(() => setPlatform(originalOs as "android" | "ios"));

  test("each input is an outlined field with a floating label instead of a placeholder", () => {
    renderSignIn(undefined);
    const email = screen.getByTestId("login-email");
    expect(email.getAttribute("placeholder")).toBeNull();
    expect(email.getAttribute("aria-label")).toBe("Email");
    expect(email.getAttribute("autocomplete")).toBe("email");
    expect(screen.getAllByText("Email")).toHaveLength(1);
    expect(screen.getAllByText("Password")).toHaveLength(1);
    expect(screen.getByTestId("login-password").getAttribute("type")).toBe("password");
  });

  test("the disabled submit button is a grey fill with grey text, an enabled one is primary", () => {
    renderSignIn(undefined);
    const disabledFill = mixHex(COLORS.background, COLORS.foreground, 0.12) ?? "";
    const disabledText = mixHex(COLORS.background, COLORS.foreground, 0.38) ?? "";
    const submit = screen.getByTestId("login-submit");
    expect(getComputedStyle(submit).backgroundColor).toBe(rgba(disabledFill));
    expect(getComputedStyle(submit).opacity).not.toBe("0.5");
    const label = submit.querySelector("div,span") as HTMLElement;
    expect(getComputedStyle(label).color).toBe(rgba(disabledText));
    fireEvent.change(screen.getByTestId("login-email"), { target: { value: "a@b.c" } });
    fireEvent.change(screen.getByTestId("login-password"), { target: { value: "x" } });
    expect(getComputedStyle(screen.getByTestId("login-submit")).backgroundColor).toBe(
      rgba(COLORS.primary),
    );
  });
});

function rgba(hex: string): string {
  const digits = hex.replace("#", "");
  const channels = [0, 2, 4].map((at) => Number.parseInt(digits.slice(at, at + 2), 16));
  return `rgba(${channels.join(", ")}, 1.00)`;
}
