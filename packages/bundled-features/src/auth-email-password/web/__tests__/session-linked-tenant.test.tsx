import { beforeEach, describe, expect, test } from "bun:test";
import { kumikoDefaultTranslations } from "@cosmicdrift/kumiko-renderer";
import { readActiveTenantId } from "@cosmicdrift/kumiko-renderer/live";
import { screen, waitFor } from "@testing-library/react";
import { type ReactNode, useEffect } from "react";
import type {
  MfaSetupComponentProps,
  MfaVerifyComponentProps,
  SessionAuthGateOptions,
} from "../auth-gate.tsx";
import { defaultTranslations } from "../i18n.ts";
import { useSession } from "../session.tsx";
import { emptyResponse } from "./fetch-mock.ts";
import {
  clickButton,
  gatedApp,
  installAuthBackend,
  installLocationMocks,
  renderUi,
  requestsTo,
  signInWithPassword,
  startSignedOut,
} from "./test-utils.tsx";

const HOME = { tenantId: "t-home", roles: [], name: "Home Ltd" };
const OFFICE = { tenantId: "t-office", roles: [], name: "Office GmbH" };
const LINK_TO_OFFICE = `?id=c-1&notificationTenant=${OFFICE.tenantId}`;
const SWITCH_FAILED = "The switch did not work. Please try again.";
const STAY_BUTTON = /^Stay/;

const backend = installAuthBackend();
const pageLoads = installLocationMocks();
const appMounts: string[] = [];

beforeEach(() => {
  appMounts.length = 0;
  backend.activeTenantId = HOME.tenantId;
  backend.tenants = [HOME, OFFICE];
});

function App(): ReactNode {
  useEffect(() => {
    appMounts.push(window.location.search);
    void fetch("/api/query", { method: "POST", body: JSON.stringify({ type: "app:query:data" }) });
  }, []);
  return <div data-testid="app">app</div>;
}

/** The app below the gate must do nothing before the person chose. */
function expectAppUntouched(): void {
  expect(appMounts).toEqual([]);
  const queryTypes = requestsTo(backend, "/api/query").map(({ body }) => body["type"]);
  expect(queryTypes).not.toContain("app:query:data");
}

const requestedSwitches = () =>
  requestsTo(backend, "/api/auth/switch-tenant").map(({ body }) => body["tenantId"]);

function FactorButtons({
  onConfirm,
  onCancel,
  cancelLabel,
}: Pick<MfaVerifyComponentProps, "onCancel" | "cancelLabel"> & {
  readonly onConfirm: () => void;
}): ReactNode {
  return (
    <>
      <button type="button" onClick={onConfirm}>
        Confirm
      </button>
      <button type="button" onClick={() => onCancel?.()}>
        {cancelLabel}
      </button>
    </>
  );
}

// Like the real pages: the code page reads the session again before onSuccess, the setup page
// does not.
function CodePage({ challengeToken, onSuccess, ...cancel }: MfaVerifyComponentProps): ReactNode {
  const { refresh } = useSession();
  const confirm = async (): Promise<void> => {
    backend.activeTenantId = OFFICE.tenantId;
    await refresh();
    onSuccess?.();
  };
  return (
    <>
      <p>{`code ${challengeToken}`}</p>
      <FactorButtons {...cancel} onConfirm={() => void confirm()} />
    </>
  );
}

function SetupPage({
  preauthSetupToken,
  accountLabel: _accountLabel,
  onSuccess,
  ...cancel
}: MfaSetupComponentProps): ReactNode {
  return (
    <>
      <p>{`setup ${preauthSetupToken}`}</p>
      <FactorButtons {...cancel} onConfirm={() => onSuccess?.()} />
    </>
  );
}

function open(address: string, gateOptions: SessionAuthGateOptions = {}): void {
  window.history.replaceState({ keep: "state" }, "", address);
  renderUi(gatedApp(<App />, gateOptions), {
    bundles: [defaultTranslations, kumikoDefaultTranslations],
  });
}

async function openAndWaitForQuestion(options: SessionAuthGateOptions = {}): Promise<void> {
  open(`/credit${LINK_TO_OFFICE}`, options);
  await screen.findByRole("button", { name: STAY_BUTTON });
}

const switchToOffice = () => clickButton(`Switch to ${OFFICE.name}`);
const stayHome = () => clickButton(`Stay in ${HOME.name}`);

describe("a link from a mail into another administration asks before it switches", () => {
  test("names both administrations and keeps the app unmounted and silent", async () => {
    await openAndWaitForQuestion();
    screen.getByText(`This page belongs to ${OFFICE.name}`);
    screen.getByText(`You are currently working in ${HOME.name}. To open it, switch workspaces.`);
    screen.getByRole("button", { name: `Switch to ${OFFICE.name}` });
    screen.getByRole("button", { name: `Stay in ${HOME.name}` });
    expectAppUntouched();
    expect(requestedSwitches()).toEqual([]);
    // Kept until the person chose: a reload of the open question asks again.
    expect(window.location.search).toBe(LINK_TO_OFFICE);
  });

  test("without names the texts say so and never show an id", async () => {
    backend.tenants = [HOME, OFFICE].map(({ tenantId, roles }) => ({ tenantId, roles }));
    await openAndWaitForQuestion();
    screen.getByText("This page belongs to another workspace");
    screen.getByRole("button", { name: "Switch workspace" });
    screen.getByRole("button", { name: "Stay here" });
    expect(document.body.textContent).not.toContain(OFFICE.tenantId);
    expect(document.body.textContent).not.toContain(HOME.tenantId);
  });

  test.each([
    ["the administration is already active", HOME.tenantId, [HOME, OFFICE]],
    ["the person does not belong to it", "t-foreign", [HOME, OFFICE]],
    ["the person has only one administration", OFFICE.tenantId, [HOME]],
  ])("asks nothing when %s, and still cleans the address", async (_case, linked, tenants) => {
    backend.tenants = tenants;
    open(`/credit?id=c-1&notificationTenant=${linked}`);
    await screen.findByTestId("app");
    expect(screen.queryByRole("button", { name: STAY_BUTTON })).toBeNull();
    expect(requestedSwitches()).toEqual([]);
    expect(window.location.search).toBe("?id=c-1");
  });
});

