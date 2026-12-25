import { afterEach, describe, expect, spyOn, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import { cleanup, render, screen, waitFor } from "../../web/__tests__/test-utils.tsx";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

mockSafeAreaContext({ top: 0, left: 0, right: 0, bottom: 0 });

await import("../test-setup/react-native-web-alias.ts");
const { SignInPage } = await import("../sign-in-page.tsx");
const { kumikoDefaultTranslations } = await import("../../i18n-defaults.ts");

const SERVER = "https://srv.test";

let fetchSpy: { readonly mockRestore: () => void } | undefined;
afterEach(() => {
  cleanup();
  fetchSpy?.mockRestore();
  fetchSpy = undefined;
});

// Answers every call with the status and records path and body.
// The sign-up status query is answered apart (with the consent text key, when given) and not recorded.
function serverAnswering(
  status: number,
  consentLabelKey?: string,
): { readonly requests: string[] } {
  const requests: string[] = [];
  const answer = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    if (new URL(String(input)).pathname === "/api/query") {
      const data = {
        enabled: true,
        ...(consentLabelKey && { marketingConsent: { labelKey: consentLabelKey } }),
      };
      return new Response(JSON.stringify({ data }), { status: 200 });
    }
    requests.push(`${new URL(String(input)).pathname} ${String(init?.body)}`);
    return new Response(JSON.stringify({ isSuccess: status === 200 }), { status });
  };
  fetchSpy = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(answer, { preconnect: fetch.preconnect }),
  );
  return { requests };
}

function page(props: Partial<Parameters<typeof SignInPage>[0]>): ReactElement {
  return (
    <LocaleProvider
      resolver={createStaticLocaleResolver()}
      fallbackBundles={[kumikoDefaultTranslations]}
    >
      <SignInPage serverUrl={SERVER} onSignedIn={() => {}} {...props} />
    </LocaleProvider>
  );
}

describe("SignInPage account actions", () => {
  test("without accountActions there is no forgot-password, sign-up or unlock button", () => {
    render(page({}));
    expect(screen.queryByTestId("login-forgot-password")).toBeNull();
    expect(screen.queryByTestId("login-sign-up")).toBeNull();
    expect(screen.queryByTestId("login-unlock-account")).toBeNull();
  });

  test("after a password change the sign-in says to use the new one", () => {
    render(page({ passwordChanged: true }));
    expect(screen.getByTestId("login-password-changed").textContent).toBe(
      "Your password is changed. Sign in with the new one.",
    );
  });

  test("the sign-up page shows the app's legal links", async () => {
    const links = [{ label: "Privacy policy", url: "https://srv.test/privacy" }];
    render(page({ accountActions: { signUp: true }, links }));
    await userEvent.setup().click(screen.getByTestId("login-sign-up"));
    expect(screen.queryByTestId("login-password")).toBeNull();
    expect(screen.getByTestId("app-link-0").textContent).toBe("Privacy policy");
  });

  test("the unlock button waits for a sign-in that failed with a locked account", async () => {
    serverAnswering(423);
    render(page({ accountActions: { unlockAccount: true } }));
    expect(screen.queryByTestId("login-unlock-account")).toBeNull();
    const user = userEvent.setup();
    await user.type(screen.getByTestId("login-email"), "ada@example.com");
    await user.type(screen.getByTestId("login-password"), "secret");
    await user.click(screen.getByTestId("login-submit"));
    await user.click(await screen.findByTestId("login-unlock-account"));

    // Back from the unlock page the old refusal is gone: the account may be unlocked by now.
    await user.click(await screen.findByTestId("email-request-back"));
    await screen.findByTestId("login-password");
    expect(screen.queryByTestId("login-unlock-account")).toBeNull();
  });

  test("forgot password: the typed address is carried over and a confirmation names it", async () => {
    const { requests } = serverAnswering(200);
    render(page({ accountActions: { resetPassword: true, signUp: true } }));
    const user = userEvent.setup();
    await user.type(screen.getByTestId("login-email"), "ada@example.com");
    await user.click(screen.getByTestId("login-forgot-password"));

    const field = await screen.findByTestId("email-request-email");
    expect(field).toHaveProperty("value", "ada@example.com");
    await user.click(screen.getByTestId("email-request-submit"));

    const sent = await screen.findByTestId("email-request-sent");
    expect(sent.textContent).toContain("ada@example.com");
    expect(requests).toEqual(['/api/auth/request-password-reset {"email":"ada@example.com"}']);

    await user.click(screen.getByTestId("email-request-resend"));
    await waitFor(() => expect(requests).toHaveLength(2));
    await screen.findByTestId("email-request-sent");

    await user.click(screen.getByTestId("email-request-back"));
    await screen.findByTestId("login-submit");
  });

  test("a rate limit shows as an error and keeps the form", async () => {
    serverAnswering(429);
    render(page({ accountActions: { signUp: true } }));
    const user = userEvent.setup();
    await user.click(screen.getByTestId("login-sign-up"));
    await user.type(await screen.findByTestId("email-request-email"), "ada@example.com");
    await user.click(screen.getByTestId("email-request-submit"));
    await screen.findByTestId("login-error");
    expect(screen.queryByTestId("email-request-sent")).toBeNull();
  });
});

