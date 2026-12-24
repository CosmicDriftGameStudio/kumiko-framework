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
import { createStubNav } from "../../../testing.ts";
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

function featureSchema(name: string, screenId = "detail"): FeatureSchema {
  return {
    featureName: name,
    entities: {},
    screens: [{ id: screenId, type: "entityList", entity: "x", columns: [] }],
    navs: [],
  } as unknown as FeatureSchema;
}

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

function inboxRow(
  overrides: Partial<InAppInboxRow> & Pick<InAppInboxRow, "id" | "title">,
): InAppInboxRow {
  return {
    notificationType: "t:notify:a",
    body: null,
    isRead: false,
    createdAt: minutesAgo(5),
    resolvedAt: null,
    target: null,
    ...overrides,
  };
}

const inboxRows: InAppInboxResult = {
  total: 2,
  nextCursor: null,
  rows: [
    inboxRow({
      id: 2,
      title: "Ticket assigned",
      body: "Printer is down",
      target: { screenId: "tickets:screen:detail", entityId: "t-7" },
    }),
    inboxRow({ id: 1, title: "Welcome", isRead: true, createdAt: minutesAgo(180) }),
    inboxRow({
      id: 3,
      title: "Quota warning",
      isRead: true,
      createdAt: minutesAgo(240),
      target: {
        screenId: "tickets:screen:detail",
        filter: { field: "status", value: "open", label: "Open tickets" },
      },
    }),
  ],
};

type Calls = { queries: string[]; writes: Array<{ type: string; payload: unknown }> };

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

// The real hrefFor builds a path from either target kind; the tests only open screens.
function hrefOf(target: NavTarget): string {
  if (!("screenId" in target)) return `/${target.entity}/${target.id}`;
  return target.entityId === undefined
    ? `/${target.screenId}`
    : `/${target.screenId}/${target.entityId}`;
}

type TenantSwitch = {
  readonly activeTenantId: string | null;
  readonly switchTo: NotificationTenantSwitch["switchTo"];
};

type MountOptions = {
  readonly feature?: string;
  /** Mutable, so a test can change the count before a live signal. */
  readonly unread?: { count: number };
  readonly inbox?: InAppInboxResult;
  readonly dispatcher?: Dispatcher;
  readonly schema?: AppSchema | FeatureSchema;
  readonly tenantSwitch?: TenantSwitch;
  readonly placement?: "header" | "overflow";
  readonly headerActions?: ReactNode;
  readonly compact?: boolean;
  readonly focused?: boolean;
};