describe("the person chose", () => {
  test("switching changes the administration, then loads the link's address", async () => {
    await openAndWaitForQuestion();
    switchToOffice();
    await waitFor(() => expect(pageLoads.reload).toHaveBeenCalledTimes(1));
    expect(requestedSwitches()).toEqual([OFFICE.tenantId]);
    expect(window.location.search).toBe("?id=c-1");
    expectAppUntouched();
    // Until the reload the page belongs to the administration it was opened in: the server
    // refuses it.
    expect(readActiveTenantId()).toBe(HOME.tenantId);
  });

  test("staying shows the app in the administration the person is in", async () => {
    await openAndWaitForQuestion();
    stayHome();
    await screen.findByTestId("app");
    expect(screen.queryByRole("button", { name: STAY_BUTTON })).toBeNull();
    expect(requestedSwitches()).toEqual([]);
    expect(window.location.search).toBe("?id=c-1");
    expect(window.history.state).toEqual({ keep: "state" });
    expect(pageLoads.reload).not.toHaveBeenCalled();
    expect(readActiveTenantId()).toBe(HOME.tenantId);
  });

  test("a refused switch says so on the page and leaves both buttons", async () => {
    backend.answers["/api/auth/switch-tenant"] = emptyResponse(403);
    await openAndWaitForQuestion();
    switchToOffice();
    await screen.findByText(SWITCH_FAILED);
    expect(requestedSwitches()).toEqual([OFFICE.tenantId]);
    expect(pageLoads.reload).not.toHaveBeenCalled();
    expect(appMounts).toEqual([]);
    screen.getByRole("button", { name: `Switch to ${OFFICE.name}` });
    stayHome();
    await screen.findByTestId("app");
  });

  test("another tab switched there first: the page loads instead of failing", async () => {
    await openAndWaitForQuestion();
    backend.activeTenantId = OFFICE.tenantId;
    switchToOffice();
    await waitFor(() => expect(pageLoads.reload).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(SWITCH_FAILED)).toBeNull();
  });

  test("a session that ended under the question leads to the sign-in, keeps the link", async () => {
    await openAndWaitForQuestion();
    backend.signedIn = false;
    switchToOffice();
    await waitFor(() => expect(pageLoads.reload).toHaveBeenCalledTimes(1));
    expect(window.location.search).toBe(LINK_TO_OFFICE);
    expect(screen.queryByText(SWITCH_FAILED)).toBeNull();
  });
});

describe("the other administration asks for a second factor", () => {
  test.each([
    ["a code", { mfaRequired: true, challengeToken: "c" }, "code c"],
    ["a factor to set up", { mfaSetupRequired: true, preauthSetupToken: "p" }, "setup p"],
  ])("%s is asked before the page opens, also after going back", async (_case, factor, step) => {
    backend.switchFactor = factor;
    await openAndWaitForQuestion({ mfaVerifyScreen: CodePage, mfaSetupScreen: SetupPage });
    switchToOffice();
    await screen.findByText(step);
    expect(pageLoads.reload).not.toHaveBeenCalled();
    expect(appMounts).toEqual([]);

    clickButton("Back");
    switchToOffice();
    await screen.findByText(step);
    clickButton("Confirm");
    await waitFor(() => expect(pageLoads.reload).toHaveBeenCalled());
    expectAppUntouched();
  });

  test.each([
    ["an app without a page for the second factor", { mfaRequired: true, challengeToken: "c" }],
    ["an answer that asks for a factor but brings no token", { mfaSetupRequired: true }],
  ])("%s says the switch failed", async (_name, factor) => {
    backend.switchFactor = factor;
    await openAndWaitForQuestion();
    switchToOffice();
    await screen.findByText(SWITCH_FAILED);
    expect(pageLoads.reload).not.toHaveBeenCalled();
  });
});

describe("the link is opened with an ended session", () => {
  test.each([
    ["a page", "/credit"],
    ["the app root, despite a landing page", "/"],
  ])("to %s: it survives the sign-in, then the question comes", async (_name, path) => {
    startSignedOut(backend);
    backend.landingPath = "/dashboard";
    open(`${path}${LINK_TO_OFFICE}`);
    await screen.findByLabelText(/^Email/);
    expect(window.location.search).toBe(LINK_TO_OFFICE);
    expect(appMounts).toEqual([]);

    signInWithPassword();

    await screen.findByRole("button", { name: STAY_BUTTON });
    expectAppUntouched();
    expect(pageLoads.replace).not.toHaveBeenCalled();
  });

  test("a gate with a loginUrl hands the parameter over in next", async () => {
    startSignedOut(backend);
    open(`/credit${LINK_TO_OFFICE}`, { loginUrl: "https://example.com/login" });
    await waitFor(() => expect(pageLoads.replace).toHaveBeenCalledTimes(1));
    const target = new URL(String(pageLoads.replace.mock.calls[0]?.[0]));
    expect(target.searchParams.get("next")).toBe(`/credit${LINK_TO_OFFICE}`);
  });
});
