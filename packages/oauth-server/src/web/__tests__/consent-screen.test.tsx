import { afterEach, describe, expect, test } from "bun:test";
import {
  type SessionApi,
  SessionContext,
} from "@cosmicdrift/kumiko-bundled-features/auth-email-password/web";
import {
  CurrentUserProvider,
  createStaticLocaleResolver,
  DispatcherProvider,
  kumikoDefaultTranslations,
  LocaleProvider,
  type NavApi,
  NavProvider,
  PrimitivesProvider,
} from "@cosmicdrift/kumiko-renderer";
import type { Dispatcher, DispatcherStatus } from "@cosmicdrift/kumiko-renderer/headless";
import { createStore } from "@cosmicdrift/kumiko-renderer/headless";
import { defaultPrimitives } from "@cosmicdrift/kumiko-renderer/web";
import { act, fireEvent, render, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import type { ConsentContext } from "../../handlers/consent-context.query.ts";
import { oauthServerClient } from "../client-plugin.ts";
import { ConsentScreen, configureConsentScreen } from "../consent-screen.tsx";
import type { ConsentTexts } from "../consent-texts.ts";
import { defaultTranslations } from "../i18n.ts";

const FORBIDDEN_TERMS = /scope|token|oauth|api|vollzugriff|full access/i;

const READY: ConsentContext = {
  kind: "ready",
  clientHost: "claude.ai",
  clientLabel: "Claude",
  clientName: "Claude",
  redirectHost: "claude.ai",
  isLoopbackOnly: false,
  tenantId: "tenant-1",
  scopes: ["tickets", "offline_access"],
  refreshIdleDays: 30,
  connectionMaxDays: 365,
};

const APP_TEXTS: ConsentTexts = {
  heading: "app.consent.heading",
  may: ["app.consent.may.1", "app.consent.may.2", "app.consent.may.3"],
  mayNot: ["app.consent.no.1", "app.consent.no.2", "app.consent.no.3", "app.consent.no.4"],
  scopes: { tickets: "app.consent.scope.tickets" },
  notes: ["app.consent.live"],
  disconnect: "app.consent.disconnect",
};

const APP_TRANSLATIONS = {
  de: {
    "app.consent.heading": "{client} mit deinem Acme Desk verbinden?",
    "app.consent.may.1": "Tickets anlegen",
    "app.consent.may.2": "Kommentare schreiben",
    "app.consent.may.3": "Tickets lesen",
    "app.consent.scope.tickets": "Deine Tickets in Acme Desk bearbeiten",
    "app.consent.no.1": "Tickets löschen",
    "app.consent.no.2": "Bezahlung ändern",
    "app.consent.no.3": "Mitarbeiter einladen oder entfernen",
    "app.consent.no.4": "Daten deiner Kunden lesen",
    "app.consent.live": "Alles Weitere bestätigst du selbst in Acme Desk per Knopf.",
    "app.consent.disconnect": "Trennen kannst du die Verbindung unter Einstellungen, Verbindungen.",
  },
} as const;

const ANNA = { id: "u1", email: "a@b.c", displayName: "Anna Huber" };

type Call = { readonly kind: "write" | "query"; readonly type: string; readonly payload: unknown };

const FAILED = { code: "unprocessable", httpStatus: 422, message: "refused" };

type TenantAnswer = "named" | "open" | "failed" | "missing";

function makeDispatcher(
  context: ConsentContext,
  calls: Call[],
  writeError?: typeof FAILED & { readonly i18nKey: string },
  tenantAnswer: TenantAnswer = "named",
): Dispatcher {
  const statusStore = createStore<DispatcherStatus>("online");
  return {
    write: async (type: string, payload: unknown) => {
      calls.push({ kind: "write", type, payload });
      if (writeError !== undefined) return { isSuccess: false, error: writeError };
      return { isSuccess: true, data: { redirectTo: "https://claude.ai/cb?code=abc" } };
    },
    query: async (type: string, payload: unknown) => {
      calls.push({ kind: "query", type, payload });
      if (type === "oauth:query:consent-context") return { isSuccess: true, data: context };
      if (type === "tenant:query:me") {
        if (tenantAnswer === "open") return new Promise(() => {});
        if (tenantAnswer === "failed") return { isSuccess: false, error: FAILED };
        if (tenantAnswer === "missing") return { isSuccess: true, data: null };
        return { isSuccess: true, data: { id: "tenant-shown", name: "Schreinerei Huber" } };
      }
      throw new Error(`unexpected query ${type}`);
    },
    batch: async () => ({ isSuccess: true, results: [] }),
    statusStore,
    async *stream() {},
    pendingWrites: () => [],
    pendingFiles: () => [],
  } as unknown as Dispatcher;
}

const nav: NavApi = {
  route: { screenId: "consent" },
  navigate: () => {},
  replace: () => {},
  hrefFor: () => "",
  searchParams: {
    response_type: "code",
    client_id: "https://claude.ai/client.json",
    redirect_uri: "https://claude.ai/api/mcp/auth_callback",
    code_challenge: "abc",
    code_challenge_method: "S256",
    state: "xyz",
  },
  setSearchParams: () => {},
};

function sessionWith(tenants: SessionApi["tenants"]): SessionApi {
  return {
    status: "authenticated",
    user: ANNA,
    tenants,
    activeTenantId: tenants[0]?.tenantId ?? null,
    switchTenant: async () => {},
  } as unknown as SessionApi;
}

function renderConsent(opts: {
  readonly context?: ConsentContext;
  readonly texts?: ConsentTexts;
  readonly extraTranslations?: typeof APP_TRANSLATIONS;
  readonly locale?: string;
  readonly ui?: ReactNode;
  readonly signedIn?: boolean;
  /** The gate sits outside the app's NavProvider. */
  readonly withoutNav?: boolean;
  readonly tenants?: SessionApi["tenants"];
  readonly writeError?: typeof FAILED & { readonly i18nKey: string };
  readonly tenantAnswer?: TenantAnswer;
}) {
  const calls: Call[] = [];
  const redirects: string[] = [];
  configureConsentScreen({
    ...(opts.texts !== undefined && { texts: opts.texts }),
    redirect: (url) => redirects.push(url),
  });
  const bundles = [kumikoDefaultTranslations, defaultTranslations];
  if (opts.extraTranslations !== undefined) bundles.push(opts.extraTranslations);
  const wrapper = ({ children }: { readonly children: ReactNode }): ReactNode => (
    <LocaleProvider
      resolver={createStaticLocaleResolver({ locale: opts.locale ?? "de" })}
      fallbackBundles={bundles}
    >
      <PrimitivesProvider value={defaultPrimitives}>
        <CurrentUserProvider user={opts.signedIn === false ? undefined : ANNA}>
          <DispatcherProvider
            dispatcher={makeDispatcher(
              opts.context ?? READY,
              calls,
              opts.writeError,
              opts.tenantAnswer,
            )}
          >
            <SessionContext.Provider
              value={opts.tenants === undefined ? undefined : sessionWith(opts.tenants)}
            >
              {opts.withoutNav === true ? (
                children
              ) : (
                <NavProvider value={nav}>{children}</NavProvider>
              )}
            </SessionContext.Provider>
          </DispatcherProvider>
        </CurrentUserProvider>
      </PrimitivesProvider>
    </LocaleProvider>
  );
  return { ...render(opts.ui ?? <ConsentScreen />, { wrapper }), calls, redirects };
}

describe("consent screen with app texts", () => {
  test("the may and may-not lists are two separate lists with their items as rows", async () => {
    const { findByRole, getByText } = renderConsent({
      texts: APP_TEXTS,
      extraTranslations: APP_TRANSLATIONS,
    });
    const may = await findByRole("list", { name: "Claude darf" });
    const mayNot = await findByRole("list", { name: "Claude darf nicht" });
    expect(may).not.toBe(mayNot);
    expect(may.contains(mayNot)).toBe(false);
    expect(may.children.length).toBe(5);
    expect(mayNot.children.length).toBe(4);
    expect(may.contains(getByText("Tickets anlegen"))).toBe(true);
    expect(mayNot.contains(getByText("Bezahlung ändern"))).toBe(true);
    expect(may.contains(getByText("Bezahlung ändern"))).toBe(false);
  });

  test("the host of the client id is shown as sender, the self-chosen name only as addition", async () => {
    const { findByText, queryByText } = renderConsent({
      context: {
        ...READY,
        clientLabel: "evil.example",
        clientHost: "evil.example",
        clientName: "Claude",
      },
    });
    await findByText("Absender: evil.example");
    const nameLine = await findByText(/Diesen Namen hat die App selbst gewählt/);
    expect(nameLine.querySelector("bdi")?.textContent).toBe("Claude");
    expect(queryByText("Absender: claude.ai")).toBeNull();
  });

  test("sender, self-chosen name and every note line are separate elements", async () => {
    const { findByText, getByText } = renderConsent({
      context: {
        ...READY,
        clientLabel: "claude.ai",
        clientHost: "claude.ai",
        clientName: "Claude",
      },
      texts: APP_TEXTS,
      extraTranslations: APP_TRANSLATIONS,
    });
    const sender = await findByText("Absender: claude.ai");
    const calledItself = getByText(/Diesen Namen hat die App selbst gewählt/);
    expect(sender).not.toBe(calledItself);
    expect(sender.contains(calledItself)).toBe(false);
    expect(calledItself.contains(sender)).toBe(false);
    const note = getByText("Alles Weitere bestätigst du selbst in Acme Desk per Knopf.");
    const disconnect = getByText(
      "Trennen kannst du die Verbindung unter Einstellungen, Verbindungen.",
    );
    expect(note.contains(disconnect)).toBe(false);
    expect(disconnect.contains(note)).toBe(false);
    expect(note.contains(sender)).toBe(false);
  });

  test("Verbinden comes first, Abbrechen is the same width, and neither has the focus", async () => {
    const { findByText } = renderConsent({});
    const allow = (await findByText("Verbinden")).closest("button");
    const deny = (await findByText("Abbrechen")).closest("button");
    if (allow === null || deny === null) throw new Error("both answers must be buttons");
    expect(allow.compareDocumentPosition(deny) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(allow.className).toContain("w-full");
    expect(deny.className).toContain("w-full");
    expect(document.activeElement).not.toBe(allow);
    expect(document.activeElement).not.toBe(deny);
  });

  test("shows heading, account, both lists, notes and disconnect sentence", async () => {
    const { findByText, getByText, queryByText } = renderConsent({
      texts: APP_TEXTS,
      extraTranslations: APP_TRANSLATIONS,
    });
    await findByText("Claude mit deinem Acme Desk verbinden?");
    getByText("Angemeldet als Anna Huber, Schreinerei Huber");
    getByText("Claude darf");
    getByText("Claude darf nicht");
    getByText("Tickets anlegen");
    getByText("Bezahlung ändern");
    getByText("Daten deiner Kunden lesen");
    getByText("Deine Tickets in Acme Desk bearbeiten");
    getByText(/Verbunden bleiben, bis die Verbindung getrennt wird/);
    getByText("Alles Weitere bestätigst du selbst in Acme Desk per Knopf.");
    getByText("Trennen kannst du die Verbindung unter Einstellungen, Verbindungen.");
    expect(queryByText(/^Zurück zu:/)).toBeNull();
  });

  test("Verbinden grants with the camelCase request and follows the redirect", async () => {
    const { findByText, calls, redirects } = renderConsent({
      texts: APP_TEXTS,
      extraTranslations: APP_TRANSLATIONS,
    });
    fireEvent.click(await findByText("Verbinden"));
    await waitFor(() => expect(redirects).toEqual(["https://claude.ai/cb?code=abc"]));
    const write = calls.find((c) => c.kind === "write");
    expect(write?.type).toBe("oauth:write:consent-grant");
    expect(write?.payload).toEqual({
      responseType: "code",
      clientId: "https://claude.ai/client.json",
      redirectUri: "https://claude.ai/api/mcp/auth_callback",
      codeChallenge: "abc",
      codeChallengeMethod: "S256",
      state: "xyz",
      shownUserId: "u1",
      // The id of the tenant whose name stands on the page, not the one from the request context.
      shownTenantId: "tenant-shown",
    });
  });

  test("while the account is still loading the page offers no decision", async () => {
    const { findByText, queryByText, calls } = renderConsent({ tenantAnswer: "open" });
    await waitFor(() =>
      expect(calls.map((call) => call.type)).toEqual(
        expect.arrayContaining(["oauth:query:consent-context", "tenant:query:me"]),
      ),
    );
    await act(async () => {});
    await findByText("Einen Moment bitte");
    expect(queryByText("Verbinden")).toBeNull();
    expect(calls.some((call) => call.kind === "write")).toBe(false);
  });

  test.each(["failed", "missing"] as const)(
    "account %s: connecting is locked, the reason stands there and cancelling works",
    async (tenantAnswer) => {
      const { findByText, queryByText, calls } = renderConsent({ tenantAnswer });
      await findByText(/Name des Kontos konnte nicht geladen werden/);
      expect(queryByText(/Angemeldet als/)).toBeNull();
      const connect = (await findByText("Verbinden")).closest("button");
      if (connect === null) throw new Error("Verbinden must be a button");
      expect(connect.disabled).toBe(true);
      fireEvent.click(connect);
      fireEvent.click(await findByText("Abbrechen"));
      await waitFor(() =>
        expect(calls.filter((call) => call.kind === "write").map((call) => call.type)).toEqual([
          "oauth:write:consent-deny",
        ]),
      );
    },
  );

  test("a refusal stands alone when the account is missing too", async () => {
    const { findByText, queryByText } = renderConsent({
      context: { ...READY, refusal: "mcp_off" },
      tenantAnswer: "missing",
    });
    await findByText(/nicht freigeschaltet/);
    await findByText("Abbrechen");
    expect(queryByText(/Name des Kontos konnte nicht geladen werden/)).toBeNull();
    expect(queryByText("Verbinden")).toBeNull();
  });

  test("an account switched in another tab is refused with its own message", async () => {
    const { findByText, redirects } = renderConsent({
      writeError: { ...FAILED, i18nKey: "oauth-server.consent.accountChanged" },
    });
    fireEvent.click(await findByText("Verbinden"));
    await findByText(/in einem anderen Tab gewechselt/);
    expect(redirects).toEqual([]);
  });

  test("Abbrechen denies and follows the redirect", async () => {
    const { findByText, calls, redirects } = renderConsent({
      texts: APP_TEXTS,
      extraTranslations: APP_TRANSLATIONS,
    });
    fireEvent.click(await findByText("Abbrechen"));
    await waitFor(() => expect(redirects.length).toBe(1));
    expect(calls.find((c) => c.kind === "write")?.type).toBe("oauth:write:consent-deny");
  });

  test("the offline line names the real idle and maximum duration", async () => {
    const { findByText } = renderConsent({ context: { ...READY, connectionMaxDays: 90 } });
    await findByText(
      "Verbunden bleiben, bis die Verbindung getrennt wird. Nach 30 Tagen ohne Nutzung oder spätestens nach 90 Tagen wird neu gefragt.",
    );
  });

  test("a maximum of 365 days reads as one year", async () => {
    const { findByText } = renderConsent({});
    await findByText(/spätestens nach einem Jahr wird neu gefragt/);
  });

  test("a vetted client label hides the self-chosen name line", async () => {
    const { findByText, queryByText } = renderConsent({ context: READY });
    await findByText("Absender: claude.ai");
    expect(queryByText(/hat die App selbst gewählt/)).toBeNull();
  });

  test("the same host for sender and return shows only the sender line", async () => {
    const { findByText, queryByText } = renderConsent({});
    await findByText("Absender: claude.ai");
    expect(queryByText(/^Zurück zu:/)).toBeNull();
  });

  test("a different return host stands beside the sender with its explanation", async () => {
    const { findByText, getByText } = renderConsent({
      context: { ...READY, redirectHost: "app.example" },
    });
    const sender = await findByText("Absender: claude.ai");
    const target = getByText("Zurück zu: app.example (Rückkehr nach der Wahl)");
    expect(sender.parentElement).toBe(target.parentElement);
  });

  test("a notice shows as one banner under both lists, none without it", async () => {
    const withNotice = renderConsent({ texts: { notice: "Ausnahme: Löschen nur im Büro." } });
    const notice = await withNotice.findByText("Ausnahme: Löschen nur im Büro.");
    const lists = await withNotice.findByRole("list", { name: "Claude darf nicht" });
    expect(lists.compareDocumentPosition(notice) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    withNotice.unmount();
    const without = renderConsent({});
    await without.findByText("Verbinden");
    expect(without.queryByText(/Ausnahme/)).toBeNull();
  });

  test("each list item carries an icon and each list follows its own heading", async () => {
    const { findByRole, getByText } = renderConsent({});
    const may = await findByRole("list", { name: "Claude darf" });
    const mayNot = await findByRole("list", { name: "Claude darf nicht" });
    expect(may.previousElementSibling).toBe(getByText("Claude darf"));
    expect(mayNot.previousElementSibling).toBe(getByText("Claude darf nicht"));
    expect(may.parentElement).not.toBe(mayNot.parentElement);
    for (const item of [...may.children, ...mayNot.children]) {
      expect(item.querySelector("svg")).not.toBeNull();
    }
  });

  test("a loopback-only redirect shows the warning, a normal one does not", async () => {
    const loopback = renderConsent({
      context: { ...READY, redirectHost: "localhost", isLoopbackOnly: true },
    });
    await loopback.findByText(
      "Ein Programm auf diesem Rechner möchte sich mit dem Konto verbinden",
    );
    await loopback.findByText(/^Zurück zu: einem Programm auf diesem Rechner/);
    await loopback.findByText("Absender: ein Programm auf diesem Rechner");
    await loopback.findByText("Dieses Programm darf");
    await loopback.findByText("Dieses Programm darf nicht");
    expect(loopback.queryByText(/claude\.ai|localhost/)).toBeNull();
    await loopback.findByText(/zeigt nur auf diesen Rechner/);
    loopback.unmount();
    const unvetted = renderConsent({
      context: {
        ...READY,
        clientLabel: "claude.ai",
        clientName: "Claude",
        redirectHost: "localhost",
        isLoopbackOnly: true,
      },
    });
    await unvetted.findByText("Dieses Programm darf");
    expect(unvetted.queryByText(/hat die App selbst gewählt/)).toBeNull();
    unvetted.unmount();
    const normal = renderConsent({});
    await normal.findByText("Verbinden");
    expect(normal.queryByText(/zeigt nur auf diesen Rechner/)).toBeNull();
  });

  test.each([
    ["mcp_off", /nicht freigeschaltet/],
    ["connection_limit", /Höchstzahl an Verbindungen ist erreicht/],
    ["not_a_member", /kein Mitglied dieses Arbeitsbereichs/],
  ] as const)(
    "%s: the reason stands on the page and only cancelling is left",
    async (refusal, sentence) => {
      const { findByText, queryByText, calls } = renderConsent({ context: { ...READY, refusal } });
      await findByText(sentence);
      expect(queryByText("Verbinden")).toBeNull();
      fireEvent.click(await findByText("Abbrechen"));
      await waitFor(() =>
        expect(calls.find((c) => c.kind === "write")?.type).toBe("oauth:write:consent-deny"),
      );
    },
  );

  test("a rejected request shows a plain refusal and no buttons", async () => {
    const { findByText, queryByText } = renderConsent({
      context: { kind: "rejected", reason: "invalid_request" },
    });
    await findByText(/ungültig oder abgelaufen/);
    expect(queryByText("Verbinden")).toBeNull();
  });
});

describe("consent gate", () => {
  const CONSENT_URL = `/d/consent?${new URLSearchParams({ ...nav.searchParams, state: "from-url" })}`;
  // Taken from the client feature, so the test also fails when the feature stops mounting the gate.
  const [Gate] = oauthServerClient().gates ?? [];
  if (Gate === undefined) throw new Error("oauthServerClient() brings no gate");
  const app = (
    <Gate>
      <p>app with navigation</p>
    </Gate>
  );

  afterEach(() => window.history.replaceState(null, "", "/"));

  test("a signed-in user gets the consent page instead of the app, and grants the request of the URL", async () => {
    window.history.replaceState(null, "", CONSENT_URL);
    const { findByText, queryByText, calls } = renderConsent({ ui: app, withoutNav: true });
    fireEvent.click(await findByText("Verbinden"));
    expect(queryByText("app with navigation")).toBeNull();
    await waitFor(() => expect(calls.some((call) => call.kind === "write")).toBe(true));
    expect(calls.find((call) => call.kind === "write")?.payload).toMatchObject({
      clientId: "https://claude.ai/client.json",
      redirectUri: "https://claude.ai/api/mcp/auth_callback",
      codeChallenge: "abc",
      state: "from-url",
    });
  });

  test("without a signed-in user nothing is asked and nothing is queried", () => {
    window.history.replaceState(null, "", CONSENT_URL);
    const { getByText, calls } = renderConsent({ ui: app, signedIn: false, withoutNav: true });
    getByText("app with navigation");
    expect(calls).toEqual([]);
  });

  for (const url of ["/d/apps", "/d/consent", "/d/consent-log?client_id=x"]) {
    test(`${url} shows the app`, () => {
      window.history.replaceState(null, "", url);
      renderConsent({ ui: app, withoutNav: true }).getByText("app with navigation");
    });
  }

  test("with several tenants the page offers the switch, with one it does not", async () => {
    window.history.replaceState(null, "", CONSENT_URL);
    const huber = { tenantId: "tenant-1", name: "Schreinerei Huber", roles: ["Admin"] };
    const demo = { tenantId: "tenant-2", name: "Demo", roles: ["Admin"] };
    const several = renderConsent({ ui: app, withoutNav: true, tenants: [huber, demo] });
    await several.findByText("Verbinden");
    expect(several.getAllByRole("button").length).toBe(3);
    several.unmount();
    const one = renderConsent({ ui: app, withoutNav: true, tenants: [huber] });
    await one.findByText("Verbinden");
    expect(one.getAllByRole("button").length).toBe(2);
  });
});

describe("neutral default texts", () => {
  for (const locale of ["de", "en"] as const) {
    test(`${locale} defaults carry no technical terms and keep both lists`, async () => {
      const { findByText, container } = renderConsent({ locale });
      await findByText(locale === "de" ? "Verbinden" : "Connect");
      expect(container.textContent ?? "").not.toMatch(FORBIDDEN_TERMS);
      expect(container.textContent ?? "").toContain(
        locale === "de" ? "Claude darf nicht" : "Claude may not",
      );
    });
  }

  test("every default translation text is free of technical terms", () => {
    for (const bundle of Object.values(defaultTranslations)) {
      for (const text of Object.values(bundle)) expect(text).not.toMatch(FORBIDDEN_TERMS);
    }
  });
});