function mount(options: MountOptions = {}) {
  const { feature = "channel-in-app", unread = { count: 1 }, inbox = inboxRows } = options;
  const calls: Calls = { queries: [], writes: [] };
  const navigated: unknown[] = [];
  const navigateOptions: unknown[] = [];
  const live = makeLive();
  const dispatcher =
    options.dispatcher ??
    createMockDispatcher({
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
  const nav = createStubNav({
    navigate: (target: unknown, navOptions?: unknown) => {
      navigated.push(target);
      navigateOptions.push(navOptions);
    },
    hrefFor: hrefOf,
  });
  const schema = options.schema ?? {
    features: [featureSchema(feature, "other"), featureSchema("tickets")],
  };
  const header = (
    <ShellHeader
      schema={schema}
      user={{ id: "u1", roles: ["User"] }}
      {...(options.placement !== undefined && { notificationBellPlacement: options.placement })}
      {...(options.headerActions !== undefined && { headerActions: options.headerActions })}
    />
  );
  renderWithSidebar(
    <DispatcherProvider dispatcher={dispatcher}>
      <LiveEventsProvider value={live.subscriber}>
        <NavProvider value={nav}>
          <PageHeaderCompactProvider value={options.compact === true}>
            <ToastProvider>
              <NotificationTenantSwitchContext.Provider value={options.tenantSwitch ?? null}>
                {options.focused ? (
                  <ShellFocusProvider value={{ focused: true, register: () => () => {} }}>
                    {header}
                  </ShellFocusProvider>
                ) : (
                  header
                )}
              </NotificationTenantSwitchContext.Provider>
            </ToastProvider>
          </PageHeaderCompactProvider>
        </NavProvider>
      </LiveEventsProvider>
    </DispatcherProvider>,
  );
  return { calls, navigated, navigateOptions, live };
}

const anyBell = () => screen.queryByRole("button", { name: /Notifications/ });
const findBell = (unread: number | string) =>
  screen.findByRole("button", { name: `Notifications, ${unread} unread` });

async function openBell(unread = 1): Promise<void> {
  fireEvent.click(await findBell(unread));
}

async function clickRow(title: string): Promise<void> {
  fireEvent.click(await screen.findByText(title));
}

const markedRead = [{ type: "channel-in-app:write:mark-read", payload: { id: 2 } }];

describe("NotificationBell", () => {
  test("shows no bell without the channel-in-app feature", () => {
    const { calls } = mount({ feature: "showcase", unread: { count: 3 } });
    expect(anyBell()).toBeNull();
    expect(calls.queries).toEqual([]);
  });

  test("a focused screen drops the bell but keeps the app's headerActions", () => {
    mount({
      focused: true,
      unread: { count: 3 },
      schema: featureSchema("channel-in-app"),
      headerActions: <button type="button">Assistant</button>,
    });
    screen.getByRole("button", { name: "Assistant" });
    expect(anyBell()).toBeNull();
  });

  test("shows the unread count in a badge and in the accessible name", async () => {
    mount({ unread: { count: 3 } });
    const bell = await findBell(3);
    await waitFor(() => expect(bell.textContent).toBe("3"));
  });

  test("keeps the bell, without a badge, while nothing is unread, so read warnings stay reachable", async () => {
    const { calls } = mount({ unread: { count: 0 } });
    await waitFor(() => expect(calls.queries).toContain("channel-in-app:query:unread-count"));
    screen.getByRole("button", { name: "Notifications" });
    expect(document.querySelector('[data-kumiko-layout="notification-bell-badge"]')).toBeNull();
  });

  test("caps the badge at 99+", async () => {
    mount({ unread: { count: 150 } });
    expect((await findBell("99+")).textContent).toBe("99+");
  });

  test("lists the notifications and an entry click marks it read and navigates to its target", async () => {
    const { calls, navigated } = mount();
    await openBell();
    const body = await screen.findByText("Printer is down");
    // Title and body wrap (up to 3 lines) and keep the body's line breaks instead of truncating.
    expect(body.className).toContain("line-clamp-3");
    expect(body.className).toContain("whitespace-pre-line");
    expect(body.className).not.toContain("truncate");
    expect(screen.getByText("Ticket assigned").className).toContain("line-clamp-3");
    screen.getByText("Welcome");

    await clickRow("Ticket assigned");
    await waitFor(() => expect(navigated).toEqual([{ screenId: "detail", entityId: "t-7" }]));
    expect(calls.writes).toEqual(markedRead);
  });

  test("a target with a filter opens its screen with that facet selected", async () => {
    const { navigated, navigateOptions } = mount();
    await openBell();
    await clickRow("Quota warning");
    await waitFor(() => expect(navigated).toEqual([{ screenId: "detail" }]));
    expect(navigateOptions).toEqual([
      { searchParams: { "detail.f.status": "open", "detail.fl.status": "Open tickets" } },
    ]);
  });

  test("a target whose feature has no such screen is not opened, even if another feature has a screen of that short name", async () => {
    const { calls, navigated } = mount({
      schema: {
        features: [
          { ...featureSchema("channel-in-app"), screens: [] },
          featureSchema("crm"),
          featureSchema("shop"),
        ],
      },
    });
    await openBell();
    await clickRow("Ticket assigned");
    await waitFor(() => expect(calls.writes).toEqual(markedRead));
    expect(navigated).toStrictEqual([]);
  });

  test("a delivered signal during loadMore drops the late older page instead of appending it", async () => {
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
    const { live } = mount({ dispatcher });
    await openBell();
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
    const unread = { count: 1 };
    const { live } = mount({ unread });
    await findBell(1);

    unread.count = 4;
    act(() => live.emit("channel-in-app:event:delivered"));
    await findBell(4);
  });

  test("a resolved signal reloads the list: the count drops and the row shows as resolved", async () => {
    const unread = { count: 1 };
    const openRow = inboxRow({ id: 40, title: "Printer is down" });
    const inbox: { total: number; nextCursor: null; rows: InAppInboxRow[] } = {
      total: 1,
      nextCursor: null,
      rows: [openRow],
    };
    const { live } = mount({ unread, inbox });
    await openBell();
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
    inboxRow({
      id: 10,
      title: "Deadline expires",
      target: { screenId: "tickets:screen:detail", entityId: "t-9" },
      tenantId: "tenant-b",
      tenantName: "Harbour Estates",
    }),
    inboxRow({
      id: 11,
      title: "Own tenant note",
      target: { screenId: "tickets:screen:detail", entityId: "t-1" },
      tenantId: "tenant-a",
      tenantName: "Main Estates",
    }),
  ],
};

const settingsSchema: AppSchema = {
  features: [
    featureSchema("channel-in-app", "other"),
    featureSchema("tickets"),
    featureSchema("delivery", "notification-settings"),
  ],
};

const fromTenantA = (switchTo: NotificationTenantSwitch["switchTo"]): TenantSwitch => ({
  activeTenantId: "tenant-a",
  switchTo,
});

describe("NotificationBell across tenants", () => {
  const mountTenants = (tenantSwitch?: TenantSwitch) =>
    mount({
      unread: { count: 2 },
      inbox: twoTenantRows,
      schema: settingsSchema,
      tenantSwitch,
    });

  test("a row from a named tenant shows the tenant and the time on its second line", async () => {
    mount({ unread: { count: 2 }, inbox: twoTenantRows });
    await openBell(2);
    await screen.findByText(/^Harbour Estates · /);
    screen.getByText(/^Main Estates · /);
  });

  test("a row without a tenant name shows only the time", async () => {
    mount();
    await openBell();
    await screen.findByText("Printer is down");
    expect(screen.queryByText(/ · /)).toBeNull();
  });

  test("a row of another tenant hands its target address to the switch and does not navigate itself", async () => {
    const switched: { tenantId: string; href: string }[] = [];
    const { navigated } = mountTenants(
      fromTenantA(async (tenantId, href) => {
        switched.push({ tenantId, href });
        return "switched";
      }),
    );
    await openBell(2);
    await clickRow("Deadline expires");
    await waitFor(() => expect(switched).toEqual([{ tenantId: "tenant-b", href: "/detail/t-9" }]));
    expect(navigated).toStrictEqual([]);
  });

  test.each<[string, NotificationTenantSwitch["switchTo"], string | RegExp]>([
    [
      "a failed switch shows an error and opens nothing",
      async () => {
        throw new Error("switch-tenant failed: 403");
      },
      "This notification could not be opened. Please try again.",
    ],
    [
      "unsaved input stops the switch and says why",
      async () => "unsaved-input",
      /Save or discard your input first/,
    ],
  ])("%s", async (_name, switchTo, message) => {
    const { navigated } = mountTenants(fromTenantA(switchTo));
    await openBell(2);
    await clickRow("Deadline expires");
    await screen.findAllByText(message);
    expect(navigated).toStrictEqual([]);
  });

  test.each<[string, boolean]>([
    ["a row of the active tenant navigates without switching", true],
    ["without a tenant switch every row opens in place", false],
  ])("%s", async (_name, withSwitch) => {
    const switched: string[] = [];
    const tenantSwitch = fromTenantA(async (tenantId) => {
      switched.push(tenantId);
      return "switched";
    });
    const { navigated } = mountTenants(withSwitch ? tenantSwitch : undefined);
    await openBell(2);
    await clickRow("Own tenant note");
    await waitFor(() => expect(navigated).toEqual([{ screenId: "detail", entityId: "t-1" }]));
    expect(switched).toEqual([]);
  });
});

describe("NotificationBell settings link", () => {
  test("shows the link when the settings screen exists and opens it", async () => {
    const { navigated } = mount({ schema: settingsSchema });
    await openBell();
    fireEvent.click(await screen.findByRole("button", { name: "Notification settings" }));
    expect(navigated).toEqual([{ screenId: "notification-settings" }]);
  });

  test("shows no link without the settings screen", async () => {
    mount();
    await openBell();
    await screen.findByText("Printer is down");
    expect(screen.queryByRole("button", { name: "Notification settings" })).toBeNull();
  });
});

describe("NotificationBell in the overflow menu", () => {
  const mountOverflow = (options: MountOptions = {}) =>
    mount({ placement: "overflow", ...options });
  const assistant = <button type="button">Assistant</button>;
  const openMenu = () => fireEvent.click(screen.getByTestId("shell-header-overflow-trigger"));

  async function openListFromMenu(): Promise<void> {
    openMenu();
    fireEvent.click(await screen.findByTestId("notification-bell-menu-item"));
  }

  test("no free bell: the menu holds an entry with the label and the unread count", async () => {
    mountOverflow({ unread: { count: 3 } });
    expect(anyBell()).toBeNull();
    openMenu();
    const entry = await screen.findByTestId("notification-bell-menu-item");
    expect(entry.getAttribute("role")).toBe("menuitem");
    await waitFor(() => expect(entry.textContent).toBe("Notifications3"));
    expect(screen.getByRole("menuitem", { name: "Notifications, 3 unread" })).toBe(entry);
  });

  test("the entry opens the list, the entry's row navigates, and the list outlives the closing menu", async () => {
    const { calls, navigated } = mountOverflow();
    await openListFromMenu();

    await screen.findByText("Printer is down");
    expect(screen.getByTestId("shell-header-overflow").hasAttribute("hidden")).toBe(true);

    fireEvent.click(screen.getByText("Ticket assigned"));
    await waitFor(() => expect(navigated).toEqual([{ screenId: "detail", entityId: "t-7" }]));
    expect(calls.writes).toEqual(markedRead);
  });

  test("closing the list returns the focus to the menu button", async () => {
    mountOverflow();
    await openListFromMenu();
    await screen.findByText("Printer is down");

    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });

    await waitFor(() => expect(screen.queryByText("Printer is down")).toBeNull());
    expect(document.activeElement).toBe(screen.getByTestId("shell-header-overflow-trigger"));
  });

  test("without the in-app channel there is neither an entry nor a menu", () => {
    mountOverflow({
      feature: "showcase",
      unread: { count: 3 },
      schema: featureSchema("showcase"),
    });
    expect(screen.queryByTestId("shell-header-overflow-trigger")).toBeNull();
    expect(screen.queryByTestId("notification-bell-menu-item")).toBeNull();
  });

  test("on a phone with only pinned headerActions the bell entry has no dangling separator", () => {
    mountOverflow({
      unread: { count: 0 },
      schema: featureSchema("channel-in-app"),
      compact: true,
      headerActions: <HeaderActionPinned>{assistant}</HeaderActionPinned>,
    });
    openMenu();
    screen.getByTestId("notification-bell-menu-item");
    expect(screen.getByTestId("shell-header-overflow").querySelector("hr")).toBeNull();
  });

  test("from md the headerActions stay beside the menu and are not repeated in it", () => {
    mountOverflow({
      unread: { count: 0 },
      schema: featureSchema("channel-in-app"),
      headerActions: assistant,
    });
    const header = document.querySelector('[data-kumiko-layout="header-actions"]');
    expect(header?.textContent).toBe("Assistant");
    expect(within(screen.getByTestId("shell-header-overflow")).queryByText("Assistant")).toBeNull();
  });
});

describe("NotificationBell resolved rows", () => {
  const FIXED_NOW_MS = Date.UTC(2026, 11, 18, 15, 0, 0);

  async function withFixedClock(run: () => Promise<void>): Promise<void> {
    setSystemTime(new Date(FIXED_NOW_MS));
    try {
      await run();
    } finally {
      setSystemTime();
    }
  }

  async function openResolvedAt(resolvedAtMs: number): Promise<void> {
    const row = inboxRow({
      id: 20,
      title: "Printer is down",
      isRead: true,
      resolvedAt: new Date(resolvedAtMs).toISOString(),
    });
    mount({ inbox: { total: 1, nextCursor: null, rows: [row] } });
    await openBell();
    await screen.findByText("Printer is down");
  }

  // Same formatter as the bell, so this holds in every machine zone; relative-time.test.ts
  // pins the exact strings with an explicit zone.
  const resolvedLabel = (resolvedAtMs: number) =>
    `Resolved, ${formatClockOrDateTime(resolvedAtMs, FIXED_NOW_MS, "en")}`;

  test("a row resolved today shows the clock time, no dot and no unread marker", async () => {
    await withFixedClock(async () => {
      const resolvedAtMs = Date.UTC(2026, 11, 18, 10, 0, 0);
      await openResolvedAt(resolvedAtMs);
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
      await openResolvedAt(resolvedAtMs);
      const label = await screen.findByText(/^Resolved, /);
      expect(label.textContent).toBe(resolvedLabel(resolvedAtMs));
      expect(label.textContent).toContain("Dec 3, 2026");
    });
  });

  test("an open row has no Resolved label", async () => {
    mount({ unread: { count: 3 } });
    await openBell(3);
    await screen.findByText("Printer is down");
    expect(screen.queryByText(/^Resolved, /)).toBeNull();
  });
});
