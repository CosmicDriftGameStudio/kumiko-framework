import { beforeEach, describe, expect, mock, test } from "bun:test";
import {
  createFreshSignInChannel,
  FreshSignInChannelProvider,
  useFreshSignInChannel,
} from "@cosmicdrift/kumiko-renderer";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import type { MfaVerifyComponentProps, SessionAuthGateOptions } from "../auth-gate.tsx";
import {
  PasskeyLoginCapabilityProvider,
  type PasskeyLoginResult,
} from "../passkey-login-capability.tsx";
import { SessionProvider, useSession } from "../session.tsx";
import { emptyResponse, jsonResponse } from "./fetch-mock.ts";
import {
  clickButton,
  DraftField,
  fieldValue,
  fillIn,
  gatedApp,
  installAuthBackend,
  installLocationMocks,
  renderUi,
  requestsTo,
} from "./test-utils.tsx";

const TRY_AGAIN = "That did not work. Please try again.";

const backend = installAuthBackend();
const pageLoads = installLocationMocks();
const passkeySignIn = mock<() => Promise<PasskeyLoginResult>>();
const passkeyCapability = { isSupported: () => true, signIn: passkeySignIn };

/** What the server reports with the refusal. */
let lastSignInMethod: string | undefined;
/** What the refused write got as answer, in order. */
let answers: boolean[] = [];

beforeEach(() => {
  lastSignInMethod = "password";
  answers = [];
  passkeySignIn.mockReset();
  passkeySignIn.mockImplementation(async () => ({ kind: "cancelled" }));
  backend.answers["/api/auth/request-login-code"] = () =>
    jsonResponse({ isSuccess: true, requestId: "req-1" });
});

// Stands in for a refused write: asks the channel the dispatcher would ask, records the answer.
function WriteButton(): ReactNode {
  const channel = useFreshSignInChannel();
  const save = async (): Promise<void> => {
    const confirmed = await channel?.request(lastSignInMethod);
    if (confirmed !== undefined) answers.push(confirmed);
  };
  return (
    <button type="button" onClick={() => void save()}>
      save
    </button>
  );
}

function SecondFactor({ onSuccess }: MfaVerifyComponentProps): ReactNode {
  const { refresh } = useSession();
  return (
    <button type="button" onClick={() => void refresh().then(() => onSuccess?.())}>
      second factor ok
    </button>
  );
}

async function openConfirmation(gateOptions: SessionAuthGateOptions = {}): Promise<void> {
  const app = (
    <>
      <DraftField />
      <WriteButton />
    </>
  );
  renderUi(
    <FreshSignInChannelProvider channel={createFreshSignInChannel()}>
      <PasskeyLoginCapabilityProvider capability={passkeyCapability}>
        {gatedApp(app, gateOptions)}
      </PasskeyLoginCapabilityProvider>
    </FreshSignInChannelProvider>,
  );
  await screen.findByLabelText("draft");
  fillIn("draft", "half typed");
  clickButton("save");
  await screen.findByRole("dialog");
}

function confirmWithPassword(): void {
  fillIn(/^Password/, "pw-1234567");
  clickButton("Confirm and continue");
}

const closeWindow = () => fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
const expectAnswers = (expected: boolean[]) => waitFor(() => expect(answers).toEqual(expected));
const expectWindowClosed = () => waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
const expectOneReload = () => waitFor(() => expect(pageLoads.reload).toHaveBeenCalledTimes(1));

