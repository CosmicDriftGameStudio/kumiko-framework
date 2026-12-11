import { afterEach, describe, expect, test } from "bun:test";
import type { ReactElement } from "react";
import { DispatcherProvider } from "../../context/dispatcher-context.tsx";
import type { DispatcherError, WriteResult } from "../../headless/index.ts";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import { createMockDispatcher } from "../../testing.ts";
import { cleanup, fireEvent, render, screen, waitFor } from "../../web/__tests__/test-utils.tsx";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

mockSafeAreaContext({ top: 0, left: 0, right: 0, bottom: 0 });

await import("../test-setup/react-native-web-alias.ts");
const { ChangePasswordPage, changePasswordErrorKey } = await import("../change-password-page.tsx");
const { NativeToastHost } = await import("../toast.tsx");
const { kumikoDefaultTranslations } = await import("../../i18n-defaults.ts");

afterEach(cleanup);

type Sent = { readonly type: string; readonly payload: unknown };

function failure(error: Partial<DispatcherError>): WriteResult<unknown> {
  return {
    isSuccess: false,
    error: { code: "unprocessable", httpStatus: 422, i18nKey: "", message: "", ...error },
  };
}

function setup(answer: WriteResult<unknown> = { isSuccess: true, data: {} }): {
  readonly sent: Sent[];
  readonly done: { count: number };
  readonly element: ReactElement;
} {
  const sent: Sent[] = [];
  const done = { count: 0 };
  const dispatcher = createMockDispatcher({
    write: (type, payload) => {
      sent.push({ type, payload });
      return answer;
    },
  });
  const element = (
    <LocaleProvider
      resolver={createStaticLocaleResolver()}
      fallbackBundles={[kumikoDefaultTranslations]}
    >
      <DispatcherProvider dispatcher={dispatcher}>
        <NativeToastHost>
          <ChangePasswordPage
            onDone={() => {
              done.count += 1;
            }}
            onForgotPassword={() => {}}
            onBack={() => {}}
          />
        </NativeToastHost>
      </DispatcherProvider>
    </LocaleProvider>
  );
  return { sent, done, element };
}

function fill(current: string, next: string, repeated: string): void {
  fireEvent.change(screen.getByTestId("change-password-current"), { target: { value: current } });
  fireEvent.change(screen.getByTestId("change-password-new"), { target: { value: next } });
  fireEvent.change(screen.getByTestId("change-password-repeat"), { target: { value: repeated } });
}

describe("change password page", () => {
  test("a repeat that differs sends nothing and says so", () => {
    const { sent, element } = setup();
    render(element);
    fill("old-secret", "new-secret-1", "new-secret-2");
    fireEvent.click(screen.getByTestId("change-password-submit"));
    expect(screen.getByTestId("login-error").textContent).toBe(
      "The two new passwords do not match.",
    );
    expect(sent).toEqual([]);
  });

  test("a new password under eight characters sends nothing", () => {
    const { sent, element } = setup();
    render(element);
    fill("old-secret", "short", "short");
    fireEvent.click(screen.getByTestId("change-password-submit"));
    expect(screen.getByTestId("login-error").textContent).toBe(
      "The new password needs at least 8 characters.",
    );
    expect(sent).toEqual([]);
  });

  test("success sends exactly the two fields, shows the toast and leaves the page", async () => {
    const { sent, done, element } = setup();
    render(element);
    fill("old-secret", "new-secret-1", "new-secret-1");
    fireEvent.click(screen.getByTestId("change-password-submit"));
    await waitFor(() => expect(done.count).toBe(1));
    expect(sent).toEqual([
      {
        type: "auth-email-password:write:change-password",
        payload: { oldPassword: "old-secret", newPassword: "new-secret-1" },
      },
    ]);
    expect(screen.getByText("Password changed").textContent).toBe("Password changed");
  });

  test("a wrong current password shows its own text and keeps the page", async () => {
    const { done, element } = setup(
      failure({ i18nKey: "errors.unprocessable", details: { reason: "invalid_credentials" } }),
    );
    render(element);
    fill("wrong-one", "new-secret-1", "new-secret-1");
    fireEvent.click(screen.getByTestId("change-password-submit"));
    await waitFor(() =>
      expect(screen.getByTestId("login-error").textContent).toBe("The current password is wrong."),
    );
    expect(done.count).toBe(0);
  });
});

describe("changePasswordErrorKey", () => {
  test("a too common new password, too many attempts and anything else are told apart", () => {
    const common = failure({
      code: "validation_error",
      details: {
        fields: [{ path: "newPassword", code: "custom", i18nKey: "errors.validation.custom" }],
      },
    });
    const limited = failure({ code: "rate_limited", httpStatus: 429 });
    const other = failure({ code: "internal_error", httpStatus: 500 });
    const keyOf = (result: WriteResult<unknown>): string =>
      result.isSuccess ? "" : changePasswordErrorKey(result.error);
    expect(keyOf(common)).toBe("kumiko.native.changePassword.tooCommon");
    expect(keyOf(limited)).toBe("kumiko.native.signIn.rateLimited");
    expect(keyOf(other)).toBe("kumiko.native.emailRequest.unexpected");
  });
});
