import { describe, expect, setSystemTime, test } from "bun:test";
import type {
  InAppInboxResult,
  InAppInboxRow,
} from "@cosmicdrift/kumiko-types/in-app-notification-types";
import type { ReactNode } from "react";
import type { NavTarget } from "../../../app/nav.tsx";
import { formatClockOrDateTime } from "../../../headless/format/relative-time.ts";
import type { Dispatcher } from "../../../headless/index.ts";
import { isRecord } from "../../../headless/is-record.ts";
import {
  type AppSchema,
  DispatcherProvider,
  type FeatureSchema,
  type LiveEvent,
  type LiveEventSubscriber,
  LiveEventsProvider,
  NavProvider,
} from "../../../index.ts";
import { PageHeaderCompactProvider } from "../../../page-header-slot.ts";
import {
  act,
  createMockDispatcher,
  fireEvent,
  renderWithSidebar,
  screen,
  waitFor,
  within,
} from "../../__tests__/test-utils.tsx";
import { ToastProvider } from "../../primitives/toast.tsx";
import { HeaderActionPinned } from "../header-action-pinned.tsx";
import {
  type NotificationTenantSwitch,
  NotificationTenantSwitchContext,
} from "../notification-bell.tsx";
import { ShellFocusProvider } from "../shell-focus.tsx";
import { ShellHeader } from "../shell-header.tsx";

const user = { id: "u1", roles: ["User"] };

function featureSchema(name: string, screenId = "detail"): FeatureSchema {
  return {
    featureName: name,
    entities: {},
    screens: [{ id: screenId, type: "entityList", entity: "x", columns: [] }],
    navs: [],
  } as unknown as FeatureSchema;
}

const inboxRows: InAppInboxResult = {
  total: 2,
  nextCursor: null,
  rows: [
    {
      id: 2,
      notificationType: "t:notify:a",
      title: "Ticket assigned",
      body: "Printer is down",
      isRead: false,
      createdAt: new Date(Date.now() - 5 * 60_000).toISOString(),
      resolvedAt: null,
      target: { screenId: "tickets:screen:detail", entityId: "t-7" },
    },
    {
      id: 1,
      notificationType: "t:notify:b",
      title: "Welcome",
      body: null,
      isRead: true,
      createdAt: new Date(Date.now() - 3 * 3_600_000).toISOString(),
      resolvedAt: null,
      target: null,
    },
    {
      id: 3,
      notificationType: "t:notify:c",
      title: "Quota warning",
      body: null,
      isRead: true,
      createdAt: new Date(Date.now() - 4 * 3_600_000).toISOString(),
      resolvedAt: null,
      target: {
        screenId: "tickets:screen:detail",
        filter: { field: "status", value: "open", label: "Open tickets" },
      },
    },
  ],
};

const navigateOptions: unknown[] = [];

type Calls = { queries: string[]; writes: Array<{ type: string; payload: unknown }> };

function makeDispatcher(
  calls: Calls,
  unread: { count: number },
  inbox: InAppInboxResult = inboxRows,
): Dispatcher {
  return createMockDispatcher({
    query: async (type: string) => {
      calls.queries.push(type);
      if (type === "channel-in-app:query:unread-count") {
        return { isSuccess: true, data: { count: unread.count } };
      }
      return { isSuccess: true, data: inbox };
    },
    write: async (type: string, payload: unknown) => {
      calls.writes.push({ type, payload });
      return { isSuccess: true, data: {} };
    },
  });
}

function makeLive(): { subscriber: LiveEventSubscriber; emit: (type: string) => void } {
  const listeners = new Set<{ key: string; cb: (e: LiveEvent) => void }>();
  return {
    subscriber: (key, cb) => {
      const entry = { key, cb };
      listeners.add(entry);
      return () => listeners.delete(entry);
    },
    emit: (type) => {
      for (const l of listeners) {
        if (l.key === type) {
          l.cb({
            type,
            data: { aggregateType: type, eventType: type, createdAt: new Date().toISOString() },
          });
        }
      }
    },
  };
}

