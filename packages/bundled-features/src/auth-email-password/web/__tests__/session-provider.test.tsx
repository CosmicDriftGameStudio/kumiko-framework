import { beforeEach, describe, expect, mock, test } from "bun:test";
import { registerUnsavedInputSource, useOptionalCurrentUser } from "@cosmicdrift/kumiko-renderer";
import { createLiveDispatcher } from "@cosmicdrift/kumiko-renderer/live";
import {
  type NotificationTenantSwitch,
  NotificationTenantSwitchContext,
} from "@cosmicdrift/kumiko-renderer/web";
import { act, render, waitFor } from "@testing-library/react";
import { type ReactNode, useContext } from "react";
import { type SessionApi, SessionProvider, useSession } from "../session.tsx";
import { emptyResponse, jsonResponse } from "./fetch-mock.ts";
import { installAuthBackend, installLocationMocks, requestsTo, settle } from "./test-utils.tsx";

const backend = installAuthBackend();
const pageLoads = installLocationMocks();

let session: SessionApi | undefined;
let tenantSwitch: NotificationTenantSwitch | null = null;
let currentUser: ReturnType<typeof useOptionalCurrentUser>;
const seenUsers = new Set<unknown>();

beforeEach(() => {
  seenUsers.clear();
});

function SessionProbe(): ReactNode {
  session = useSession();
  tenantSwitch = useContext(NotificationTenantSwitchContext);
  currentUser = useOptionalCurrentUser();
  if (currentUser !== undefined) seenUsers.add(currentUser);
  return null;
}

const mountSession = () =>
  render(
    <SessionProvider>
      <SessionProbe />
    </SessionProvider>,
  );

async function openSignedInPage() {
  const page = mountSession();
  await waitFor(() => expect(session?.status).toBe("authenticated"));
  return page;
}

const readSessionAgain = () => act(async () => session?.refresh());

describe("the renderer's current user", () => {
  test("a signed-in session exposes id, email, name and the effective time zone", async () => {
    backend.user = {
      id: "u1",
      email: "ines@example.com",
      displayName: "Ines",
      effectiveTimeZone: "Europe/Berlin",
      roles: "[]",
    };
    await openSignedInPage();

    expect(currentUser).toEqual({
      id: "u1",
      email: "ines@example.com",
      displayName: "Ines",
      timeZone: "Europe/Berlin",
      tenantId: "t1",
    });
  });

  test("a signed-out session exposes no current user", async () => {
    backend.answers["/api/query"] = emptyResponse(401);
    mountSession();

    await waitFor(() => expect(requestsTo(backend, "/api/query")).not.toHaveLength(0));
    await settle();
    expect(seenUsers.size).toBe(0);
  });

  test("a refresh with an identical profile keeps the same reference", async () => {
    await openSignedInPage();

    await readSessionAgain();

    expect(requestsTo(backend, "/api/query")).toHaveLength(2);
    expect(seenUsers.size).toBe(1);
  });
});

test("logout forgets all kumiko.list.* and kumiko.nav.* entries, keeps foreign keys", async () => {
  window.sessionStorage.setItem("kumiko.list.t1.u1.orders", '{"params":{"q":"acme"}}');
  window.sessionStorage.setItem("kumiko.list.identity", "t1.u1");
  window.sessionStorage.setItem("kumiko.nav.collapsed", '["app:nav:orders"]');
  window.sessionStorage.setItem("kumiko.nav.revealedScreen", "app:screen:orders");
  window.sessionStorage.setItem("other.app.key", "keep");
  await openSignedInPage();

  await act(async () => session?.logout());

  const remaining = Array.from({ length: window.sessionStorage.length }, (_, index) =>
    window.sessionStorage.key(index),
  );
  expect(remaining).toEqual(["other.app.key"]);
});

test("loading the session drops unsent messages of other people, keeps the own in every tenant", async () => {
  const draft = (tenantId: string, userId: string) =>
    `kumiko:draft-id:mailto|${userId}|${JSON.stringify([tenantId, "note"])}`;
  const own = draft("t1", "u1");
  const ownElsewhere = draft("t2", "u1");
  for (const key of [own, ownElsewhere, draft("t1", "u2")]) {
    window.sessionStorage.setItem(key, "text");
  }
  backend.user = { id: "u1", email: "ines@example.com", displayName: "Ines", roles: "[]" };

  await openSignedInPage();

  const kept = Object.keys(window.sessionStorage).filter((key) => key.includes("draft-id"));
  expect(kept.sort()).toEqual([own, ownElsewhere]);
});

