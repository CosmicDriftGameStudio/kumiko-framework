import { describe, expect, mock, test } from "bun:test";
import {
  createStaticLocaleResolver,
  DispatcherProvider,
  kumikoDefaultTranslations,
  LocaleProvider,
} from "@cosmicdrift/kumiko-renderer";
import { createMockDispatcher } from "@cosmicdrift/kumiko-renderer/testing";
import { render, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { type SessionApi, SessionContext } from "../../auth-email-password/web/index.ts";
import { UserHandlers } from "../../user/web/index.ts";
import { UserLocaleSyncGate } from "../web/user-locale-sync-gate.tsx";

function sessionFor(user: { id: string; locale?: string } | null): SessionApi {
  const noop = async (): Promise<void> => {};
  return {
    status: user === null ? "unauthenticated" : "authenticated",
    user: user === null ? null : { email: "a@b.c", displayName: "A", globalRoles: [], ...user },
    activeTenantId: null,
    tenants: [],
    roles: [],
    bootstrapFailure: null,
    login: async () => ({ kind: "failure" }) as never,
    logout: noop,
    switchTenant: noop,
    refresh: noop,
  };
}

function mount(user: { id: string; locale?: string } | null, serverLocale: string | null) {
  const write = mock(async (..._args: unknown[]) => ({ isSuccess: true as const, data: {} }));
  const query = mock(async () => ({
    isSuccess: true as const,
    data: { id: "u1", version: 3, locale: serverLocale },
  }));
  const dispatcher = createMockDispatcher({
    write,
    query,
    batch: async () => ({ isSuccess: true, results: [] }),
  });
  const tree = (session: SessionApi): ReactNode => (
    <LocaleProvider
      resolver={createStaticLocaleResolver({ locale: "de" })}
      fallbackBundles={[kumikoDefaultTranslations]}
    >
      <DispatcherProvider dispatcher={dispatcher}>
        <SessionContext.Provider value={session}>
          <UserLocaleSyncGate>
            <div>child</div>
          </UserLocaleSyncGate>
        </SessionContext.Provider>
      </DispatcherProvider>
    </LocaleProvider>
  );
  const view = render(tree(sessionFor(user)));
  return { write, query, view, tree };
}

describe("UserLocaleSyncGate", () => {
  test("saves the active language exactly once when the user has none", async () => {
    const { write, view, tree } = mount({ id: "u1" }, null);
    await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
    expect(write).toHaveBeenCalledWith(UserHandlers.update, {
      id: "u1",
      version: 3,
      changes: { locale: "de" },
    });
    view.rerender(tree(sessionFor({ id: "u1" })));
    await new Promise((r) => setTimeout(r, 20));
    expect(write).toHaveBeenCalledTimes(1);
  });

  test("never saves when the user already has a language", async () => {
    const { write, query } = mount({ id: "u1", locale: "en" }, "en");
    await new Promise((r) => setTimeout(r, 20));
    expect(query).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });

  test("never saves for a signed-out visitor", async () => {
    const { write, query } = mount(null, null);
    await new Promise((r) => setTimeout(r, 20));
    expect(query).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });

  test("does not overwrite a language another device stored meanwhile", async () => {
    const { write, query } = mount({ id: "u1" }, "fr");
    await waitFor(() => expect(query).toHaveBeenCalledTimes(1));
    expect(write).not.toHaveBeenCalled();
  });
});
