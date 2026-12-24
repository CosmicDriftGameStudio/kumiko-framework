import { beforeAll, describe, expect, test } from "bun:test";
import { buildAppSchema } from "@cosmicdrift/kumiko-framework/engine";
import { createLateBoundHolder } from "@cosmicdrift/kumiko-testing/helpers";
import {
  ACCOUNT_SECURITY_SCREEN_ID,
  accountSecurityMfaStatusVisibility,
  createAccountSecurityFeature,
} from "../account-security/index.ts";
import {
  confirmationOf,
  mfaStackForSuite,
  PASSWORD,
  type TotpStart,
} from "../auth-mfa/__tests__/mfa-stage.ts";
import { AuthMfaHandlers } from "../auth-mfa/index.ts";
import { makeSessionHelpers, TENANT } from "../sessions/__tests__/test-helpers.ts";
import { createSessionCallbacks, type SessionCallbacks } from "../sessions/session-callbacks.ts";
import { sessionCallbacksFromLateBound } from "../sessions/testing.ts";

const callbacks = createLateBoundHolder<SessionCallbacks>("session-callbacks");
const authConfig = sessionCallbacksFromLateBound(callbacks).asAuthConfig();
const { stack } = mfaStackForSuite({
  authConfig,
  features: () => [createAccountSecurityFeature()],
});
beforeAll(() => callbacks.set(createSessionCallbacks({ db: stack.db })));
const http = makeSessionHelpers(stack, TENANT, authConfig.sessionCreator);

function screenOf(qualifiedName: string) {
  const [featureName, , screenId] = qualifiedName.split(":");
  const screen = buildAppSchema(stack.registry)
    .features.find((feature) => feature.featureName === featureName)
    ?.screens.find(({ id }) => id === screenId);
  if (!screen) throw new Error(`screen ${qualifiedName} missing from the app schema`);
  return screen;
}

function dashboardPanels() {
  const screen = screenOf(`account-security:screen:${ACCOUNT_SECURITY_SCREEN_ID}`);
  if (screen.type !== "dashboard") throw new Error("expected the account-security dashboard");
  return screen.panels;
}

function sessionList() {
  const screen = screenOf("sessions:screen:my-sessions");
  if (screen.type !== "projectionList") throw new Error("expected a projectionList");
  return screen;
}

/** A new user with `sessions` sessions, seen from the last of them. */
async function signedInUser(sessions = 1) {
  const email = `dashboard-${crypto.randomUUID()}@example.com`;
  await http.seedUser(email, PASSWORD);
  const sids: string[] = [];
  let current = { token: "", sid: "" };
  for (let session = 0; session < sessions; session += 1) {
    current = await http.login(email, PASSWORD);
    sids.push(current.sid);
  }
  async function send<T>(path: string, type: string, payload: object): Promise<T> {
    const response = await http.authedPost(path, current.token, { type, payload });
    expect(response.status).toBe(200);
    return (await response.json()).data;
  }
  const query = <T>(type: string, payload: object) => send<T>("/api/query", type, payload);
  return {
    email,
    sids,
    currentSid: current.sid,
    write: <T>(type: string, payload: object) => send<T>("/api/write", type, payload),
    async mfaEnabled(): Promise<unknown> {
      const { field, query: type } = accountSecurityMfaStatusVisibility;
      return (await query<Record<string, unknown>>(type, {}))[field];
    },
    async listedSessions(payload: object) {
      const { query: type } = sessionList();
      const { rows } = await query<{ rows: { id: string; current: boolean }[] }>(type, payload);
      return rows;
    },
  };
}

describe("account-security dashboard on a real stack", () => {
  test("its panels show wired screens that every signed-in user may open", () => {
    const targets = dashboardPanels().flatMap((panel) =>
      panel.kind === "screen" ? [panel.screen] : [],
    );
    const accessOf = (target: string) => [target, screenOf(target).access] as const;
    expect(Object.fromEntries(targets.map(accessOf))).toEqual({
      "auth-mfa:screen:auth-mfa-enable": {
        openToAll: {
          reason:
            "each signed-in user may enroll their own account in MFA, mirroring the enable-start handler",
        },
      },
      "auth-mfa:screen:auth-mfa-regenerate-recovery": {
        openToAll: {
          reason:
            "each signed-in user may regenerate their own recovery codes, mirroring the regenerate-recovery handler",
        },
      },
      "auth-mfa:screen:auth-mfa-disable": {
        openToAll: {
          reason: "each signed-in user may turn off their own MFA, mirroring the disable handler",
        },
      },
      "sessions:screen:my-sessions": {
        openToAll: {
          reason:
            "each signed-in user views and revokes only their own sessions, mirroring the mine/revoke handlers",
        },
      },
    });
    expect(targets).toEqual([
      "auth-mfa:screen:auth-mfa-enable",
      "auth-mfa:screen:auth-mfa-regenerate-recovery",
      "auth-mfa:screen:auth-mfa-disable",
      "sessions:screen:my-sessions",
    ]);
  });

  test("a plain user sees MFA as off and exactly their own sessions", async () => {
    const user = await signedInUser(2);

    expect(await user.mfaEnabled()).toBe(false);
    const rows = await user.listedSessions({ limit: 50 });
    expect(rows.map(({ id }) => id).sort()).toEqual([...user.sids].sort());
    expect(rows.find(({ current }) => current)?.id).toBe(user.currentSid);
  });

  test("the list's revoke-all-others action leaves only the current session", async () => {
    const user = await signedInUser(2);
    const action = sessionList().toolbarActions?.find(({ id }) => id === "revoke-all-others");
    if (action?.kind !== "writeHandler") throw new Error("expected a writeHandler toolbar action");

    await user.write(action.handler, action.payload ?? {});

    expect((await user.listedSessions({})).map(({ id }) => id)).toEqual([user.currentSid]);
  });

  test("enabling MFA through the embedded handlers flips which panels are visible", async () => {
    const user = await signedInUser();

    const accountLabel = user.email;
    const start = await user.write<TotpStart>(AuthMfaHandlers.enableStart, { accountLabel });
    await user.write(AuthMfaHandlers.enableConfirm, confirmationOf(start));

    expect(await user.mfaEnabled()).toBe(true);
    const visible = dashboardPanels().filter(
      (panel) =>
        panel.kind === "screen" &&
        (panel.visibleWhen === undefined ||
          ("eq" in panel.visibleWhen && panel.visibleWhen.eq === true)),
    );
    expect(visible.map(({ id }) => id)).toEqual(["mfa-regenerate", "mfa-disable", "sessions"]);
  });
});
