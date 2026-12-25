// Without an explicit `schema` the app fetches GET /api/schema, after the gates.
import { describe, expect, mock, spyOn, test } from "bun:test";
import { type PropsWithChildren, type ReactNode, useSyncExternalStore } from "react";
import {
  type AppSchema,
  createSessionEndedSignal,
  SessionEndedSignalProvider,
  toAppSchema,
  UserRolesProvider,
} from "../../index.ts";
import {
  APP_SCHEMA_API_PATH,
  AppSchemaFetchBoot,
  type AppSchemaFetchResult,
  fetchAppSchema,
} from "../app/app-schema-boot.tsx";
import {
  adminOnly,
  openApp,
  stopAppAfterEach,
  taskEdit,
  taskFeature,
  taskList,
  tasks,
} from "./_app-boot-stage.tsx";
import { act, click, render, screen, waitFor } from "./test-utils.tsx";

stopAppAfterEach();

type SchemaFetch = { readonly url: string; readonly credentials: string | undefined };

/** Answers the schema requests in order, the last answer also every further one. */
function serveSchema(...answers: (() => Response)[]): SchemaFetch[] {
  const requests: SchemaFetch[] = [];
  const answer = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (!url.endsWith(APP_SCHEMA_API_PATH)) return new Response(null, { status: 404 });
    requests.push({ url, credentials: init?.credentials });
    return (answers[requests.length - 1] ?? answers.at(-1) ?? Response.error)();
  };
  spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(answer, { preconnect: globalThis.fetch.preconnect }),
  );
  return requests;
}
const json = (payload: unknown) => () => Response.json(payload);
const status = (code: number) => () => new Response(null, { status: code });
const networkError = () => {
  throw new Error("network down");
};
const taskSchema = json(toAppSchema(tasks));

const signInHint = "You need to sign in to see this.";
const loadFailed = /Couldn't load the app/;
const noOpenScreen = "This app has no screen that's accessible without a role restriction.";
const editForm = () => screen.findByTestId("render-edit-form");

let allowed = false;
const listeners = new Set<() => void>();
const subscribe = (onChange: () => void) => {
  listeners.add(onChange);
  return () => listeners.delete(onChange);
};
const setAllowed = (next: boolean) =>
  act(async () => {
    allowed = next;
    for (const notify of listeners) notify();
  });
function Gate({ children }: PropsWithChildren): ReactNode {
  const open = useSyncExternalStore(subscribe, () => allowed);
  return open ? children : <span data-testid="gate-closed" />;
}

function ScreenIdsShell({
  children,
  schema,
}: PropsWithChildren<{ readonly schema: AppSchema }>): ReactNode {
  return (
    <div>
      <span data-testid="shell-screens">
        {schema.features.flatMap((f) => f.screens.map((s) => s.id)).join()}
      </span>
      {children}
    </div>
  );
}

describe("createKumikoApp schema fetch", () => {
  const crossOrigin = `https://api.example.com${APP_SCHEMA_API_PATH}`;
  test.each([
    ["an explicit schema is never fetched", { schema: tasks }, []],
    [
      "without one GET /api/schema runs same-origin",
      {},
      [{ url: APP_SCHEMA_API_PATH, credentials: "same-origin" }],
    ],
    [
      "a cross-origin schemaUrl is fetched with its cookies",
      { schemaUrl: crossOrigin },
      [{ url: crossOrigin, credentials: "include" }],
    ],
  ])("%s, and the app renders", async (_name, options, fetched) => {
    const requests = serveSchema(taskSchema);
    await openApp(options);
    await editForm();
    expect(requests).toEqual(fetched);
  });

  // Shell and screen have to see the same adapted schema, or a swapped screen exists only in the menu.
  test("adaptSchema swaps the screen itself, not only what the shell gets", async () => {
    serveSchema(taskSchema);
    const swapFormForList = () => toAppSchema(taskFeature("tasks", [taskList]));
    await openApp({ adaptSchema: swapFormForList, shell: ScreenIdsShell });
    await screen.findByTestId("render-list-table-empty");
    expect(screen.getByTestId("shell-screens").textContent).toBe("task-list");
    expect(screen.queryByTestId("render-edit-form")).toBeNull();
  });

  const restrictedOnly = {
    features: [taskFeature("user", [{ ...taskEdit, access: adminOnly }], { navs: [] })],
  };
  test.each([
    ["401", status(401), signInHint],
    ["200 with an invalid payload", json({}), loadFailed],
    ["200 with no open screen", json(restrictedOnly), noOpenScreen],
  ])(
    "%s shows a text instead of throwing, after exactly one fetch",
    async (_name, answer, text) => {
      const requests = serveSchema(answer);
      await openApp();
      await screen.findByText(text);
      // A later, unrelated update must not trigger the fetch again.
      await act(async () => {});
      expect(requests).toHaveLength(1);
    },
  );

  test("a network error offers Reload, which fetches again and renders", async () => {
    const requests = serveSchema(networkError, taskSchema);
    await openApp();
    await screen.findByText(loadFailed);
    expect(requests).toHaveLength(1);
    await click(screen.getByText("Reload"));
    await editForm();
    expect(requests).toHaveLength(2);
  });

  // The server already filtered by role, so an admin's schema can hold only restricted screens; the
  // landing fallback still has to find one.
  test("a SystemAdmin-only schema renders for a SystemAdmin", async () => {
    const screens = [{ ...taskList, id: "admin-list", access: adminOnly }];
    const admin = taskFeature("admin", screens);
    serveSchema(json({ features: [admin] }));
    const asAdmin = ({ children }: PropsWithChildren) => (
      <UserRolesProvider roles={["SystemAdmin"]}>{children}</UserRolesProvider>
    );
    await openApp({ clientFeatures: [{ name: "role-stub", providers: [asAdmin] }] });
    await screen.findByTestId("render-list-table-empty");
    expect(screen.queryByText(noOpenScreen)).toBeNull();
  });

  test("a gate that shows a placeholder keeps the fetch from running, reopening refetches", async () => {
    allowed = false;
    const requests = serveSchema(taskSchema);
    await openApp({ clientFeatures: [{ name: "auth-stub", gates: [Gate] }] });
    await screen.findByTestId("gate-closed");
    expect(requests).toHaveLength(0);

    await setAllowed(true);
    await editForm();
    expect(requests).toHaveLength(1);
    await setAllowed(false);
    expect(screen.queryByTestId("gate-closed")).not.toBeNull();
    await setAllowed(true);
    await editForm();
    expect(requests).toHaveLength(2);
  });
});

// The banner stays as fallback when nobody listens to the session-ended signal.
test.each<[code: number, fired: number, AppSchemaFetchResult]>([
  [401, 1, { kind: "session-ended" }],
  [403, 0, { kind: "unauthorized" }],
])("%d shows the banner, the session-ended signal fires %d times", async (code, fired, result) => {
  serveSchema(status(code));
  expect(await fetchAppSchema(new AbortController().signal)).toEqual(result);

  const signal = createSessionEndedSignal();
  const listener = mock(() => {});
  signal.subscribe(listener);
  render(
    <SessionEndedSignalProvider signal={signal}>
      <AppSchemaFetchBoot onLoaded={() => {}} />
    </SessionEndedSignalProvider>,
  );
  await screen.findByText(signInHint);
  // The signal fires in a passive effect after the banner's commit.
  await waitFor(() => expect(listener).toHaveBeenCalledTimes(fired));
});
