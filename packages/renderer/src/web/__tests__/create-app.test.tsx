import { afterAll, afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import type {
  ActionFormScreenDefinition,
  DashboardScreenDefinition,
  EntityDefinition,
  EntityEditScreenDefinition,
  EntityListScreenDefinition,
  ScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { type ReactNode, useSyncExternalStore } from "react";
import type { Dispatcher } from "../../headless/index.ts";
import type {
  AppSchema,
  ColumnRendererProps,
  ContentEditorProps,
  FeatureSchema,
} from "../../index.ts";
import {
  createStaticLocaleResolver,
  toAppSchema,
  UserRolesProvider,
  useContentEditor,
  useNav,
  useNavigateWithInitialValues,
} from "../../index.ts";
import { createStubNav } from "../../testing.ts";
import { APP_SCHEMA_API_PATH } from "../app/app-schema-boot.tsx";
import type { ClientFeatureDefinition } from "../app/client-plugin.tsx";
import { type CreateKumikoAppOptions, createKumikoApp } from "../app/create-app.tsx";
import { createMockDispatcher } from "./test-utils.tsx";

const taskEntity = {
  fields: { title: { type: "text", required: true } },
} as unknown as EntityDefinition;

const editScreen: EntityEditScreenDefinition = {
  id: "task-edit",
  type: "entityEdit",
  entity: "task",
  layout: { sections: [{ title: "x", fields: ["title"] }] },
};

const listScreen: EntityListScreenDefinition = {
  id: "task-list",
  type: "entityList",
  entity: "task",
  columns: ["title"],
};

const rowsDispatcher = (rows: readonly unknown[] = []): Dispatcher =>
  createMockDispatcher({
    query: async () => ({ isSuccess: true, data: { rows, nextCursor: null } }),
  });

function mountRoot(id = "root"): HTMLDivElement {
  document.getElementById(id)?.remove();
  const root = document.createElement("div");
  root.id = id;
  document.body.appendChild(root);
  return root as HTMLDivElement;
}

const taskFeature = (
  featureName: string,
  screens: FeatureSchema["screens"],
  extra: Partial<FeatureSchema> = {},
): FeatureSchema => ({ featureName, entities: { task: taskEntity }, screens, ...extra });

const navTo = (feature: string, id: string) => ({
  id,
  label: `${feature}:nav.${id}`,
  screen: `${feature}:screen:${id}`,
});

const baseSchema = taskFeature("tasks", [editScreen, listScreen], {
  navs: [navTo("tasks", "task-edit")],
});

// createKumikoApp calls createRoot(...).render(...) itself; the async act() flushes the
// concurrent render plus the first useEffect tick of KumikoScreen's useQuery.
let appRoot: { unmount: () => void } | undefined;

async function mountApp(options: CreateKumikoAppOptions): Promise<void> {
  await act(async () => {
    const result = createKumikoApp(options);
    appRoot = result.root;
  });
}

/** Fresh #root plus an app with an empty-list dispatcher. */
async function boot(options: CreateKumikoAppOptions): Promise<void> {
  mountRoot();
  await mountApp({ dispatcher: rowsDispatcher(), ...options });
}

function unmountApp(): void {
  const root = appRoot;
  if (root !== undefined) {
    act(() => {
      root.unmount();
    });
    appRoot = undefined;
  }
}

const editForm = () => screen.findByTestId("render-edit-form");
const emptyList = () => screen.findByTestId("render-list-table-empty");

function FirstSwatch({ value }: ColumnRendererProps): ReactNode {
  return <span data-testid="ca-first">{String(value)}</span>;
}

function SecondSwatch({ value }: ColumnRendererProps): ReactNode {
  return <span data-testid="ca-second">{String(value)}</span>;
}

function Swatch({ value, column }: ColumnRendererProps): ReactNode {
  return (
    <span data-testid="ca-swatch">
      <span data-testid="ca-swatch-value">{String(value)}</span>
      <span data-testid="ca-swatch-field">{column.field}</span>
    </span>
  );
}

function RouteProbeShell({ children }: { readonly children: ReactNode }): ReactNode {
  const nav = useNav();
  return (
    <div>
      <span data-testid="probe-route">{nav.route?.screenId ?? "none"}</span>
      {children}
    </div>
  );
}

const quickAddScreen: ActionFormScreenDefinition = {
  id: "quick-add",
  type: "actionForm",
  handler: "tasks:write:task:quick-add",
  fields: { title: { type: "text", required: true } },
  layout: { sections: [{ title: "Basics", fields: ["title"] }] },
};

function PrefillOpenerShell({ children }: { readonly children: ReactNode }): ReactNode {
  const navigateWithInitialValues = useNavigateWithInitialValues();
  return (
    <div>
      <button
        type="button"
        data-testid="shell-open-prefilled"
        onClick={() => navigateWithInitialValues({ screenId: "quick-add" }, { title: "X" })}
      />
      {children}
    </div>
  );
}

function DeliveryLog(): ReactNode {
  return <span data-testid="delivery-log-mounted" />;
}

function DocumentEditor({ value }: ContentEditorProps): ReactNode {
  return <div data-testid="ca-document-editor">{value}</div>;
}

function EditorProbe(): ReactNode {
  const Editor = useContentEditor("document");
  return (
    <Editor
      id="ca-document-editor-probe"
      value="hello"
      onChange={() => {}}
      variables={[]}
      readOnly={false}
    />
  );
}

function TaskDetailStub(): ReactNode {
  return <span data-testid="task-detail-mounted" />;
}

function SystemAdminRoleProvider({ children }: { readonly children: ReactNode }): ReactNode {
  return <UserRolesProvider roles={["SystemAdmin"]}>{children}</UserRolesProvider>;
}

function LoginPlaceholderGate(_: { readonly children: ReactNode }): ReactNode {
  return <span data-testid="login-placeholder" />;
}

const signedIn = {
  openToAll: { reason: "test handler callable by any signed-in test user" },
};
const adminOnly = { roles: ["SystemAdmin"] };

const restrictedOnly: AppSchema = {
  features: [taskFeature("user", [{ ...editScreen, access: adminOnly }])],
};

let gateAllowed = true;
const gateListeners = new Set<() => void>();
const subscribeGate = (onChange: () => void) => {
  gateListeners.add(onChange);
  return () => gateListeners.delete(onChange);
};
const setGate = (next: boolean) =>
  act(async () => {
    gateAllowed = next;
    for (const listener of gateListeners) listener();
  });
function ToggleableGate({ children }: { readonly children: ReactNode }): ReactNode {
  const allowed = useSyncExternalStore(subscribeGate, () => gateAllowed);
  return allowed ? children : <span data-testid="gate-closed" />;
}

describe("createKumikoApp", () => {
  // Unmount the React root so pending effects cannot leak into later tests.
  const cleanup = () => {
    window.history.replaceState(null, "", "/");
    unmountApp();
    document.body.replaceChildren();
  };
  afterEach(cleanup);
  afterAll(cleanup);

  test("mounts into #root and renders the first screen by default", async () => {
    await boot({ schema: baseSchema });
    // First screen is entityEdit → form with the title field.
    await editForm();
    screen.getByTestId("field-title");
  });

  test("screenWidth option reaches the form shell; without it max-w-4xl stays", async () => {
    // fillHeight:false keeps the card layout, whose shell is FormScreenShell.
    const cardSchema: FeatureSchema = {
      ...baseSchema,
      screens: [{ ...editScreen, fillHeight: false }, listScreen],
    };
    const shellOf = () => screen.getByTestId("render-edit-form").firstElementChild as HTMLElement;

    await boot({ schema: cardSchema, screenWidth: "full" });
    await editForm();
    expect(shellOf().className).toContain("max-w-full");
    expect(shellOf().className).not.toContain("max-w-4xl");

    unmountApp();
    document.body.replaceChildren();

    await boot({ schema: cardSchema });
    await editForm();
    expect(shellOf().className).toContain("max-w-4xl");
  });

  test("screenQn override: mounts the named screen instead of the first", async () => {
    await boot({ schema: baseSchema, screenQn: "tasks:screen:task-list" });
    await emptyList();
  });

  // Per-role projected schemas can omit a screen a stale deep-link still points at.
  test("screenQn pointing at a screen absent from the schema → unavailable state", async () => {
    await boot({ schema: baseSchema, screenQn: "tasks:screen:does-not-exist" });
    await screen.findByTestId("kumiko-screen-not-found");
    expect(screen.queryByText(/does-not-exist/)).toBeNull();
  });

  test("root URL renders the screenQn feature when two features share a short id", async () => {
    const features = [
      taskFeature("alpha", [{ ...editScreen, id: "settings" }]),
      taskFeature("beta", [{ ...listScreen, id: "settings" }]),
    ];
    await boot({ schema: { features }, screenQn: "beta:screen:settings" });
    await emptyList();
    expect(screen.queryByTestId("render-edit-form")).toBeNull();
  });

  test("route to an unknown screen id → unavailable state, home goes to landing", async () => {
    const navigate = mock((_target: unknown) => {});
    const memoryNav = createStubNav({ route: { screenId: "releases" }, navigate });
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    try {
      await boot({ schema: baseSchema, navAdapter: () => memoryNav });
      await screen.findByTestId("kumiko-screen-not-found");
      expect(screen.queryByText(/Screen not found/)).toBeNull();
      expect(screen.queryByText(/tasks:screen:releases/)).toBeNull();
      const warnings = warn.mock.calls.map((call) => String(call[0]));
      const warned = (part: string) => warnings.some((text) => text.includes(part));
      expect(warned('screen "releases" is not in the schema')).toBe(true);
      expect(warned("tasks:screen:releases")).toBe(false);
      fireEvent.click(screen.getByTestId("kumiko-screen-not-found-home"));
      expect(navigate).toHaveBeenCalledWith({ screenId: "task-edit" });
    } finally {
      warn.mockRestore();
    }
  });

  test("rootId override: mounts into a different DOM id", async () => {
    mountRoot("custom-root");
    await mountApp({ schema: baseSchema, rootId: "custom-root", dispatcher: rowsDispatcher() });
    await editForm();
    // And the default #root doesn't pick anything up.
    expect(document.getElementById("root")).toBeNull();
  });

  const create = (schema: FeatureSchema | AppSchema) => () =>
    createKumikoApp({ schema, dispatcher: rowsDispatcher() });

  test("missing #root → throws with a helpful message", () => {
    expect(create(baseSchema)).toThrow(/#root not found/);
  });

  test("empty schema.screens → throws (nothing to render)", () => {
    mountRoot();
    expect(create({ ...baseSchema, screens: [] })).toThrow(/no screens/);
  });

  test("fallback screen skips access-restricted screens across features", async () => {
    const restricted = taskFeature("user", [{ ...listScreen, id: "user-list", access: adminOnly }]);
    await boot({ schema: { features: [restricted, baseSchema] } });
    // Landing on user-list would show an access-denied banner instead of the form.
    await editForm();
  });

  test("fallback screen: an openToAll screen counts as accessible", async () => {
    const restricted = taskFeature("user", [{ ...editScreen, id: "user-edit", access: adminOnly }]);
    const open = taskFeature("tasks", [{ ...listScreen, access: signedIn }], {
      navs: [navTo("tasks", "task-list")],
    });
    await boot({ schema: { features: [restricted, open] } });
    await emptyList();
  });

  test("all screens access-restricted → throws (no accessible fallback)", () => {
    mountRoot();
    expect(create(restrictedOnly)).toThrow(/no screens/);
  });

  const customSchema = (
    featureName: string,
    id: string,
    component: string,
    extra: Record<string, unknown> = {},
  ) =>
    taskFeature(featureName, [
      { id, type: "custom", renderer: { react: { __component: component } }, ...extra },
    ]);
  const deliverySchema = customSchema("delivery", "delivery-log", "DeliveryLog");

  // Reachable by URL even without the client plugin, so boot has to say so once.
  test("custom screen without a registered component → console.error at boot", async () => {
    const errorSpy = spyOn(console, "error").mockImplementation(() => {});

    await boot({ schema: deliverySchema, screenQn: "delivery:screen:delivery-log" });

    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining("delivery:delivery-log"));
    errorSpy.mockRestore();
  });

  test("custom screen WITH a registered component → no boot diagnostic", async () => {
    const errorSpy = spyOn(console, "error").mockImplementation(() => {});

    await boot({
      schema: deliverySchema,
      screenQn: "delivery:screen:delivery-log",
      clientFeatures: [{ name: "delivery", components: { "delivery-log": DeliveryLog } }],
    });

    await screen.findByTestId("delivery-log-mounted");
    expect(errorSpy).not.toHaveBeenCalledWith(expect.stringContaining("delivery:delivery-log"));
    errorSpy.mockRestore();
  });

  test("dormant custom screen without a registered component → no boot diagnostic", async () => {
    const errorSpy = spyOn(console, "error").mockImplementation(() => {});
    const dormant = { access: signedIn, dormant: true };
    const schema = customSchema(
      "user-data-rights",
      "privacy-center",
      "PrivacyCenterScreen",
      dormant,
    );

    await boot({ schema, screenQn: "user-data-rights:screen:privacy-center" });

    expect(errorSpy).not.toHaveBeenCalledWith(expect.stringContaining("privacy-center"));
    errorSpy.mockRestore();
  });

  const colorFeature = (columns: EntityListScreenDefinition["columns"]): FeatureSchema => ({
    featureName: "tasks",
    entities: {
      task: {
        fields: { title: { type: "text" }, color: { type: "text" } },
      } as unknown as EntityDefinition,
    },
    screens: [{ id: "color-list", type: "entityList", entity: "task", columns }],
    navs: [navTo("tasks", "color-list")],
  });
  const swatchColumn = { field: "color", renderer: { react: { __component: "Swatch" } } };

  // Guards the intentional override against a refactor to "first wins".
  test("clientFeatures.columnRenderers → warns on key collision, last one wins", async () => {
    const warnSpy = spyOn(console, "warn").mockImplementation(() => {});

    await boot({
      schema: colorFeature([swatchColumn]),
      dispatcher: rowsDispatcher([{ id: "r1", color: "#ddd" }]),
      clientFeatures: [
        { name: "first", columnRenderers: { Swatch: FirstSwatch } },
        { name: "second", columnRenderers: { Swatch: SecondSwatch } },
      ],
    });

    await screen.findByTestId("ca-second");
    expect(screen.queryByTestId("ca-first")).toBeNull();
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('columnRenderer "Swatch" defined by multiple clientFeatures'),
    );
    warnSpy.mockRestore();
  });

  test("clientFeatures.columnRenderers → a __component renderer mounts in the DOM", async () => {
    await boot({
      schema: colorFeature(["title", swatchColumn]),
      dispatcher: rowsDispatcher([{ id: "r1", title: "Alpha", color: "#a1b2c3" }]),
      clientFeatures: [{ name: "tasks", columnRenderers: { Swatch } }],
    });

    await screen.findByTestId("ca-swatch");
    expect(screen.getByTestId("ca-swatch-value").textContent).toBe("#a1b2c3");
    expect(screen.getByTestId("ca-swatch-field").textContent).toBe("color");
  });

  test("clientFeatures.contentEditors reach useContentEditor end-to-end", async () => {
    const probeSchema: FeatureSchema = {
      featureName: "tasks",
      entities: {},
      screens: [{ id: "editor-probe", type: "custom", renderer: {} }],
      navs: [navTo("tasks", "editor-probe")],
    };

    await boot({
      schema: probeSchema,
      clientFeatures: [
        {
          name: "tasks",
          components: { "editor-probe": EditorProbe },
          contentEditors: { document: DocumentEditor },
        },
      ],
    });

    await screen.findByTestId("ca-document-editor");
    expect(screen.getByTestId("ca-document-editor").textContent).toBe("hello");
  });

  async function bootCaps(clientFeatures: readonly ClientFeatureDefinition[] = []) {
    const overview: DashboardScreenDefinition = {
      id: "overview",
      type: "dashboard",
      panels: [
        {
          kind: "stat",
          id: "cap-list",
          label: "cap-counter:nav.cap-list",
          query: "cap-counter:query:stat",
          valueField: "value",
        },
      ],
    };
    const schema: FeatureSchema = {
      featureName: "cap-counter",
      entities: {},
      screens: [overview],
      navs: [
        {
          id: "overview",
          label: "cap-counter:nav.cap-list",
          screen: "cap-counter:screen:overview",
        },
      ],
      translations: { "cap-counter:nav.cap-list": { de: "Limits", en: "Caps" } },
    };
    await boot({
      schema,
      dispatcher: createMockDispatcher({
        query: async () => ({ isSuccess: true, data: { value: "3" } }),
      }),
      clientFeatures: [...clientFeatures],
      locale: createStaticLocaleResolver({ locale: "en" }),
    });
  }

  // A feature with r.translations but no web/i18n.ts used to show the raw key.
  test("schema.translations resolves labels without any clientFeatures entry", async () => {
    await bootCaps();

    await screen.findByText("Caps");
    expect(screen.queryByText("cap-counter:nav.cap-list")).toBeNull();
  });

  // Otherwise an app could no longer customize a bundled feature's label.
  test("clientFeatures.translations overrides schema.translations for the same key", async () => {
    await bootCaps([
      {
        name: "cap-counter-app-override",
        translations: { en: { "cap-counter:nav.cap-list": "Quota" } },
      },
    ]);

    await screen.findByText("Quota");
    expect(screen.queryByText("Caps")).toBeNull();
  });

  test("navAdapter override: custom router controls the active screen", async () => {
    const memoryNav = createStubNav({
      route: { screenId: "task-list" },
      hrefFor: (target) => {
        if (!("screenId" in target)) return "";
        return target.entityId !== undefined
          ? `/${target.screenId}/${target.entityId}`
          : `/${target.screenId}`;
      },
    });
    await boot({ schema: baseSchema, navAdapter: () => memoryNav });
    await emptyList();
    // And definitely not the edit screen, which would be the default landing.
    expect(screen.queryByTestId("render-edit-form")).toBeNull();
  });

  test("at the root URL the shell sees the fallback screen as nav.route", async () => {
    const rootNav = createStubNav();
    await boot({
      schema: baseSchema,
      screenQn: "tasks:screen:task-list",
      navAdapter: () => rootNav,
      shell: RouteProbeShell,
    });
    await emptyList();
    expect(screen.getByTestId("probe-route").textContent).toBe("task-list");
  });

  test("initial values offered from the shell reach the form of the RoutedScreen", async () => {
    window.history.replaceState(null, "", "/task-list");
    const screens = [editScreen, listScreen, quickAddScreen];
    await boot({
      schema: { features: [{ ...baseSchema, screens }] },
      screenQn: "tasks:screen:task-list",
      shell: PrefillOpenerShell,
    });
    await emptyList();
    fireEvent.click(screen.getByTestId("shell-open-prefilled"));
    const titleInput = (await screen.findByTestId("field-title")).querySelector("input");
    expect(titleInput?.value).toBe("X");
  });

  // A `detailFor` screen is the record: it wins over both older row-click defaults.
  describe("default row click", () => {
    const taskDetailScreen: ScreenDefinition = {
      id: "task-detail",
      type: "custom",
      detailFor: "task",
      renderer: { react: { __component: "TaskDetail" } },
    };
    const detailStub = { name: "tasks", components: { "task-detail": TaskDetailStub } };

    async function openRows(
      schema: FeatureSchema,
      options: Partial<CreateKumikoAppOptions> = {},
    ): Promise<HTMLElement> {
      window.history.replaceState(null, "", "/task-list");
      await boot({
        schema,
        dispatcher: rowsDispatcher([{ id: "r1", title: "Alpha" }]),
        screenQn: "tasks:screen:task-list",
        ...options,
      });
      return screen.findByTestId("row-r1");
    }
    const landsOn = (path: string) => waitFor(() => expect(window.location.pathname).toBe(path));

    test("declared detailFor screen wins over the entityEdit-search fallback", async () => {
      const schema = taskFeature("tasks", [editScreen, listScreen, taskDetailScreen]);

      fireEvent.click(await openRows(schema, { clientFeatures: [detailStub] }));

      await landsOn("/task-detail/r1");
      await screen.findByTestId("task-detail-mounted");
      expect(new URLSearchParams(window.location.search).get("returnTo")).toBe("task-list");
    });

    test("no detailFor screen → fallback to the entity's entityEdit screen", async () => {
      fireEvent.click(await openRows(baseSchema));

      await landsOn("/task-edit/r1");
    });

    test("declared detailFor screen wins even over an app-wide onRowClick option", async () => {
      const onRowClick = () => {
        throw new Error("onRowClick must not fire when a detailFor screen resolves");
      };
      const schema = taskFeature("tasks", [listScreen, taskDetailScreen]);

      fireEvent.click(await openRows(schema, { onRowClick, clientFeatures: [detailStub] }));

      await landsOn("/task-detail/r1");
    });

    // A list without a reachable click target must not look clickable either.
    test("no detailFor and no entityEdit screen → row not clickable", async () => {
      const row = await openRows(taskFeature("tasks", [listScreen]));
      expect(row.className).not.toContain("cursor-pointer");

      fireEvent.click(row);

      expect(window.location.pathname).toBe("/task-list");
    });

    test("entityEdit screen for the entity → row looks clickable", async () => {
      const row = await openRows(baseSchema);

      expect(row.className).toContain("cursor-pointer");
    });
  });

  // Without an explicit `schema`, createKumikoApp fetches GET /api/schema, after the gates.
  describe("createKumikoApp schema fetch", () => {
    type FetchCall = { readonly url: string; readonly init?: RequestInit };
    const originalFetch = globalThis.fetch;
    let calls: FetchCall[] = [];

    function mockFetch(onSchema: () => Response): void {
      globalThis.fetch = mock(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        calls.push({ url, init });
        if (url.endsWith(APP_SCHEMA_API_PATH)) return onSchema();
        return new Response(null, { status: 404 });
      }) as unknown as typeof globalThis.fetch;
    }
    const respondJson = (payload: unknown) => () =>
      new Response(JSON.stringify(payload), { status: 200 });
    const mockSchemaFetch = () => mockFetch(respondJson(toAppSchema(baseSchema)));
    const schemaCalls = () => calls.filter((c) => c.url.endsWith(APP_SCHEMA_API_PATH));
    const noOpenScreen = "This app has no screen that's accessible without a role restriction.";

    afterEach(() => {
      globalThis.fetch = originalFetch;
      calls = [];
      const w = window as unknown as { __KUMIKO_SCHEMA__?: unknown };
      delete w.__KUMIKO_SCHEMA__;
    });

    test("explicit schema → fetch is never called", async () => {
      mockSchemaFetch();
      await boot({ schema: baseSchema });
      await editForm();
      expect(schemaCalls().length).toBe(0);
    });

    test("no schema/global → fetches GET /api/schema same-origin; 200 renders", async () => {
      mockSchemaFetch();
      await boot({});
      await editForm();
      expect(schemaCalls().length).toBe(1);
      expect(schemaCalls()[0]?.url).toBe(APP_SCHEMA_API_PATH);
      expect(schemaCalls()[0]?.init?.credentials).toBe("same-origin");
    });

    test("cross-origin schemaUrl → fetches that URL with include credentials", async () => {
      mockSchemaFetch();
      const schemaUrl = `https://api.example.com${APP_SCHEMA_API_PATH}`;
      await boot({ schemaUrl });
      await editForm();
      expect(schemaCalls().length).toBe(1);
      expect(schemaCalls()[0]?.url).toBe(schemaUrl);
      expect(schemaCalls()[0]?.init?.credentials).toBe("include");
    });

    test("fetch → 401 → unauthorized text, no throw, exactly one fetch", async () => {
      mockFetch(() => new Response(null, { status: 401 }));
      await boot({});
      await screen.findByText("You need to sign in to see this.");
      expect(schemaCalls().length).toBe(1);
      // A later, unrelated update must not re-trigger the fetch.
      await act(async () => {});
      expect(schemaCalls().length).toBe(1);
    });

    test("network error → error text; retry click refetches and renders", async () => {
      let attempts = 0;
      mockFetch(() => {
        attempts += 1;
        if (attempts === 1) throw new Error("network down");
        return respondJson(toAppSchema(baseSchema))();
      });
      await boot({});
      await screen.findByText(/Couldn't load the app/);
      expect(schemaCalls().length).toBe(1);

      await act(async () => {
        fireEvent.click(screen.getByText("Reload"));
      });

      await editForm();
      expect(schemaCalls().length).toBe(2);
    });

    test("200 with an invalid payload ({}) → failed state, not a crash", async () => {
      mockFetch(respondJson({}));
      await boot({});
      await screen.findByText(/Couldn't load the app/);
    });

    test("200 with no open screen → no-open-screen error, not a throw", async () => {
      mockFetch(respondJson(restrictedOnly));
      await boot({});
      await screen.findByText(noOpenScreen);
    });

    // The server already filtered by role, so an admin's schema can hold only restricted
    // screens; the landing fallback still has to find one.
    test("200 with a SystemAdmin-only nav-reachable schema → renders it", async () => {
      const admin = taskFeature("admin", [{ ...listScreen, id: "admin-list", access: adminOnly }], {
        navs: [navTo("admin", "admin-list")],
      });
      mockFetch(respondJson({ features: [admin] }));
      await boot({
        clientFeatures: [{ name: "role-stub", providers: [SystemAdminRoleProvider] }],
      });
      await emptyList();
      expect(screen.queryByText(noOpenScreen)).toBeNull();
    });

    test("a gate rendering a placeholder instead of children → fetch never runs", async () => {
      mockSchemaFetch();
      await boot({ clientFeatures: [{ name: "auth-stub", gates: [LoginPlaceholderGate] }] });
      await screen.findByTestId("login-placeholder");
      expect(schemaCalls().length).toBe(0);
    });

    test("gate withdrawing then re-admitting children refetches the schema", async () => {
      mockSchemaFetch();
      await boot({ clientFeatures: [{ name: "toggle-stub", gates: [ToggleableGate] }] });
      await editForm();
      expect(schemaCalls().length).toBe(1);

      await setGate(false);
      screen.getByTestId("gate-closed");

      await setGate(true);
      await editForm();
      expect(schemaCalls().length).toBe(2);
    });
  });
});
