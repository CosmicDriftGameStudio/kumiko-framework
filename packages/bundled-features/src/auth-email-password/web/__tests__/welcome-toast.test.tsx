import { afterEach, describe, expect, test } from "bun:test";
import { ToastProvider } from "@cosmicdrift/kumiko-renderer/web";
import { screen } from "@testing-library/react";
import { rememberWelcomeToast, WelcomeToastProvider } from "../welcome-toast.tsx";
import { renderWithProviders } from "./test-utils.tsx";

function mountWelcome() {
  return renderWithProviders(
    <ToastProvider>
      <WelcomeToastProvider>
        <p>app</p>
      </WelcomeToastProvider>
    </ToastProvider>,
  );
}

afterEach(() => window.sessionStorage.clear());

describe("WelcomeToastProvider", () => {
  test("a remembered activation shows the welcome once after the page load", async () => {
    rememberWelcomeToast();
    mountWelcome();
    await screen.findByText("Welcome! Your account is active.");
    expect(window.sessionStorage.length).toBe(0);
  });

  test("without a remembered activation nothing is shown", () => {
    mountWelcome();
    expect(screen.queryByText("Welcome! Your account is active.")).toBeNull();
  });
});
