// Stage of the DOM tests: provider tree, injected or real session, a scripted auth server,
// recorded page loads and the steps a person takes on the forms.

import { afterEach, beforeEach, mock } from "bun:test";
import {
  BasePathProvider,
  createStaticLocaleResolver,
  DispatcherProvider,
  LocaleProvider,
  PrimitivesProvider,
  type TranslationsByLocale,
  useUnsavedInputSource,
} from "@cosmicdrift/kumiko-renderer";
import type { Dispatcher, LocaleResolver } from "@cosmicdrift/kumiko-renderer/headless";
import { defaultPrimitives } from "@cosmicdrift/kumiko-renderer/web";
import { act, cleanup, fireEvent, type RenderResult, render, screen } from "@testing-library/react";
import { type ReactElement, type ReactNode, useState } from "react";
import type { TenantSummary } from "../auth-client.ts";
import { makeSessionAuthGate, type SessionAuthGateOptions } from "../auth-gate.tsx";
import { defaultTranslations } from "../i18n.ts";
import type { SessionApi, SessionState } from "../session.tsx";
import { SessionContext } from "../session.tsx";
import { answerWith, emptyResponse, jsonResponse, type SentRequest } from "./fetch-mock.ts";

const sharedEnResolver = createStaticLocaleResolver({ locale: "en" });

export type MakeSessionApiOptions = Partial<SessionState> & {
  readonly login?: SessionApi["login"];
  readonly logout?: SessionApi["logout"];
  readonly switchTenant?: SessionApi["switchTenant"];
  readonly refresh?: SessionApi["refresh"];
};

export function makeSessionApi(overrides: MakeSessionApiOptions = {}): SessionApi {
  const { login, logout, switchTenant, refresh, ...stateOverrides } = overrides;
  const base: SessionState = {
    status: "authenticated",
    user: {
      id: "test-user",
      email: "user@example.com",
      displayName: "Test User",
      globalRoles: [],
    },
    activeTenantId: "tenant-1",
    tenants: [{ tenantId: "tenant-1", roles: ["Admin"] }],
    roles: ["Admin"],
    bootstrapFailure: null,
    signedOutReason: null,
    ...stateOverrides,
  };
  return {
    ...base,
    login:
      login ??
      mock<SessionApi["login"]>(async () => ({
        kind: "success",
        data: {
          token: "test-token",
          user: { id: "test-user", tenantId: "tenant-1", roles: ["Admin"] },
        },
      })),
    logout: logout ?? mock<SessionApi["logout"]>(async () => {}),
    switchTenant: switchTenant ?? mock<SessionApi["switchTenant"]>(async () => {}),
    refresh: refresh ?? mock<SessionApi["refresh"]>(async () => {}),
  };
}

export function signedOutSession(login?: SessionApi["login"]): SessionApi {
  return makeSessionApi({ status: "unauthenticated", user: null, ...(login && { login }) });
}

/** Mounts `ui` with English texts and the default primitives, without any session. */
export function renderUi(
  ui: ReactNode,
  options: {
    readonly resolver?: LocaleResolver;
    readonly bundles?: readonly TranslationsByLocale[];
  } = {},
): RenderResult {
  return render(
    <PrimitivesProvider value={defaultPrimitives}>
      <LocaleProvider
        resolver={options.resolver ?? sharedEnResolver}
        fallbackBundles={options.bundles ?? [defaultTranslations]}
      >
        {ui}
      </LocaleProvider>
    </PrimitivesProvider>,
  );
}

/** Mounts `ui` below an injected session, signed in unless the test says otherwise. */
export function renderWithProviders(
  ui: ReactElement,
  options: {
    readonly resolver?: LocaleResolver;
    readonly session?: SessionApi;
    readonly dispatcher?: Dispatcher;
    readonly basePath?: string;
  } = {},
): RenderResult & { readonly session: SessionApi } {
  const { resolver, dispatcher, basePath, session = makeSessionApi() } = options;
  const tree = (
    <BasePathProvider basePath={basePath}>
      <SessionContext.Provider value={session}>{ui}</SessionContext.Provider>
    </BasePathProvider>
  );
  const result = renderUi(
    dispatcher ? <DispatcherProvider dispatcher={dispatcher}>{tree}</DispatcherProvider> : tree,
    resolver && { resolver },
  );
  return { ...result, session };
}

/** The app behind the real gate and a real session, which talk to the scripted auth server. */
export function gatedApp(app: ReactNode, options: SessionAuthGateOptions = {}): ReactElement {
  const Gate = makeSessionAuthGate(options);
  return <Gate>{app}</Gate>;
}

// path=/ on both sides: without it the cookie takes the path of whatever URL an earlier test left
// behind and survives into other files of the shared DOM run.
export function setCsrfCookie(token: string): void {
  // biome-ignore lint/suspicious/noDocumentCookie: readCsrfToken reads document.cookie synchronously, so the test seeds it the same way
  document.cookie = `kumiko_csrf=${token}; path=/`;
}

export function clearCsrfCookie(): void {
  // biome-ignore lint/suspicious/noDocumentCookie: counterpart of setCsrfCookie
  document.cookie = "kumiko_csrf=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/";
}

type RouteAnswer = (body: SentRequest["body"]) => Response | Promise<Response>;