describe("the notification list switches the tenant", () => {
  const steps: string[] = [];

  function answerSwitchWith(answer: () => Response): void {
    backend.answers["/api/auth/switch-tenant"] = () => {
      steps.push("server-switch");
      return answer();
    };
  }

  const openReminder = () => tenantSwitch?.switchTo("t2", "/reminders/r-1");

  beforeEach(async () => {
    steps.length = 0;
    pageLoads.assign.mockImplementation((url) => {
      steps.push(`load:${url}`);
    });
    answerSwitchWith(emptyResponse(200));
    await openSignedInPage();
  });

  test("at the server first and only then loads the target in the new tenant", async () => {
    expect(await openReminder()).toBe("switched");
    expect(steps).toEqual(["server-switch", "load:/reminders/r-1"]);
  });

  test("a refused switch throws and loads nothing", async () => {
    answerSwitchWith(emptyResponse(403));
    await expect(openReminder()).rejects.toThrow();
    expect(steps).toEqual(["server-switch"]);
  });

  test("a tenant that asks for a second factor is opened with the question", async () => {
    answerSwitchWith(() =>
      jsonResponse({ isSuccess: true, mfaRequired: true, challengeToken: "c" }),
    );
    await openReminder();
    const target = `${window.location.origin}/reminders/r-1?notificationTenant=t2`;
    expect(steps).toEqual(["server-switch", `load:${target}`]);
  });

  test("unsaved input stops the switch before the server is touched", async () => {
    const unregister = registerUnsavedInputSource(() => true);
    try {
      expect(await openReminder()).toBe("unsaved-input");
      expect(steps).toEqual([]);
    } finally {
      unregister();
    }
  });
});

describe("the dispatcher learns which administration the page belongs to", () => {
  const sentHeaders: Headers[] = [];
  let dispatcher: ReturnType<typeof createLiveDispatcher>;

  beforeEach(() => {
    sentHeaders.length = 0;
    const dispatcherFetch = mock(async (_url: RequestInfo | URL, init?: RequestInit) => {
      sentHeaders.push(new Headers(init?.headers));
      return jsonResponse({ isSuccess: true, data: {} });
    });
    dispatcher = createLiveDispatcher({ fetch: dispatcherFetch as unknown as typeof fetch });
    backend.tenants = [
      { tenantId: "t1", roles: [] },
      { tenantId: "t-other", roles: [] },
    ];
  });

  async function administrationNamedByWrite(): Promise<string | null | undefined> {
    await dispatcher.write("app:write:x:create", {});
    return sentHeaders.at(-1)?.get("X-Tenant");
  }

  test("a loaded session names its administration, a signed-out one names none", async () => {
    await openSignedInPage();
    expect(await administrationNamedByWrite()).toBe("t1");

    await session?.logout();
    await waitFor(() => expect(pageLoads.reload).toHaveBeenCalled());
    expect(await administrationNamedByWrite()).toBeNull();
  });

  test("a public page reached without a page load names none", async () => {
    const { unmount } = await openSignedInPage();
    unmount();
    expect(await administrationNamedByWrite()).toBeNull();
  });

  test("after a switch the old page keeps naming its own until it reloads", async () => {
    await openSignedInPage();
    await session?.switchTenant("t-office");
    expect(await administrationNamedByWrite()).toBe("t1");
  });

  test("a switch in another tab does not move an open page along on a refresh", async () => {
    await openSignedInPage();
    backend.activeTenantId = "t-other";
    await readSessionAgain();

    expect(pageLoads.reload).not.toHaveBeenCalled();
    expect(await administrationNamedByWrite()).toBe("t1");
  });

  test("a page left behind by another tab can follow it there", async () => {
    await openSignedInPage();
    backend.activeTenantId = "t-other";
    await readSessionAgain();
    await session?.switchTenant("t-other");

    expect(pageLoads.reload).toHaveBeenCalledTimes(1);
  });

  test("a refused switch to an administration the session is not in still fails", async () => {
    await openSignedInPage();
    backend.answers["/api/auth/switch-tenant"] = () => jsonResponse({ error: "not_a_member" }, 403);

    await expect(session?.switchTenant("t-other")).rejects.toThrow();
    expect(pageLoads.reload).not.toHaveBeenCalled();
  });

  test("a switch after the session ended loads the page again for the sign-in", async () => {
    await openSignedInPage();
    backend.signedIn = false;
    await session?.switchTenant("t-other");

    expect(pageLoads.reload).toHaveBeenCalledTimes(1);
  });

  test("another person's session loads the page again", async () => {
    await openSignedInPage();
    backend.user.id = "u2";
    await readSessionAgain();

    expect(pageLoads.reload).toHaveBeenCalledTimes(1);
  });
});
