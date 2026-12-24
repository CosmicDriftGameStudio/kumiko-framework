import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { loginFailureMessageKey, mountStaticLoginForm } from "../static-login-dom.ts";
import { answerWith, installFetchMock, jsonResponse } from "./fetch-mock.ts";

installFetchMock();
afterEach(() => {
  document.body.innerHTML = "";
});

/** One answer per request; a further request fails. */
const answerInOrder = (...bodies: object[]) =>
  answerWith(() => {
    const body = bodies.shift();
    if (body === undefined) throw new Error("unexpected fetch");
    return jsonResponse(body);
  });

const failure = (reason: string) => ({
  isSuccess: false,
  error: { code: "x", details: { reason } },
});
const loginSuccess = { isSuccess: true, token: "t", user: { id: "u" } };
const mfaChallenge = { isSuccess: true, mfaRequired: true, challengeToken: "c1" };

const messages = {
  invalidCredentials: "bad credentials",
  rateLimited: "slow down",
  emailNotVerified: "verify email",
  accountLocked: "locked",
  mfaSetupRequired: "set up mfa",
  invalidMfaCode: "bad code",
  network: "offline",
};

const MARKUP = `
  <form data-login-form="credentials">
    <input name="email" /><input name="password" type="password" />
    <button type="submit">go</button>
    <a data-login-forgot href="/forgot">forgot</a>
    <p data-error></p>
  </form>
  <form data-login-form="mfa" hidden>
    <input name="code" />
    <button type="submit">verify</button>
    <button type="button" data-login-mfa-back>back</button>
    <p data-error></p>
  </form>`;

const navigated: string[] = [];

function mount(locale?: string): { credentials: HTMLFormElement; mfa: HTMLFormElement } {
  document.body.innerHTML = MARKUP;
  mountStaticLoginForm(document.body, {
    messages,
    isAppPath: (path) => path.startsWith("/app"),
    fallbackPath: "/app",
    navigate: (path) => navigated.push(path),
    ...(locale !== undefined && { locale }),
  });
  const credentials = document.querySelector<HTMLFormElement>('[data-login-form="credentials"]');
  const mfa = document.querySelector<HTMLFormElement>('[data-login-form="mfa"]');
  if (credentials === null || mfa === null) throw new Error("markup missing");
  return { credentials, mfa };
}

function input(form: HTMLFormElement, name: string): HTMLInputElement {
  const element = form.querySelector<HTMLInputElement>(`input[name="${name}"]`);
  if (element === null) throw new Error(`no input ${name}`);
  return element;
}

function errorText(form: HTMLFormElement): string {
  return form.querySelector("[data-error]")?.textContent ?? "";
}

async function submit(form: HTMLFormElement): Promise<void> {
  form.dispatchEvent(new Event("submit", { cancelable: true }));
  await new Promise((resolve) => setTimeout(resolve, 0));
}

/** Mounts the forms, enters email and password and submits them. */
async function submitCredentials(locale?: string) {
  const forms = mount(locale);
  input(forms.credentials, "email").value = " a@b.de ";
  input(forms.credentials, "password").value = "pw";
  await submit(forms.credentials);
  return forms;
}

async function submitCode(mfa: HTMLFormElement, code: string): Promise<void> {
  input(mfa, "code").value = code;
  await submit(mfa);
}

beforeEach(() => {
  navigated.length = 0;
});

describe("mountStaticLoginForm", () => {
  test.each<[string, string | undefined, Record<string, string>]>([
    ["the locale option rides on the login request as X-Locale", "es", { "X-Locale": "es" }],
    ["without the locale option there is no X-Locale", undefined, {}],
  ])("%s", async (_case, locale, localeHeader) => {
    const server = answerInOrder(loginSuccess);
    await submitCredentials(locale);
    expect(server.mock.calls[0]?.[1]?.headers).toEqual({
      "Content-Type": "application/json",
      ...localeHeader,
    });
  });

  test("an empty email shows the invalid-credentials message without a request", async () => {
    const server = answerInOrder();
    const { credentials } = mount();
    input(credentials, "password").value = "pw";
    await submit(credentials);
    expect(errorText(credentials)).toBe(messages.invalidCredentials);
    expect(server).not.toHaveBeenCalled();
  });

  test("a successful login navigates to the landing path", async () => {
    answerInOrder({ ...loginSuccess, landingPath: "/app/x" });
    await submitCredentials();
    expect(navigated).toEqual(["/app/x"]);
  });

  test("an MFA challenge swaps the forms and the code login navigates", async () => {
    answerInOrder(mfaChallenge, loginSuccess);
    const { credentials, mfa } = await submitCredentials();
    expect(credentials.hidden).toBe(true);
    expect(mfa.hidden).toBe(false);
    await submitCode(mfa, "123456");
    expect(navigated).toEqual(["/app"]);
  });

  test("a locked account shows its message and re-enables the controls", async () => {
    answerInOrder(failure("account_locked"));
    const { credentials } = await submitCredentials();
    expect(errorText(credentials)).toBe(messages.accountLocked);
    const controls = credentials.querySelectorAll<HTMLInputElement | HTMLButtonElement>(
      "button, input",
    );
    expect(Array.from(controls, (control) => control.disabled)).toEqual([false, false, false]);
  });

  test("an unknown MFA failure shows the invalid-code message and clears the code", async () => {
    answerInOrder(mfaChallenge, failure("something_else"));
    const { mfa } = await submitCredentials();
    await submitCode(mfa, "000000");
    expect(errorText(mfa)).toBe(messages.invalidMfaCode);
    expect(input(mfa, "code").value).toBe("");
  });

  test("the MFA back button returns to the credentials form with an empty password", async () => {
    answerInOrder(mfaChallenge);
    const { credentials, mfa } = await submitCredentials();
    mfa.querySelector<HTMLElement>("[data-login-mfa-back]")?.click();
    expect(credentials.hidden).toBe(false);
    expect(mfa.hidden).toBe(true);
    expect(input(credentials, "password").value).toBe("");
  });

  test("markup without the MFA form throws", () => {
    document.body.innerHTML = `<form data-login-form="credentials"></form>`;
    expect(() =>
      mountStaticLoginForm(document.body, {
        messages,
        isAppPath: () => true,
        fallbackPath: "/app",
      }),
    ).toThrow('mountStaticLoginForm: missing form[data-login-form="mfa"]');
  });
});

type FailureKey = ReturnType<typeof loginFailureMessageKey>;

test.each<[string, FailureKey, FailureKey]>([
  ["rate_limited", "rateLimited", "rateLimited"],
  ["network", "network", "network"],
  ["email_not_verified", "emailNotVerified", "invalidMfaCode"],
  ["whatever", "invalidCredentials", "invalidMfaCode"],
])("loginFailureMessageKey: %s is %s with the password, %s with the code", (reason, ...keys) => {
  expect(loginFailureMessageKey(reason, "credentials")).toBe(keys[0]);
  expect(loginFailureMessageKey(reason, "mfa")).toBe(keys[1]);
});