function mount(
  featureName: string,
  dispatcher: Dispatcher,
  live: LiveEventSubscriber,
  navigated: Array<unknown> = [],
  schema: AppSchema | FeatureSchema = {
    features: [featureSchema(featureName, "other"), featureSchema("tickets")],
  },
  extra: {
    readonly tenantSwitch?: {
      readonly activeTenantId: string | null;
      readonly switchTo: NotificationTenantSwitch["switchTo"];
    };
    readonly placement?: "header" | "overflow";
    readonly headerActions?: ReactNode;
    readonly compact?: boolean;
  } = {},
): void {
  const nav = {
    route: undefined,
    navigate: (target: unknown, options?: unknown) => {
      navigated.push(target);
      navigateOptions.push(options);
    },
    replace: () => {},
    hrefFor: hrefOf,
    searchParams: {},
    setSearchParams: () => {},
  };
  const tree: ReactNode = (
    <DispatcherProvider dispatcher={dispatcher}>
      <LiveEventsProvider value={live}>
        <NavProvider value={nav}>
          <PageHeaderCompactProvider value={extra.compact === true}>
            <ToastProvider>
              <NotificationTenantSwitchContext.Provider value={extra.tenantSwitch ?? null}>
                <ShellHeader
                  schema={schema}
                  user={user}
                  {...(extra.placement !== undefined && {
                    notificationBellPlacement: extra.placement,
                  })}
                  {...(extra.headerActions !== undefined && { headerActions: extra.headerActions })}
                />
              </NotificationTenantSwitchContext.Provider>
            </ToastProvider>
          </PageHeaderCompactProvider>
        </NavProvider>
      </LiveEventsProvider>
    </DispatcherProvider>
  );
  renderWithSidebar(tree);
}

// The real hrefFor builds a path from either target kind; the tests only open screens.
function hrefOf(target: NavTarget): string {
  if (!("screenId" in target)) return `/${target.entity}/${target.id}`;
  return target.entityId === undefined
    ? `/${target.screenId}`
    : `/${target.screenId}/${target.entityId}`;
}