export type AuthBackend = {
  signedIn: boolean;
  user: { id: string; email: string; displayName: string; [extra: string]: unknown };
  activeTenantId: string;
  tenants: readonly TenantSummary[];
  landingPath: string | undefined;
  /** Runs before the login route answers: hold the answer or change who and where one lands. */
  onLogin: () => void | Promise<void>;
  /** Makes the login or the tenant switch ask for a second factor instead of finishing. */
  loginFactor: Record<string, unknown> | undefined;
  switchFactor: Record<string, unknown> | undefined;
  /** Replaces a route for the rest of the test, or for its next request only. */
  answers: Record<string, RouteAnswer>;
  nextAnswers: Record<string, RouteAnswer>;
  requests: SentRequest[];
};

const freshBackend = (): AuthBackend => ({
  signedIn: true,
  user: { id: "u1", email: "u@example.com", displayName: "U", roles: "[]" },
  activeTenantId: "t1",
  tenants: [],
  landingPath: undefined,
  onLogin: () => {},
  loginFactor: undefined,
  switchFactor: undefined,
  answers: {},
  nextAnswers: {},
  requests: [],
});

async function answerAuthRequest(
  backend: AuthBackend,
  { path, body }: SentRequest,
): Promise<Response> {
  const scripted = backend.nextAnswers[path] ?? backend.answers[path];
  delete backend.nextAnswers[path];
  if (scripted !== undefined) return scripted(body);

  const { activeTenantId, landingPath, loginFactor, switchFactor, tenants } = backend;
  switch (path) {
    case "/api/auth/tenants":
      return backend.signedIn ? jsonResponse({ tenants, activeTenantId }) : jsonResponse({}, 401);
    case "/api/query":
      return backend.signedIn ? jsonResponse({ data: backend.user }) : jsonResponse({}, 401);
    case "/api/auth/switch-tenant":
      if (!backend.signedIn) return jsonResponse({}, 401);
      if (body["tenantId"] === activeTenantId) {
        return jsonResponse({ error: "already_in_tenant" }, 400);
      }
      if (switchFactor !== undefined) return jsonResponse({ isSuccess: true, ...switchFactor });
      backend.activeTenantId = String(body["tenantId"]);
      return jsonResponse({ isSuccess: true });
    case "/api/auth/login": {
      await backend.onLogin();
      backend.signedIn = true;
      // The gate only reads the session again when the server set the csrf cookie with it.
      setCsrfCookie("login-token");
      const user = { id: backend.user.id, tenantId: backend.activeTenantId, roles: [] };
      const session = loginFactor ?? { token: "t", user, landingPath };
      return jsonResponse({ isSuccess: true, ...session });
    }
    case "/api/auth/logout":
      return jsonResponse({});
    default:
      return emptyResponse(404)();
  }
}

/** A signed-in browser per test; a test scripts the server by assigning to the returned object. */
export function installAuthBackend(): AuthBackend {
  const backend = freshBackend();
  const pristineFetch = globalThis.fetch;
  beforeEach(() => {
    Object.assign(backend, freshBackend());
    setCsrfCookie("initial-token");
    answerWith(async (path, init) => {
      const request = { path, body: JSON.parse(String(init?.body ?? "{}")) };
      backend.requests.push(request);
      return answerAuthRequest(backend, request);
    });
  });
  afterEach(() => {
    // The preload's cleanup runs after this hook: an effect flushed by that unmount would hit the
    // real fetch.
    cleanup();
    clearCsrfCookie();
    globalThis.fetch = pristineFetch;
  });
  return backend;
}

/** Without the csrf cookie the session settles as signed out before any request. */
export function startSignedOut(backend: AuthBackend): void {
  backend.signedIn = false;
  clearCsrfCookie();
}

export function requestsTo(backend: AuthBackend, path: string): SentRequest[] {
  return backend.requests.filter((request) => request.path === path);
}

/** Records page loads instead of leaving the test page. */
export function installLocationMocks() {
  const { assign, reload, replace } = window.location;
  const pageLoads = {
    assign: mock((_url: string | URL): void => {}),
    reload: mock((): void => {}),
    replace: mock((_url: string | URL): void => {}),
  };
  beforeEach(() => {
    pageLoads.assign.mockClear();
    pageLoads.reload.mockClear();
    pageLoads.replace.mockClear();
    Object.assign(window.location, pageLoads);
  });
  afterEach(() => {
    Object.assign(window.location, { assign, reload, replace });
  });
  return pageLoads;
}

export function openAddress(address: string): void {
  window.history.replaceState(null, "", address);
}

/** Lets a session that settles without a request, and the effects behind it, run through. */
export async function settle(): Promise<void> {
  await act(async () => {});
}

export function fillIn(label: string | RegExp, value: string): void {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

export function clickButton(name: string | RegExp): void {
  fireEvent.click(screen.getByRole("button", { name }));
}

export function signInWithPassword(): void {
  fillIn(/^Email/, "u@example.com");
  fillIn(/^Password/, "pw-1234567");
  clickButton("Sign in");
}

/** Unsaved input of the page below the gate; find it by its label "draft". */
export function DraftField(): ReactNode {
  const [value, setValue] = useState("");
  useUnsavedInputSource(() => value !== "");
  return <input aria-label="draft" value={value} onChange={(e) => setValue(e.target.value)} />;
}

export function fieldValue(label: string | RegExp): string {
  const field = screen.getByLabelText(label);
  if (!(field instanceof HTMLInputElement)) throw new Error(`${label} is not an input`);
  return field.value;
}

export function isDisabled(buttonName: string | RegExp): boolean {
  return screen.getByRole("button", { name: buttonName }).hasAttribute("disabled");
}

export function hrefOfLink(name: string | RegExp): string | null {
  return screen.getByRole("link", { name }).getAttribute("href");
}

/** Throws without an alert, so a test can wait for its text. */
export function alertText(): string {
  return screen.getByRole("alert").textContent ?? "";
}
