import { afterEach, describe, expect, test } from "bun:test";
import {
  CurrentUserProvider,
  createStaticLocaleResolver,
  DispatcherProvider,
  kumikoDefaultTranslations,
  LocaleProvider,
  PrimitivesProvider,
} from "@cosmicdrift/kumiko-renderer";
import type { Dispatcher, DispatcherStatus } from "@cosmicdrift/kumiko-renderer/headless";
import { createStore } from "@cosmicdrift/kumiko-renderer/headless";
import { defaultPrimitives } from "@cosmicdrift/kumiko-renderer/web";
import { fireEvent, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { oauthServerClient } from "../client-plugin.ts";
import { queryKeepingEveryResource, requestFromSearch } from "../consent-request.ts";
import { configureConsentScreen } from "../consent-screen.tsx";
import { defaultTranslations } from "../i18n.ts";

const ANNA = { id: "u1", email: "a@b.c", displayName: "Anna Huber" };

const READY = {
  kind: "ready",
  clientHost: "claude.ai",
  clientLabel: "Claude",
  clientName: "Claude",
  redirectHost: "claude.ai",
  isLoopbackOnly: false,
  tenantId: "tenant-1",
  scopes: [],
  refreshIdleDays: 30,
  connectionMaxDays: 365,
};

type LookupFailure = { readonly code: string; readonly httpStatus: number };

const TEMPORARY_FAILURES: readonly (readonly [string, LookupFailure])[] = [
  ["a network error", { code: "network_error", httpStatus: 0 }],
  ["a 503", { code: "unavailable", httpStatus: 503 }],
  ["a 429", { code: "rate_limited", httpStatus: 429 }],
];

function dispatcherFailingOnce(failure: LookupFailure): Dispatcher {
  let contextCalls = 0;
  return {
    write: async () => ({ isSuccess: true, data: {} }),
    query: async (type: string) => {
      if (type !== "oauth:query:consent-context") return { isSuccess: true, data: null };
      contextCalls += 1;
      return contextCalls === 1
        ? { isSuccess: false, error: { ...failure, message: "lookup failed" } }
        : { isSuccess: true, data: READY };
    },
    batch: async () => ({ isSuccess: true, results: [] }),
    statusStore: createStore<DispatcherStatus>("online"),
    async *stream() {},
    pendingWrites: () => [],
    pendingFiles: () => [],
  } as unknown as Dispatcher;
}

function renderGate(failure: LookupFailure) {
  configureConsentScreen({});
  window.history.replaceState(null, "", "/d/consent?client_id=https://claude.ai/client.json");
  const [Gate] = oauthServerClient().gates ?? [];
  if (Gate === undefined) throw new Error("oauthServerClient() brings no gate");
  const dispatcher = dispatcherFailingOnce(failure);
  const wrapper = ({ children }: { readonly children: ReactNode }): ReactNode => (
    <LocaleProvider
      resolver={createStaticLocaleResolver({ locale: "de" })}
      fallbackBundles={[kumikoDefaultTranslations, defaultTranslations]}
    >
      <PrimitivesProvider value={defaultPrimitives}>
        <CurrentUserProvider user={ANNA}>
          <DispatcherProvider dispatcher={dispatcher}>{children}</DispatcherProvider>
        </CurrentUserProvider>
      </PrimitivesProvider>
    </LocaleProvider>
  );
  return render(
    <Gate>
      <p>app</p>
    </Gate>,
    { wrapper },
  );
}

describe("consent page after a failed lookup", () => {
  afterEach(() => window.history.replaceState(null, "", "/"));

  test.each(TEMPORARY_FAILURES)(
    "%s is a temporary error, and retrying shows the request",
    async (_label, failure) => {
      const view = renderGate(failure);
      await view.findByText(/Vorübergehender Fehler/);
      expect(view.queryByText(/ungültig oder abgelaufen/)).toBeNull();
      fireEvent.click(view.getByText("Erneut versuchen"));
      await view.findByText("Verbinden");
      view.unmount();
    },
  );

  test("a 400 is a refusal without a retry button", async () => {
    const view = renderGate({ code: "validation_error", httpStatus: 400 });
    await view.findByText(/ungültig oder abgelaufen/);
    expect(view.queryByText("Erneut versuchen")).toBeNull();
    expect(view.queryByText(/Vorübergehender Fehler/)).toBeNull();
    view.unmount();
  });
});

describe("resource in the consent request", () => {
  test("is passed on to the handlers", () => {
    expect(requestFromSearch({ resource: "https://app.example.test/api/mcp" })["resource"]).toBe(
      "https://app.example.test/api/mcp",
    );
  });

  test("repeated values do not collapse into one of them", () => {
    const query = queryKeepingEveryResource(
      new URLSearchParams("resource=https://a.example&resource=https://b.example"),
    );
    expect(requestFromSearch(query)["resource"]).toBe("https://a.example https://b.example");
  });
});