describe("NotificationBell", () => {
  test("shows no bell without the channel-in-app feature", () => {
    const calls: Calls = { queries: [], writes: [] };
    mount("showcase", makeDispatcher(calls, { count: 3 }), makeLive().subscriber);
    expect(screen.queryByRole("button", { name: /Notifications/ })).toBeNull();
    expect(calls.queries).toEqual([]);
  });

  test("a focused screen drops the bell but keeps the app's headerActions", () => {
    const nav = {
      route: undefined,
      navigate: () => {},
      replace: () => {},
      hrefFor: hrefOf,
      searchParams: {},
      setSearchParams: () => {},
    };
    renderWithSidebar(
      <DispatcherProvider dispatcher={makeDispatcher({ queries: [], writes: [] }, { count: 3 })}>
        <LiveEventsProvider value={makeLive().subscriber}>
          <NavProvider value={nav}>
            <ShellFocusProvider value={{ focused: true, register: () => () => {} }}>
              <ShellHeader
                schema={featureSchema("channel-in-app")}
                user={user}
                headerActions={<button type="button">Assistant</button>}
              />
            </ShellFocusProvider>
          </NavProvider>
        </LiveEventsProvider>
      </DispatcherProvider>,
    );
    screen.getByRole("button", { name: "Assistant" });
    expect(screen.queryByRole("button", { name: /Notifications/ })).toBeNull();
  });

  test("shows the unread count in a badge and in the accessible name", async () => {
    mount(
      "channel-in-app",
      makeDispatcher({ queries: [], writes: [] }, { count: 3 }),
      makeLive().subscriber,
    );
    const bell = await screen.findByRole("button", { name: "Notifications, 3 unread" });
    await waitFor(() => expect(bell.textContent).toBe("3"));
  });

  test("keeps the bell, without a badge, while nothing is unread, so read warnings stay reachable", async () => {
    const calls: Calls = { queries: [], writes: [] };
    mount("channel-in-app", makeDispatcher(calls, { count: 0 }), makeLive().subscriber);
    await waitFor(() => expect(calls.queries).toContain("channel-in-app:query:unread-count"));
    screen.getByRole("button", { name: "Notifications" });
    expect(document.querySelector('[data-kumiko-layout="notification-bell-badge"]')).toBeNull();
  });

  test("caps the badge at 99+", async () => {
    mount(
      "channel-in-app",
      makeDispatcher({ queries: [], writes: [] }, { count: 150 }),
      makeLive().subscriber,
    );
    const bell = await screen.findByRole("button", { name: "Notifications, 99+ unread" });
    expect(bell.textContent).toBe("99+");
  });

  test("lists the notifications and an entry click marks it read and navigates to its target", async () => {
    const calls: Calls = { queries: [], writes: [] };
    const navigated: unknown[] = [];
    mount("channel-in-app", makeDispatcher(calls, { count: 1 }), makeLive().subscriber, navigated);
    fireEvent.click(await screen.findByRole("button", { name: "Notifications, 1 unread" }));
    const body = await screen.findByText("Printer is down");
    // Title and body wrap (up to 3 lines) and keep a line break of the body, instead of ending in "...".
    expect(body.className).toContain("line-clamp-3");
    expect(body.className).toContain("whitespace-pre-line");
    expect(body.className).not.toContain("truncate");
    expect(screen.getByText("Ticket assigned").className).toContain("line-clamp-3");
    screen.getByText("Welcome");

    fireEvent.click(screen.getByText("Ticket assigned"));
    await waitFor(() => expect(navigated).toEqual([{ screenId: "detail", entityId: "t-7" }]));
    expect(calls.writes).toEqual([{ type: "channel-in-app:write:mark-read", payload: { id: 2 } }]);
  });

  test("a target with a filter opens its screen with that facet selected", async () => {
    const calls: Calls = { queries: [], writes: [] };
    const navigated: unknown[] = [];
    navigateOptions.length = 0;
    mount("channel-in-app", makeDispatcher(calls, { count: 1 }), makeLive().subscriber, navigated);
    fireEvent.click(await screen.findByRole("button", { name: "Notifications, 1 unread" }));
    fireEvent.click(await screen.findByText("Quota warning"));
    await waitFor(() => expect(navigated).toEqual([{ screenId: "detail" }]));
    expect(navigateOptions).toEqual([
      { searchParams: { "detail.f.status": "open", "detail.fl.status": "Open tickets" } },
    ]);
  });

  test("a target whose feature has no such screen is not opened, even if another feature has a screen of that short name", async () => {
    const calls: Calls = { queries: [], writes: [] };
    const navigated: unknown[] = [];
    const schema: AppSchema = {
      features: [
        { ...featureSchema("channel-in-app"), screens: [] },
        featureSchema("crm"),
        featureSchema("shop"),
      ],
    };
    mount(
      "channel-in-app",
      makeDispatcher(calls, { count: 1 }),
      makeLive().subscriber,
      navigated,
      schema,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Notifications, 1 unread" }));
    fireEvent.click(await screen.findByText("Ticket assigned"));
    await waitFor(() =>
      expect(calls.writes).toEqual([
        { type: "channel-in-app:write:mark-read", payload: { id: 2 } },
      ]),
    );
    expect(navigated).toEqual([]);
  });

  test("a delivered signal during loadMore drops the late older page instead of appending it", async () => {
    const live = makeLive();
    let olderRequested = false;
    let resolveOlder: (result: InAppInboxResult) => void = () => {};
    const dispatcher = createMockDispatcher({
      query: async (type: string, payload: unknown) => {
        const cursor = isRecord(payload) ? payload["cursor"] : undefined;
        if (type === "channel-in-app:query:unread-count") {
          return { isSuccess: true, data: { count: 1 } };
        }
        if (cursor !== undefined) {
          const older = await new Promise<InAppInboxResult>((resolve) => {
            olderRequested = true;
            resolveOlder = resolve;
          });
          return { isSuccess: true, data: older };
        }
        return { isSuccess: true, data: { ...inboxRows, nextCursor: "page-2" } };
      },
    });
    mount("channel-in-app", dispatcher, live.subscriber);
    fireEvent.click(await screen.findByRole("button", { name: "Notifications, 1 unread" }));
    fireEvent.click(await screen.findByRole("button", { name: "Load more" }));
    await waitFor(() => expect(olderRequested).toBe(true));

    act(() => live.emit("channel-in-app:event:delivered"));
    const olderRow = { ...inboxRows.rows[1], id: 99, title: "Stale older row" };
    await act(async () => {
      resolveOlder({ total: 3, nextCursor: null, rows: [olderRow] } as InAppInboxResult);
    });

    expect(screen.queryByText("Stale older row")).toBeNull();
    screen.getByRole("button", { name: "Load more" });
  });

  test("a delivered signal refetches the count", async () => {
    const calls: Calls = { queries: [], writes: [] };
    const unread = { count: 1 };
    const live = makeLive();
    mount("channel-in-app", makeDispatcher(calls, unread), live.subscriber);
    await screen.findByRole("button", { name: "Notifications, 1 unread" });

    unread.count = 4;
    act(() => live.emit("channel-in-app:event:delivered"));
    await screen.findByRole("button", { name: "Notifications, 4 unread" });
  });

  test("a resolved signal reloads the list: the count drops and the row shows as resolved", async () => {
    const calls: Calls = { queries: [], writes: [] };
    const unread = { count: 1 };
    const live = makeLive();
    const openRow: InAppInboxRow = {
      id: 40,
      notificationType: "t:notify:outage",
      title: "Printer is down",
      body: null,
      isRead: false,
      createdAt: new Date(Date.now() - 5 * 60_000).toISOString(),
      resolvedAt: null,
      target: null,
    };
    const inbox: { total: number; nextCursor: null; rows: InAppInboxRow[] } = {
      total: 1,
      nextCursor: null,
      rows: [openRow],
    };
    const dispatcher = makeDispatcher(calls, unread, inbox);
    mount("channel-in-app", dispatcher, live.subscriber);
    fireEvent.click(await screen.findByRole("button", { name: "Notifications, 1 unread" }));
    await screen.findByText("Printer is down");
    expect(screen.queryByText(/^Resolved, /)).toBeNull();

    unread.count = 0;
    inbox.rows[0] = { ...openRow, isRead: true, resolvedAt: new Date().toISOString() };
    act(() => live.emit("channel-in-app:event:resolved"));

    await screen.findByText(/^Resolved, /);
    await screen.findByRole("button", { name: "Notifications" });
  });
});

const twoTenantRows: InAppInboxResult = {
  total: 2,
  nextCursor: null,
  rows: [
    {
      id: 10,
      notificationType: "t:notify:a",
      title: "Deadline expires",
      body: null,
      isRead: false,
      createdAt: new Date(Date.now() - 5 * 60_000).toISOString(),
      resolvedAt: null,
      target: { screenId: "tickets:screen:detail", entityId: "t-9" },
      tenantId: "tenant-b",
      tenantName: "Harbour Estates",
    },
    {
      id: 11,
      notificationType: "t:notify:b",
      title: "Own tenant note",
      body: null,
      isRead: false,
      createdAt: new Date(Date.now() - 5 * 60_000).toISOString(),
      resolvedAt: null,
      target: { screenId: "tickets:screen:detail", entityId: "t-1" },
      tenantId: "tenant-a",
      tenantName: "Main Estates",
    },
  ],
};

const settingsSchema: AppSchema = {
  features: [
    featureSchema("channel-in-app", "other"),
    featureSchema("tickets"),
    featureSchema("delivery", "notification-settings"),
  ],
};

describe("NotificationBell across tenants", () => {
  test("a row from a named tenant shows the tenant and the time on its second line", async () => {
    mount(
      "channel-in-app",
      makeDispatcher({ queries: [], writes: [] }, { count: 2 }, twoTenantRows),
      makeLive().subscriber,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Notifications, 2 unread" }));
    await screen.findByText(/^Harbour Estates · /);
    screen.getByText(/^Main Estates · /);
  });

  test("a row without a tenant name shows only the time", async () => {
    mount(
      "channel-in-app",
      makeDispatcher({ queries: [], writes: [] }, { count: 1 }),
      makeLive().subscriber,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Notifications, 1 unread" }));
    await screen.findByText("Printer is down");
    expect(screen.queryByText(/ · /)).toBeNull();
  });

  test("a row of another tenant hands its target address to the switch and does not navigate itself", async () => {
    const switched: { tenantId: string; href: string }[] = [];
    const navigated: unknown[] = [];
    mount(
      "channel-in-app",
      makeDispatcher({ queries: [], writes: [] }, { count: 2 }, twoTenantRows),
      makeLive().subscriber,
      navigated,
      settingsSchema,
      {
        tenantSwitch: {
          activeTenantId: "tenant-a",
          switchTo: async (tenantId, href) => {
            switched.push({ tenantId, href });
            return "switched";
          },
        },
      },
    );
    fireEvent.click(await screen.findByRole("button", { name: "Notifications, 2 unread" }));
    fireEvent.click(await screen.findByText("Deadline expires"));
    await waitFor(() => expect(switched).toEqual([{ tenantId: "tenant-b", href: "/detail/t-9" }]));
    expect(navigated).toEqual([]);
  });

  test("a failed switch shows an error and opens nothing", async () => {
    const navigated: unknown[] = [];
    mount(
      "channel-in-app",
      makeDispatcher({ queries: [], writes: [] }, { count: 2 }, twoTenantRows),
      makeLive().subscriber,
      navigated,
      settingsSchema,
      {
        tenantSwitch: {
          activeTenantId: "tenant-a",
          switchTo: async () => {
            throw new Error("switch-tenant failed: 403");
          },
        },
      },
    );
    fireEvent.click(await screen.findByRole("button", { name: "Notifications, 2 unread" }));
    fireEvent.click(await screen.findByText("Deadline expires"));
    await screen.findAllByText("This notification could not be opened. Please try again.");
    expect(navigated).toEqual([]);
  });

  test("unsaved input stops the switch and says why", async () => {
    const navigated: unknown[] = [];
    mount(
      "channel-in-app",
      makeDispatcher({ queries: [], writes: [] }, { count: 2 }, twoTenantRows),
      makeLive().subscriber,
      navigated,
      settingsSchema,
      { tenantSwitch: { activeTenantId: "tenant-a", switchTo: async () => "unsaved-input" } },
    );
    fireEvent.click(await screen.findByRole("button", { name: "Notifications, 2 unread" }));
    fireEvent.click(await screen.findByText("Deadline expires"));
    await screen.findAllByText(/Save or discard your input first/);
    expect(navigated).toEqual([]);
  });

  test("a row of the active tenant navigates without switching", async () => {
    const order: string[] = [];
    const navigated: unknown[] = [];
    mount(
      "channel-in-app",
      makeDispatcher({ queries: [], writes: [] }, { count: 2 }, twoTenantRows),
      makeLive().subscriber,
      navigated,
      settingsSchema,
      {
        tenantSwitch: {
          activeTenantId: "tenant-a",
          switchTo: async (tenantId) => {
            order.push(tenantId);
            return "switched";
          },
        },
      },
    );
    fireEvent.click(await screen.findByRole("button", { name: "Notifications, 2 unread" }));
    fireEvent.click(await screen.findByText("Own tenant note"));
    await waitFor(() => expect(navigated).toEqual([{ screenId: "detail", entityId: "t-1" }]));
    expect(order).toEqual([]);
  });

  test("without a tenant switch every row opens in place", async () => {
    const navigated: unknown[] = [];
    mount(
      "channel-in-app",
      makeDispatcher({ queries: [], writes: [] }, { count: 2 }, twoTenantRows),
      makeLive().subscriber,
      navigated,
      settingsSchema,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Notifications, 2 unread" }));
    fireEvent.click(await screen.findByText("Own tenant note"));
    await waitFor(() => expect(navigated).toEqual([{ screenId: "detail", entityId: "t-1" }]));
  });
});

describe("NotificationBell settings link", () => {
  test("shows the link when the settings screen exists and opens it", async () => {
    const navigated: unknown[] = [];
    mount(
      "channel-in-app",
      makeDispatcher({ queries: [], writes: [] }, { count: 1 }),
      makeLive().subscriber,
      navigated,
      settingsSchema,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Notifications, 1 unread" }));
    fireEvent.click(await screen.findByRole("button", { name: "Notification settings" }));
    expect(navigated).toEqual([{ screenId: "notification-settings" }]);
  });

  test("shows no link without the settings screen", async () => {
    mount(
      "channel-in-app",
      makeDispatcher({ queries: [], writes: [] }, { count: 1 }),
      makeLive().subscriber,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Notifications, 1 unread" }));
    await screen.findByText("Printer is down");
    expect(screen.queryByRole("button", { name: "Notification settings" })).toBeNull();
  });
});

describe("NotificationBell in the overflow menu", () => {
  const OVERFLOW = { placement: "overflow" } as const;

  test("no free bell: the menu holds an entry with the label and the unread count", async () => {
    mount(
      "channel-in-app",
      makeDispatcher({ queries: [], writes: [] }, { count: 3 }),
      makeLive().subscriber,
      [],
      { features: [featureSchema("channel-in-app", "other"), featureSchema("tickets")] },
      OVERFLOW,
    );
    expect(screen.queryByRole("button", { name: /Notifications/ })).toBeNull();
    fireEvent.click(screen.getByTestId("shell-header-overflow-trigger"));
    const entry = await screen.findByTestId("notification-bell-menu-item");
    expect(entry.getAttribute("role")).toBe("menuitem");
    await waitFor(() => expect(entry.textContent).toBe("Notifications3"));
    expect(screen.getByRole("menuitem", { name: "Notifications, 3 unread" })).toBe(entry);
  });

  test("the entry opens the list, the entry's row navigates, and the list outlives the closing menu", async () => {
    const calls: Calls = { queries: [], writes: [] };
    const navigated: unknown[] = [];
    mount(
      "channel-in-app",
      makeDispatcher(calls, { count: 1 }),
      makeLive().subscriber,
      navigated,
      { features: [featureSchema("channel-in-app", "other"), featureSchema("tickets")] },
      OVERFLOW,
    );
    fireEvent.click(screen.getByTestId("shell-header-overflow-trigger"));
    fireEvent.click(await screen.findByTestId("notification-bell-menu-item"));

    await screen.findByText("Printer is down");
    expect(screen.getByTestId("shell-header-overflow").hasAttribute("hidden")).toBe(true);

    fireEvent.click(screen.getByText("Ticket assigned"));
    await waitFor(() => expect(navigated).toEqual([{ screenId: "detail", entityId: "t-7" }]));
    expect(calls.writes).toEqual([{ type: "channel-in-app:write:mark-read", payload: { id: 2 } }]);
  });

  test("closing the list returns the focus to the menu button", async () => {
    const calls: Calls = { queries: [], writes: [] };
    mount(
      "channel-in-app",
      makeDispatcher(calls, { count: 1 }),
      makeLive().subscriber,
      [],
      { features: [featureSchema("channel-in-app", "other"), featureSchema("tickets")] },
      OVERFLOW,
    );
    fireEvent.click(screen.getByTestId("shell-header-overflow-trigger"));
    fireEvent.click(await screen.findByTestId("notification-bell-menu-item"));
    await screen.findByText("Printer is down");

    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });

    await waitFor(() => expect(screen.queryByText("Printer is down")).toBeNull());
    expect(document.activeElement).toBe(screen.getByTestId("shell-header-overflow-trigger"));
  });

  test("without the in-app channel there is neither an entry nor a menu", () => {
    mount(
      "showcase",
      makeDispatcher({ queries: [], writes: [] }, { count: 3 }),
      makeLive().subscriber,
      [],
      featureSchema("showcase"),
      OVERFLOW,
    );
    expect(screen.queryByTestId("shell-header-overflow-trigger")).toBeNull();
    expect(screen.queryByTestId("notification-bell-menu-item")).toBeNull();
  });

  test("on a phone with only pinned headerActions the bell entry has no dangling separator", () => {
    mount(
      "channel-in-app",
      makeDispatcher({ queries: [], writes: [] }, { count: 0 }),
      makeLive().subscriber,
      [],
      featureSchema("channel-in-app"),
      {
        ...OVERFLOW,
        compact: true,
        headerActions: (
          <HeaderActionPinned>
            <button type="button">Assistant</button>
          </HeaderActionPinned>
        ),
      },
    );
    fireEvent.click(screen.getByTestId("shell-header-overflow-trigger"));
    screen.getByTestId("notification-bell-menu-item");
    expect(screen.getByTestId("shell-header-overflow").querySelector("hr")).toBeNull();
  });

  test("from md the headerActions stay beside the menu and are not repeated in it", () => {
    mount(
      "channel-in-app",
      makeDispatcher({ queries: [], writes: [] }, { count: 0 }),
      makeLive().subscriber,
      [],
      featureSchema("channel-in-app"),
      { ...OVERFLOW, headerActions: <button type="button">Assistant</button> },
    );
    const header = document.querySelector('[data-kumiko-layout="header-actions"]');
    expect(header?.textContent).toBe("Assistant");
    expect(within(screen.getByTestId("shell-header-overflow")).queryByText("Assistant")).toBeNull();
  });
});

describe("NotificationBell resolved rows", () => {
  const resolvedRows: InAppInboxResult = {
    total: 1,
    nextCursor: null,
    rows: [
      {
        id: 20,
        notificationType: "t:notify:outage",
        title: "Printer is down",
        body: null,
        isRead: true,
        createdAt: new Date(Date.now() - 5 * 60_000).toISOString(),
        resolvedAt: new Date(Date.now() - 60_000).toISOString(),
        target: null,
      },
    ],
  };

  const resolvedAtRow = (resolvedAt: string): InAppInboxResult => {
    const [first] = resolvedRows.rows;
    if (first === undefined) throw new Error("fixture has no row");
    return { ...resolvedRows, rows: [{ ...first, resolvedAt }] };
  };

  async function openBellWith(result: InAppInboxResult): Promise<void> {
    mount(
      "channel-in-app",
      makeDispatcher({ queries: [], writes: [] }, { count: 1 }, result),
      makeLive().subscriber,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Notifications, 1 unread" }));
    await screen.findByText("Printer is down");
  }

  const FIXED_NOW_MS = Date.UTC(2026, 11, 18, 15, 0, 0);

  async function withFixedClock(run: () => Promise<void>): Promise<void> {
    setSystemTime(new Date(FIXED_NOW_MS));
    try {
      await run();
    } finally {
      setSystemTime();
    }
  }

  // The bell formats in the zone of the machine; the expectation goes through the same formatter so the
  // test holds in every zone. The exact strings are pinned with an explicit zone in relative-time.test.ts.
  function resolvedLabel(resolvedAtMs: number): string {
    return `Resolved, ${formatClockOrDateTime(resolvedAtMs, FIXED_NOW_MS, "en")}`;
  }

  test("a row resolved today shows the clock time, no dot and no unread marker", async () => {
    await withFixedClock(async () => {
      const resolvedAtMs = Date.UTC(2026, 11, 18, 10, 0, 0);
      await openBellWith(resolvedAtRow(new Date(resolvedAtMs).toISOString()));
      const label = screen.getByText(/^Resolved, /);
      expect(label.textContent).toBe(resolvedLabel(resolvedAtMs));
      expect(label.textContent).not.toContain("2026");
      expect(label.querySelector("[data-status-dot]")).toBeNull();
      expect(screen.queryByText("Unread")).toBeNull();
      expect(document.querySelector("[data-unread]")).toBeNull();
    });
  });

  test("a row resolved on another day shows date and time", async () => {
    await withFixedClock(async () => {
      const resolvedAtMs = Date.UTC(2026, 11, 3, 10, 0, 0);
      await openBellWith(resolvedAtRow(new Date(resolvedAtMs).toISOString()));
      const label = await screen.findByText(/^Resolved, /);
      expect(label.textContent).toBe(resolvedLabel(resolvedAtMs));
      expect(label.textContent).toContain("Dec 3, 2026");
    });
  });

  test("an open row has no Resolved label", async () => {
    mount(
      "channel-in-app",
      makeDispatcher({ queries: [], writes: [] }, { count: 3 }),
      makeLive().subscriber,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Notifications, 3 unread" }));
    await screen.findByText("Printer is down");
    expect(screen.queryByText(/^Resolved, /)).toBeNull();
  });
});