describe("SignInPage links", () => {
  test("https links show and http links do not", () => {
    render(
      page({
        links: [
          { label: "Privacy", url: "https://example.test/privacy" },
          { label: "Insecure", url: "http://example.test/old" },
          { label: "Phone", url: "tel:+4912345" },
        ],
      }),
    );
    screen.getByText("Privacy");
    expect(screen.queryByText("Insecure")).toBeNull();
    expect(screen.queryByText("Phone")).toBeNull();
  });

  test("the sign-up page shows the server's consent text on a switch that starts off", async () => {
    serverAnswering(200, "shop.signup.promoConsent");
    const user = userEvent.setup();
    render(
      <LocaleProvider
        resolver={createStaticLocaleResolver()}
        fallbackBundles={[
          kumikoDefaultTranslations,
          { en: { "shop.signup.promoConsent": "Send me the shop news" } },
        ]}
      >
        <SignInPage
          serverUrl={SERVER}
          onSignedIn={() => {}}
          accountActions={{ signUp: true, marketingConsent: true }}
        />
      </LocaleProvider>,
    );
    await user.click(screen.getByTestId("login-sign-up"));
    const toggle = await screen.findByRole("switch", { name: "Send me the shop news" });
    expect(toggle.matches(":checked")).toBe(false);
  });

  test("without the option, or when the server offers none, there is no switch", async () => {
    serverAnswering(200);
    const user = userEvent.setup();
    render(page({ accountActions: { signUp: true, marketingConsent: true } }));
    await user.click(screen.getByTestId("login-sign-up"));
    await screen.findByTestId("email-request-email");
    expect(screen.queryByRole("switch")).toBeNull();
    cleanup();

    serverAnswering(200, "auth.signup.marketingConsent");
    render(page({ accountActions: { signUp: true } }));
    await user.click(screen.getByTestId("login-sign-up"));
    await screen.findByTestId("email-request-email");
    expect(screen.queryByRole("switch")).toBeNull();
  });

  test("a ticked switch sends marketingConsent with source app", async () => {
    const { requests } = serverAnswering(200, "auth.signup.marketingConsent");
    const user = userEvent.setup();
    render(page({ accountActions: { signUp: true, marketingConsent: true } }));
    await user.click(screen.getByTestId("login-sign-up"));
    await user.click(await screen.findByRole("switch"));
    await user.type(screen.getByTestId("email-request-email"), "ada@example.com");
    await user.click(screen.getByTestId("email-request-submit"));
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]).toBe(
      '/api/auth/signup-request {"email":"ada@example.com","marketingConsent":true,"source":"app"}',
    );
  });

  test("tapping the consent text switches it on and sends marketingConsent", async () => {
    const { requests } = serverAnswering(200, "auth.signup.marketingConsent");
    const user = userEvent.setup();
    render(page({ accountActions: { signUp: true, marketingConsent: true } }));
    await user.click(screen.getByTestId("login-sign-up"));
    const toggle = await screen.findByRole("switch");
    await user.click(screen.getByText(toggle.getAttribute("aria-label") ?? ""));
    expect(toggle.matches(":checked")).toBe(true);
    await user.type(screen.getByTestId("email-request-email"), "ada@example.com");
    await user.click(screen.getByTestId("email-request-submit"));
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]).toContain('"marketingConsent":true');
  });
});

describe("SignInPage password and legal text", () => {
  test("the eye shows the typed password and hides it again", async () => {
    render(page({}));
    const user = userEvent.setup();
    const password = screen.getByTestId("login-password");
    expect(password.getAttribute("type")).toBe("password");
    await user.click(screen.getByTestId("login-password-reveal"));
    expect(screen.getByTestId("login-password").getAttribute("type")).not.toBe("password");
    await user.click(screen.getByTestId("login-password-reveal"));
    expect(screen.getByTestId("login-password").getAttribute("type")).toBe("password");
  });

  test("a legal page named in the sign-up sentence is tappable inside it", async () => {
    const links = [{ label: "your password", url: "https://srv.test/terms" }];
    render(page({ accountActions: { signUp: true }, links }));
    await userEvent.setup().click(screen.getByTestId("login-sign-up"));
    expect(screen.getByTestId("text-link").textContent).toBe("your password");
    expect(screen.getByTestId("email-request-intro").textContent).toBe(
      "We send you a link to set your password.",
    );
  });
});