describe("the window asks for the way the person signed in with", () => {
  test("password: only the password, the app and its input stay, success → true", async () => {
    await openConfirmation();

    expect(screen.getAllByText("Confirm it is you").length).toBeGreaterThan(0);
    screen.getByText(/signed in as u@example\.com/);
    expect(screen.queryByLabelText(/^Email/)).toBeNull();
    expect(screen.queryByText(/sign up|forgot/i)).toBeNull();
    expect(fieldValue("draft")).toBe("half typed");
    expect(answers).toEqual([]);

    confirmWithPassword();

    await expectAnswers([true]);
    await expectWindowClosed();
    expect(requestsTo(backend, "/api/auth/login")[0]?.body["email"]).toBe("u@example.com");
    expect(fieldValue("draft")).toBe("half typed");
    expect(pageLoads.reload).not.toHaveBeenCalled();
    expect(pageLoads.replace).not.toHaveBeenCalled();
  });

  test("password with a second factor: the second step follows, then true", async () => {
    backend.loginFactor = { mfaRequired: true, challengeToken: "challenge-1" };
    await openConfirmation({ mfaVerifyScreen: SecondFactor });

    confirmWithPassword();
    await screen.findByRole("button", { name: "second factor ok" });
    expect(answers).toEqual([]);

    clickButton("second factor ok");

    await expectAnswers([true]);
    expect(fieldValue("draft")).toBe("half typed");
  });

  test("passkey: the prompt starts by itself, after cancel only the retry remains", async () => {
    lastSignInMethod = "passkey";
    await openConfirmation({ loginScreenProps: { passkey: true } });

    await waitFor(() => expect(passkeySignIn).toHaveBeenCalledTimes(1));
    expect(screen.queryByLabelText(/^Password/)).toBeNull();
    expect(screen.queryByLabelText(/^Email/)).toBeNull();
    passkeySignIn.mockImplementation(async () => ({
      kind: "success",
      data: { token: "t", user: { id: "u1", tenantId: "t1", roles: [] } },
    }));

    clickButton("Confirm with passkey");

    await expectAnswers([true]);
    await expectWindowClosed();
    expect(fieldValue("draft")).toBe("half typed");
  });

  test("code: it goes to the known address and only the code field is shown", async () => {
    lastSignInMethod = "code";
    await openConfirmation({ loginScreenProps: { loginMethods: ["password", "code"] } });

    await screen.findByLabelText(/^Code/);
    expect(requestsTo(backend, "/api/auth/request-login-code")).not.toHaveLength(0);
    expect(screen.queryByLabelText(/^Email/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Use a different address" })).toBeNull();
  });

  test("unknown: the password, and the only other way is named right away", async () => {
    lastSignInMethod = undefined;
    await openConfirmation({ loginScreenProps: { loginMethods: ["password", "code"] } });

    screen.getByLabelText(/^Password/);
    expect(screen.queryByRole("button", { name: "Sign in another way" })).toBeNull();
    clickButton("Email me a sign-in code");

    await screen.findByLabelText(/^Code/);
    expect(screen.queryByLabelText(/^Password/)).toBeNull();
  });

  test("two other ways stay behind one link", async () => {
    await openConfirmation({
      loginScreenProps: { passkey: true, loginMethods: ["password", "code"] },
    });

    expect(screen.queryByRole("button", { name: "Email me a sign-in code" })).toBeNull();
    clickButton("Sign in another way");

    screen.getByRole("button", { name: "Confirm with passkey" });
    screen.getByRole("button", { name: "Email me a sign-in code" });
  });

  test("an external loginUrl neither replaces the window nor redirects", async () => {
    await openConfirmation({ loginUrl: "https://example.com/login" });

    screen.getByLabelText(/^Password/);
    expect(pageLoads.replace).not.toHaveBeenCalled();
  });

  test("without a gate nobody can ask: the refused write fails instead of hanging", async () => {
    renderUi(
      <FreshSignInChannelProvider channel={createFreshSignInChannel()}>
        <SessionProvider>
          <WriteButton />
        </SessionProvider>
      </FreshSignInChannelProvider>,
    );

    clickButton("save");

    await expectAnswers([false]);
  });
});

describe("the confirmation lands on another identity", () => {
  test("a different user reloads the page", async () => {
    backend.onLogin = () => {
      backend.user.id = "u2";
    };
    await openConfirmation();
    confirmWithPassword();

    await expectOneReload();
  });

  test("another tenant: the session goes back to the tenant of the open page", async () => {
    backend.onLogin = () => {
      backend.activeTenantId = "t2";
    };
    await openConfirmation();
    confirmWithPassword();

    await expectAnswers([true]);
    expect(requestsTo(backend, "/api/auth/switch-tenant")).not.toHaveLength(0);
    expect(fieldValue("draft")).toBe("half typed");
    expect(pageLoads.reload).not.toHaveBeenCalled();
  });

  test("the way back asks for a second factor: the page reloads, no blame", async () => {
    backend.onLogin = () => {
      backend.activeTenantId = "t2";
    };
    backend.switchFactor = { mfaRequired: true, challengeToken: "c" };
    await openConfirmation();
    confirmWithPassword();

    await expectOneReload();
  });
});

describe("the new session cannot be read", () => {
  test("the window says so, the next try goes through", async () => {
    backend.onLogin = () => {
      backend.nextAnswers["/api/auth/tenants"] = emptyResponse(503);
    };
    await openConfirmation();
    confirmWithPassword();
    await screen.findByText(TRY_AGAIN);
    expect(answers).toEqual([]);

    backend.onLogin = () => {};
    confirmWithPassword();

    await expectAnswers([true]);
    expect(fieldValue("draft")).toBe("half typed");
  });

  test("closing after a then wrong password still reloads", async () => {
    backend.onLogin = () => {
      backend.activeTenantId = "t2";
      backend.nextAnswers["/api/auth/tenants"] = emptyResponse(503);
    };
    await openConfirmation();
    confirmWithPassword();
    await screen.findByText(TRY_AGAIN);

    backend.answers["/api/auth/login"] = () =>
      jsonResponse({ isSuccess: false, error: { code: "invalid_credentials" } }, 401);
    confirmWithPassword();
    await waitFor(() => expect(screen.queryByText(TRY_AGAIN)).toBeNull());
    closeWindow();

    await expectAnswers([false]);
    expect(pageLoads.reload).toHaveBeenCalledTimes(1);
  });
});

describe("the person closes the window", () => {
  test("the answer is false and the input stays", async () => {
    await openConfirmation();
    closeWindow();

    await expectAnswers([false]);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(fieldValue("draft")).toBe("half typed");
  });

  test("while somebody else's new session is being read: the page still reloads", async () => {
    const reads = Promise.withResolvers<void>();
    const heldRead = mock(async () => {
      await reads.promise;
      return jsonResponse({ tenants: [], activeTenantId: "t1" });
    });
    backend.onLogin = () => {
      backend.user.id = "u2";
      backend.answers["/api/auth/tenants"] = heldRead;
    };
    await openConfirmation();
    confirmWithPassword();
    await waitFor(() => expect(heldRead).toHaveBeenCalled());

    closeWindow();
    await expectAnswers([false]);
    expect(pageLoads.reload).not.toHaveBeenCalled();
    reads.resolve();

    await expectOneReload();
  });

  test("during a login that lands on another identity: the page reloads", async () => {
    const loginAnswer = Promise.withResolvers<void>();
    backend.onLogin = async () => {
      await loginAnswer.promise;
      backend.user.id = "u2";
    };
    await openConfirmation();
    confirmWithPassword();
    await waitFor(() => expect(requestsTo(backend, "/api/auth/login")).toHaveLength(1));

    closeWindow();
    await expectWindowClosed();
    loginAnswer.resolve();

    await expectOneReload();
  });

  test("during a login that brings the same person back: the input stays", async () => {
    const loginAnswer = Promise.withResolvers<void>();
    backend.onLogin = () => loginAnswer.promise;
    await openConfirmation();
    confirmWithPassword();
    const readsBefore = requestsTo(backend, "/api/query").length;

    closeWindow();
    loginAnswer.resolve();

    await waitFor(() =>
      expect(requestsTo(backend, "/api/query").length).toBeGreaterThan(readsBefore),
    );
    await expectWindowClosed();
    expect(fieldValue("draft")).toBe("half typed");
    expect(pageLoads.reload).not.toHaveBeenCalled();
  });
});
