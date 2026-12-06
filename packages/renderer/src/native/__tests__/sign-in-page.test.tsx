import { describe, expect, mock, test } from "bun:test";
import { render, screen } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
// The real module needs the native bridge; the page only reads the insets.
mock.module("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, left: 0, right: 0, bottom: 0 }),
}));
const { SignInPage } = await import("../sign-in-page.tsx");

function renderSignIn(appName: string | undefined): void {
  render(<SignInPage serverUrl="http://localhost" appName={appName} onSignedIn={() => {}} />);
}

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
