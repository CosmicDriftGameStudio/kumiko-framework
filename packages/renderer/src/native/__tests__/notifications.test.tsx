import { afterEach, describe, expect, setSystemTime, test } from "bun:test";
import type { SettingsChannelState } from "@cosmicdrift/kumiko-types/notification-settings";
import { type ReactElement, useState } from "react";
import type { NavApi, NavTarget } from "../../app/nav.tsx";
import { DispatcherProvider } from "../../context/dispatcher-context.tsx";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import { NavProvider } from "../../index.ts";
import { createMockDispatcher } from "../../testing.ts";
import { cleanup, fireEvent, render, screen, waitFor } from "../../web/__tests__/test-utils.tsx";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

mockSafeAreaContext({ top: 0, left: 0, right: 0, bottom: 0 });

await import("../test-setup/react-native-web-alias.ts");
const { NativeToastHost } = await import("../toast.tsx");
const { SystemControlsContext } = await import("../system-controls.ts");
const { kumikoDefaultTranslations } = await import("../../i18n-defaults.ts");
const { createNotificationScreens, NotificationHomeNotice, useNotificationsHint } = await import(
  "../notifications/index.tsx"
);
const { NativePushRegistration, REGISTER_DEVICE_HANDLER } = await import("../push.tsx");
const { phonesWithoutAlarms } = await import("../notifications/model.ts");
const { TestOutcomeCard, TestQuestionCard } = await import(
  "../notifications/test-question-card.tsx"
);

afterEach(() => {
  cleanup();
  setSystemTime();
});

// The delivery and channel-push texts come from their features; the masks only name the keys.
const featureTexts = {
  "delivery.settings.quietHours.zone": "Times in your time zone: {zone}.",
  "delivery.settings.undo": "Undo",
  "delivery.settings.nothingToSet": "There is nothing for you to set here right now.",
  "delivery.settings.savedSingle": "Saved",
  "delivery.settings.emailBlockedIn": "Mails to your address come back ({names}).",
  "delivery.settings.mode.immediate": "Right away",
  "delivery.settings.mode.whenUnread": "Only if unread",
  "delivery.settings.mode.never": "Never",
  "delivery.settings.mode.collected": "Collected",
  "delivery.settings.modeHint.collected": "Everything new comes in one email at {times}.",
  "delivery.settings.collectedNext": "Next collected email: {when}",
  "delivery.settings.collectedLast": "Last collected email: {when}",
  "delivery.settings.timesAnd": "and",
  "delivery.settings.when.today": "today, {time}",
  "delivery.settings.when.tomorrow": "tomorrow, {time}",
  "delivery.settings.when.other": "{date}, {time}",
  "channel-push.devices.signOut": "Sign out",
};

type Row = Parameters<typeof phonesWithoutAlarms>[0][number];

function device(over: Partial<Row>): Row {
  return {
    sessionId: "s-1",
    name: "iPhone 17",
    kind: "phone_or_tablet",
    platform: "ios",
    current: true,
    signedInAt: null,
    lastActiveAt: null,
    notifications: "on",
    lastTest: null,
    ...over,
  };
}

const mine = { tenantId: "t-1", tenantName: "Alpha" };
type Mode = "immediate" | "never" | "collected";
const state = (own: Mode | null, effective: Mode): SettingsChannelState => ({
  channel: "push",
  own,
  hasOwnChoice: own !== null,
  effective,
  teamDefault: null,
  locked: false,
  lockedBy: null,
});

function settings(tenants = [mine], effective: "immediate" | "never" = "immediate", rings = true) {
  return {
    quietHours: undefined as { from: string; to: string } | null | undefined,
    quietHoursTimeZone: undefined as string | undefined,
    currentTenantId: "t-1",
    tenants,
    categories: [
      {
        category: "outage",
        kind: "alarm",
        labelKey: "outage.label",
        hintKey: "outage.hint",
        channels: ["push", "email"],
        whenUnreadChannels: ["email"],
        collectedChannels: [] as string[],
        rings,
        perTenant: tenants.map((tenant) => ({
          tenantId: tenant.tenantId,
          emailBlocked: false,
          channels: [state(null, effective), { ...state(null, "immediate"), channel: "email" }],
        })),
      },
    ],
    always: [],
    collectedMail: {
      hours: [9, 15],
      lastAtByTenant: {} as Record<string, string>,
      nextAtByTenant: {} as Record<string, string>,
      timeZoneByTenant: {} as Record<string, string>,
    },
  };
}

type Calls = { type: string; payload: unknown }[];

function mount(
  node: ReactElement,
  options: {
    readonly settings?: ReturnType<typeof settings>;
    readonly devices?: readonly Row[];
    readonly writes?: Calls;
    readonly navigations?: NavTarget[];
    readonly push?: Parameters<typeof SystemControlsContext>[0]["value"]["push"];
    readonly searchParams?: Record<string, string>;
    readonly failAnswer?: boolean;
    readonly goesTo?: readonly { sessionId: string; name: string; current: boolean }[];
    /** Negative: the planned send lies in the past, so the question comes up at once. */
    readonly sendsInMs?: number;
  } = {},
): void {
  const nav: NavApi = {
    route: undefined,
    navigate: (target) => {
      options.navigations?.push(target);
    },
    replace: () => {},
    hrefFor: () => "",
    searchParams: options.searchParams ?? {},
    setSearchParams: () => {},
  };
  const dispatcher = createMockDispatcher({
    query: (type) => {
      if (type === "channel-push:query:my-devices") {
        return {
          isSuccess: true,
          data: { rows: options.devices ?? [], nextCursor: null, administrationCount: 1 },
        };
      }
      return { isSuccess: true, data: options.settings ?? settings() };
    },
    write: (type, payload) => {
      options.writes?.push({ type, payload });
      if (type === "channel-push:write:answer-test" && options.failAnswer === true) {
        return {
          isSuccess: false,
          error: { code: "unprocessable", httpStatus: 422, i18nKey: "", message: "Not now" },
        };
      }
      if (type === "channel-push:write:send-test") {
        return {
          isSuccess: true,
          data: {
            sendsAt: new Date(Date.now() + (options.sendsInMs ?? 10_000)).toISOString(),
            delaySeconds: 10,
            goesTo: (
              options.goesTo ?? [{ sessionId: "s-1", name: "iPhone 17", current: true }]
            ).map((device) => ({ ...device, kind: "phone_or_tablet" })),
            notSent: [
              {
                sessionId: "s-2",
                name: "iPad Air",
                kind: "phone_or_tablet",
                current: false,
                reason: "permission_off",
              },
              {
                sessionId: "s-3",
                name: "Chrome",
                kind: "browser",
                current: false,
                reason: "browser",
              },
            ],
          },
        };
      }
      return { isSuccess: true, data: { results: [{ ...mine, status: "written" }] } };
    },
  });
  render(
    <LocaleProvider
      resolver={createStaticLocaleResolver()}
      fallbackBundles={[kumikoDefaultTranslations, { en: featureTexts }]}
    >
      <NavProvider value={nav}>
        <SystemControlsContext value={{ push: options.push }}>
          <DispatcherProvider dispatcher={dispatcher}>
            <NativeToastHost>{node}</NativeToastHost>
          </DispatcherProvider>
        </SystemControlsContext>
      </NavProvider>
    </LocaleProvider>,
  );
}

function SettingsScreen({
  onRequestHelp,
  lockScreenNote,
  hasAlarms = true,
}: {
  readonly onRequestHelp?: () => void;
  readonly lockScreenNote?: string;
  readonly hasAlarms?: boolean;
}): ReactElement {
  const Screen = createNotificationScreens({
    appName: "Pulse",
    hasAlarms,
    ...(onRequestHelp === undefined ? {} : { onRequestHelp }),
    ...(lockScreenNote === undefined ? {} : { lockScreenNote }),
  })["notification-settings"];
  if (Screen === undefined) throw new Error("settings screen missing");
  return <Screen />;
}

function DevicesScreen({ hasAlarms = false }: { readonly hasAlarms?: boolean }): ReactElement {
  const Screen = createNotificationScreens({ hasAlarms })["my-devices"];
  if (Screen === undefined) throw new Error("devices screen missing");
  return <Screen />;
}

describe("notification settings", () => {
  test("the quiet hours switch saves the night window and names the time zone", async () => {
    const writes: Calls = [];
    const base = settings();
    mount(<SettingsScreen />, {
      writes,
      settings: {
        ...base,
        // Alarms never wait, so the group only shows when the app has something that does.
        categories: base.categories.map((entry) => ({ ...entry, kind: "notice" })),
        quietHours: null,
        quietHoursTimeZone: "Asia/Tokyo",
      },
    });
    expect((await screen.findByTestId("notification-quiet-hours-note")).textContent).toContain(
      "Asia/Tokyo",
    );
    fireEvent.click(screen.getByTestId("notification-quiet-hours-switch"));
    await waitFor(() =>
      expect(writes).toEqual([
        {
          type: "delivery:write:set-quiet-hours",
          payload: { enabled: true, from: "22:00", to: "07:00" },
        },
      ]),
    );
  });

  test("a push switch writes the category for the current administration and offers undo", async () => {
    const writes: Calls = [];
    mount(<SettingsScreen />, { writes });
    const toggle = await screen.findByTestId("notification-outage-push-switch");
    fireEvent.click(toggle);
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toEqual({
      type: "delivery:write:set-preference",
      payload: {
        notificationType: "category:outage",
        channel: "push",
        mode: "never",
        scope: "current",
      },
    });
    await screen.findByText("Undo");
  });

  test("with two administrations it writes for all and says so", async () => {
    const writes: Calls = [];
    const two = settings([mine, { tenantId: "t-2", tenantName: "Beta" }]);
    mount(<SettingsScreen />, { writes, settings: two });
    await screen.findByText(
      "Applies to both administrations; you set them one by one on the computer.",
    );
    fireEvent.click(screen.getByTestId("notification-outage-push-switch"));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]?.payload).toMatchObject({ scope: "all-memberships" });
  });

  test("a category received in only one of two administrations is written only there", async () => {
    const writes: Calls = [];
    const base = settings([mine, { tenantId: "t-2", tenantName: "Beta" }]);
    const onlyAlpha = {
      ...base,
      categories: base.categories.map((category) => ({
        ...category,
        perTenant: category.perTenant.filter((entry) => entry.tenantId === "t-1"),
      })),
    };
    mount(<SettingsScreen />, { writes, settings: onlyAlpha });
    fireEvent.click(await screen.findByTestId("notification-outage-push-switch"));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]?.payload).toMatchObject({ scope: "all-memberships", tenantIds: ["t-1"] });
  });

  test("with no category left a calm sentence stands, and a blocked address is still named", async () => {
    const base = settings([mine, { tenantId: "t-2", tenantName: "Beta" }]);
    mount(<SettingsScreen hasAlarms={false} />, {
      settings: { ...base, categories: [], emailBlockedTenantIds: ["t-2"] } as never,
    });
    await screen.findByText("There is nothing for you to set here right now.");
    expect((await screen.findByTestId("notification-mail-blocked-note")).textContent).toContain(
      "Beta",
    );
    expect(screen.queryByText(/Here you choose, just for yourself/)).toBeNull();
  });

  test("the devices row names how many phones are without alerts", async () => {
    mount(<SettingsScreen />, {
      devices: [
        device({}),
        device({ sessionId: "s-2", current: false, notifications: "off_on_device" }),
      ],
    });
    await screen.findByText("1 of 2 without alarms");
  });

  test("an app with alarms says per topic whether it rings, an app without does not", async () => {
    mount(<SettingsScreen />);
    const ringing = await screen.findByTestId("notification-outage-push");
    expect(ringing.textContent).toContain("With sound. outage.hint");
    cleanup();
    mount(<SettingsScreen />, { settings: settings([mine], "immediate", false) });
    expect((await screen.findByTestId("notification-outage-push")).textContent).toContain(
      "Quiet. outage.hint",
    );
    cleanup();
    mount(<SettingsScreen hasAlarms={false} />, { settings: noticeSettings() });
    const plain = (await screen.findByTestId("notification-outage-push")).textContent ?? "";
    expect(plain).toContain("outage.hint");
    expect(plain).not.toMatch(/With sound|Quiet/);
  });

  test("the mail row opens the choice page with the three options", async () => {
    mount(<SettingsScreen />);
    fireEvent.click(await screen.findByTestId("notification-outage-email"));
    await screen.findByTestId("notification-mail-choice");
    screen.getByText("Right away");
    screen.getByText("Never");
  });
});

/** Email can be collected; the given administrations have chosen it, with their next send time. */
function collectedSettings(
  tenants: readonly { tenantId: string; tenantName: string }[],
  nextAtByTenant: Record<string, string>,
  collecting: readonly string[],
  possible = true,
): ReturnType<typeof settings> {
  const base = settings([...tenants]);
  return {
    ...base,
    categories: base.categories.map((category) => ({
      ...category,
      collectedChannels: possible ? ["email"] : [],
      perTenant: category.perTenant.map((entry) => ({
        ...entry,
        channels: entry.channels.map((channel) =>
          channel.channel === "email" && collecting.includes(entry.tenantId)
            ? { ...channel, own: "collected" as const, effective: "collected" as const }
            : channel,
        ),
      })),
    })),
    collectedMail: {
      hours: [9, 15],
      lastAtByTenant: Object.fromEntries(
        tenants.map((tenant) => [tenant.tenantId, "2026-12-18T08:00:00Z"]),
      ),
      nextAtByTenant,
      timeZoneByTenant: Object.fromEntries(
        tenants.map((tenant) => [tenant.tenantId, "Europe/Berlin"]),
      ),
    },
  };
}

describe("collected mail", () => {
  const noon = "2026-12-18T10:00:00Z";

  test("is one more option in the mail choice, with the times in the hint", async () => {
    mount(<SettingsScreen />, { settings: collectedSettings([mine], {}, []) });
    fireEvent.click(await screen.findByTestId("notification-outage-email"));
    await screen.findByTestId("notification-mail-choice");
    screen.getByText("Collected");
    screen.getByText("Everything new comes in one email at 9:00 AM and 3:00 PM.");
    const labels = ["Right away", "Only if unread", "Collected", "Never"].map((label) =>
      screen.queryByText(label),
    );
    expect(labels.filter((label) => label !== null)).toHaveLength(4);
  });

  test("is not offered where the category does not allow it", async () => {
    mount(<SettingsScreen />, { settings: collectedSettings([mine], {}, [], false) });
    fireEvent.click(await screen.findByTestId("notification-outage-email"));
    await screen.findByTestId("notification-mail-choice");
    expect(screen.queryByText("Collected")).toBeNull();
  });

  test("picking it writes the email channel with mode collected", async () => {
    const writes: Calls = [];
    mount(<SettingsScreen />, { writes, settings: collectedSettings([mine], {}, []) });
    fireEvent.click(await screen.findByTestId("notification-outage-email"));
    fireEvent.click(await screen.findByText("Collected"));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]?.payload).toMatchObject({ channel: "email", mode: "collected" });
  });

  test("the overview row names the chosen kind", async () => {
    mount(<SettingsScreen />, {
      settings: collectedSettings([mine], { "t-1": "2026-12-18T11:00:00Z" }, ["t-1"]),
    });
    expect((await screen.findByTestId("notification-outage-email")).textContent).toContain(
      "Collected",
    );
  });

  test("the page names the next collected email only while the kind is chosen", async () => {
    setSystemTime(new Date(noon));
    const next = { "t-1": "2026-12-18T11:00:00Z" };
    mount(<SettingsScreen />, { settings: collectedSettings([mine], next, ["t-1"]) });
    expect((await screen.findByTestId("notification-collected-next")).textContent).toContain(
      "Next collected email:",
    );
    expect((await screen.findByTestId("notification-collected-last")).textContent).toMatch(
      /^Last collected email: today, 9:00\sAM$/,
    );
    cleanup();
    mount(<SettingsScreen />, { settings: collectedSettings([mine], next, []) });
    await screen.findByTestId("notification-settings-page");
    expect(screen.queryByTestId("notification-collected-next")).toBeNull();
    expect(screen.queryByTestId("notification-collected-last")).toBeNull();
  });

  test("the notes stand directly under the collected row, once, not under the other rows", async () => {
    setSystemTime(new Date(noon));
    const next = { "t-1": "2026-12-18T11:00:00Z" };
    const base = collectedSettings([mine], next, ["t-1"]);
    const [first] = base.categories;
    if (first === undefined) throw new Error("fixture has a category");
    const second = {
      ...first,
      category: "second",
      labelKey: "cat.second.label",
      perTenant: first.perTenant.map((entry) => ({ ...entry })),
    };
    mount(<SettingsScreen />, {
      settings: { ...base, categories: [...base.categories, second] },
    });
    const page = await screen.findByTestId("notification-settings-page");
    const order = Array.from(page.querySelectorAll("[data-testid]")).map((node) =>
      node.getAttribute("data-testid"),
    );
    const row = order.indexOf("notification-outage-email");
    expect(order[row + 1]).toBe("notification-collected-next");
    expect(order[row + 2]).toBe("notification-collected-last");
    expect(order.filter((id) => id === "notification-collected-next")).toHaveLength(1);
  });

  test("with several administrations the earliest one among those that collect counts", async () => {
    setSystemTime(new Date(noon));
    const beta = { tenantId: "t-2", tenantName: "Beta" };
    const gamma = { tenantId: "t-3", tenantName: "Gamma" };
    const next = {
      "t-1": "2026-12-19T11:00:00Z",
      "t-2": "2026-12-18T11:00:00Z",
      "t-3": "2026-12-18T10:30:00Z",
    };
    mount(<SettingsScreen />, {
      settings: collectedSettings([mine, beta, gamma], next, ["t-1", "t-2"]),
    });
    const both = (await screen.findByTestId("notification-collected-next")).textContent;
    cleanup();
    mount(<SettingsScreen />, {
      settings: collectedSettings([beta], { "t-2": next["t-2"] }, ["t-2"]),
    });
    const only = (await screen.findByTestId("notification-collected-next")).textContent;
    expect(both).toBe(only);
  });

  test("under a fixed default of immediate it is locked", async () => {
    const base = collectedSettings([mine], {}, []);
    const fixed = {
      ...base,
      categories: base.categories.map((category) => ({
        ...category,
        perTenant: category.perTenant.map((entry) => ({
          ...entry,
          channels: entry.channels.map((channel) =>
            channel.channel === "email"
              ? {
                  ...channel,
                  effective: "immediate" as const,
                  teamDefault: "immediate" as const,
                  locked: true,
                }
              : channel,
          ),
        })),
      })),
    };
    const writes: Calls = [];
    mount(<SettingsScreen />, { writes, settings: fixed });
    fireEvent.click(await screen.findByTestId("notification-outage-email"));
    fireEvent.click(await screen.findByText("Collected"));
    fireEvent.click(screen.getByText("Never"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(writes).toHaveLength(0);
  });
});

describe("mail choice page head", () => {
  test("says why no option is ticked and for whom the choice counts", async () => {
    mount(<SettingsScreen />, { settings: mailDiffersInBeta(false) });
    fireEvent.click(await screen.findByTestId("notification-outage-email"));
    screen.getByText("Applies right now");
    expect((await screen.findByTestId("notification-mail-now-t-1")).textContent).toContain("Alpha");
    screen.getByText("By email, for all administrations");
    expect(screen.queryByTestId("notification-mail-fixed")).toBeNull();
  });

  test("adds that fixed values stay when an administration has one", async () => {
    mount(<SettingsScreen />, { settings: mailDiffersInBeta(true) });
    fireEvent.click(await screen.findByTestId("notification-outage-email"));
    expect((await screen.findByTestId("notification-mail-fixed")).textContent).toBe(
      "Fixed defaults stay in force. Less is not possible there.",
    );
    const rows = screen.getAllByTestId(/^notification-mail-now-/).map((row) => row.textContent);
    expect(rows).toHaveLength(2);
    expect(rows.filter((row) => row?.includes("fixed for everyone"))).toHaveLength(1);
  });
});

describe("test alarm", () => {
  test("starting it names where it goes and where it does not, with the way to switch on", async () => {
    const writes: Calls = [];
    mount(<SettingsScreen />, { writes, searchParams: { test: "1" } });
    await screen.findByTestId("notification-test-plan");
    expect(writes[0]?.type).toBe("channel-push:write:send-test");
    expect(screen.getByTestId("notification-test-skipped-s-2").textContent).toContain(
      "Alarms switched off on the device",
    );
    screen.getByTestId("notification-test-goes-s-1");
    expect(screen.queryByTestId("notification-test-skipped-s-3")).toBeNull();
  });
});

describe("my devices", () => {
  test("the own device comes first without a sign-out, others offer one", async () => {
    mount(<DevicesScreen />, {
      devices: [
        device({
          sessionId: "s-2",
          name: "iPad Air",
          current: false,
          notifications: "off_on_device",
        }),
        device({}),
      ],
    });
    const own = await screen.findByTestId("my-device-s-1");
    expect(own.textContent).not.toContain("Sign out");
    expect(screen.getByTestId("my-device-s-2").textContent).toContain("Sign out");
  });
});

describe("home notice", () => {
  test("a refused permission shows the red card with the way to the settings", async () => {
    mount(<NotificationHomeNotice />, {
      devices: [device({ notifications: "off_on_device" })],
      push: {
        requestPermission: async () => false,
        isPermissionGranted: async () => false,
        getDeviceToken: async () => undefined,
        subscribeOpened: () => () => {},
      },
    });
    await screen.findByText("Open settings");
  });

  test("an open question from another device is asked on this one", async () => {
    mount(<NotificationHomeNotice />, {
      devices: [
        device({
          lastTest: {
            at: "2026-12-17T10:00:00Z",
            outcome: "accepted",
            answer: null,
            answerOpen: true,
          },
        }),
      ],
    });
    await screen.findByText("Yes");
  });
});

const OPEN_QUESTION = {
  at: "2026-12-17T11:00:00Z",
  outcome: "accepted" as const,
  answer: null,
  answerOpen: true,
};

function Redrawable({ children }: { readonly children: ReactElement }): ReactElement {
  const [count, setCount] = useState(0);
  return (
    <div data-count={count}>
      <button type="button" data-testid="redraw" onClick={() => setCount(count + 1)} />
      {children}
    </div>
  );
}

describe("home notice, question and permission", () => {
  test("a failing permission check neither throws nor keeps the device list from reloading", async () => {
    const options = { devices: [] as Row[] };
    mount(
      <NotificationHomeNotice />,
      Object.assign(options, {
        push: {
          requestPermission: async () => true,
          isPermissionGranted: async () => {
            await new Promise((resolve) => setTimeout(resolve, 50));
            options.devices = [
              device({ lastTest: { ...OPEN_QUESTION, at: "2026-12-17T09:00:00Z" } }),
            ];
            throw new Error("binding failed");
          },
          getDeviceToken: async () => undefined,
          subscribeOpened: () => () => {},
        },
      }),
    );
    await screen.findByText("Yes");
  });

  test("without a system symbol every answer tile and the silent result still draw a mark", async () => {
    mount(
      <>
        <TestQuestionCard variant="alarm" when="today" onAnswer={() => {}} />
        <TestOutcomeCard answer="silent" onHelp={() => {}} onDismiss={() => {}} />
      </>,
    );
    for (const answer of ["rang", "silent", "nothing"]) {
      const tile = await screen.findByTestId(`notification-test-answer-${answer}`);
      expect(tile.textContent).not.toMatch(/^[A-Za-z]/);
    }
    expect(screen.getByTestId("notification-test-outcome-silent").textContent).not.toMatch(
      /^[A-Za-z]/,
    );
  });

  test("the question stays on a redraw and after an answer that failed", async () => {
    const writes: Calls = [];
    mount(
      <Redrawable>
        <NotificationHomeNotice />
      </Redrawable>,
      { writes, failAnswer: true, devices: [device({ lastTest: OPEN_QUESTION })] },
    );
    await screen.findByText("Yes");
    fireEvent.click(screen.getByTestId("redraw"));
    fireEvent.click(screen.getByTestId("redraw"));
    screen.getByText("Yes");
    fireEvent.click(screen.getByText("Yes"));
    await waitFor(() => expect(writes).toHaveLength(1));
    await screen.findByText("Not now");
    screen.getByText("Yes");
  });

  test("a later test from another device is asked again after the first one was answered", async () => {
    const writes: Calls = [];
    const later = { ...OPEN_QUESTION, at: "2026-12-17T12:30:00Z" };
    const first = { ...OPEN_QUESTION, at: "2026-12-17T12:00:00Z" };
    const options = { writes, devices: [device({ lastTest: first })] };
    mount(
      <>
        <NotificationHomeNotice />
        <NativePushRegistration />
      </>,
      Object.assign(options, {
        push: {
          requestPermission: async () => true,
          isPermissionGranted: async () => true,
          getDeviceToken: async () => undefined,
          subscribeOpened: () => () => {},
        },
      }),
    );
    fireEvent.click(await screen.findByText("Yes"));
    await waitFor(() => expect(screen.queryByText("Yes")).toBeNull());
    options.devices = [device({ lastTest: later })];
    fireEvent(document, new Event("visibilitychange"));
    await screen.findByText("Yes");
  });

  test("the red card comes as soon as this device reported itself as off", async () => {
    const writes: Calls = [];
    const options = { writes, devices: [device({ notifications: "unknown" })] };
    mount(
      <>
        <NotificationHomeNotice />
        <NativePushRegistration />
      </>,
      Object.assign(options, {
        push: {
          requestPermission: async () => {
            // The report comes after the first read of the device list.
            await new Promise((resolve) => setTimeout(resolve, 50));
            options.devices = [device({ notifications: "off_on_device" })];
            return false;
          },
          isPermissionGranted: async () => false,
          getDeviceToken: async () => undefined,
          subscribeOpened: () => () => {},
        },
      }),
    );
    await screen.findByText("Open settings");
    expect(writes.map((call) => call.type)).toEqual([REGISTER_DEVICE_HANDLER]);
  });

  test("a first start with the system dialog open shows no card", async () => {
    mount(<NotificationHomeNotice />, {
      devices: [device({ notifications: "unknown" })],
      push: {
        requestPermission: async () => false,
        isPermissionGranted: async () => false,
        getDeviceToken: async () => undefined,
        subscribeOpened: () => () => {},
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByText("Open settings")).toBeNull();
  });

  test("allowed without ever having refused shows no green card", async () => {
    mount(<NotificationHomeNotice />, {
      devices: [device({ notifications: "on" })],
      push: {
        requestPermission: async () => true,
        isPermissionGranted: async () => true,
        getDeviceToken: async () => undefined,
        subscribeOpened: () => () => {},
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByText("Test alarm in 10 seconds")).toBeNull();
  });
});

describe("home notice, after the answer", () => {
  test("yes says it works in the place of the question", async () => {
    mount(<NotificationHomeNotice hasAlarms />, {
      devices: [device({ lastTest: { ...OPEN_QUESTION, at: "2026-12-17T13:00:00Z" } })],
    });
    await screen.findByText("Did it ring?");
    fireEvent.click(screen.getByTestId("notification-test-answer-rang"));
    await screen.findByTestId("notification-test-outcome-rang");
    expect(screen.queryByTestId("notification-test-outcome-help")).toBeNull();
    expect(screen.queryByText("Did it ring?")).toBeNull();
  });

  test("no sound stays with the way to the help, and can be put off", async () => {
    mount(<NotificationHomeNotice hasAlarms />, {
      devices: [device({ lastTest: { ...OPEN_QUESTION, at: "2026-12-17T13:30:00Z" } })],
    });
    fireEvent.click(await screen.findByTestId("notification-test-answer-silent"));
    await screen.findByTestId("notification-test-outcome-silent");
    screen.getByText("Switch sound on");
    fireEvent.click(screen.getByTestId("notification-test-outcome-dismiss"));
    expect(screen.queryByTestId("notification-test-outcome-silent")).toBeNull();
    expect(screen.queryByText("Did it ring?")).toBeNull();
  });

  test("the help for an answer given on the home screen opens without starting another test", async () => {
    const writes: Calls = [];
    mount(<SettingsScreen />, { writes, searchParams: { test: "nothing" } });
    await screen.findByTestId("notification-test-nothing");
    expect(writes).toEqual([]);
  });
});

describe("devices list and help", () => {
  test("a device with the answer outstanding is yellow and asks to open the app there", async () => {
    mount(<DevicesScreen />, {
      devices: [
        device({}),
        device({
          sessionId: "s-3",
          name: "iPad Air",
          current: false,
          lastTest: { ...OPEN_QUESTION, answerOpen: false },
        }),
      ],
    });
    const row = await screen.findByTestId("my-device-s-3");
    expect(row.textContent).toContain("Notifications allowed, test not confirmed");
    expect(row.textContent).toContain("Open the app there and say whether it arrived.");
    expect(row.textContent).not.toMatch(/alarm|rang/i);
  });

  test("an app with alarms asks whether it rang and names the last test an alarm", async () => {
    mount(<DevicesScreen hasAlarms />, {
      devices: [
        device({}),
        device({
          sessionId: "s-3",
          name: "iPad Air",
          current: false,
          lastTest: { ...OPEN_QUESTION, answerOpen: false },
        }),
        device({
          sessionId: "s-5",
          name: "Pixel",
          current: false,
          lastTest: { ...OPEN_QUESTION, answer: "rang", answerOpen: false },
        }),
      ],
    });
    const unconfirmed = await screen.findByTestId("my-device-s-3");
    expect(unconfirmed.textContent).toContain("Open the app there and say whether it rang.");
    const answered = await screen.findByTestId("my-device-s-5");
    expect(answered.textContent).toContain("Last test alarm");
  });

  test("an app without alarms never says alarm for a device with an answered test", async () => {
    mount(<DevicesScreen />, {
      devices: [
        device({}),
        device({
          sessionId: "s-5",
          name: "Pixel",
          current: false,
          lastTest: { ...OPEN_QUESTION, answer: "silent", answerOpen: false },
        }),
      ],
    });
    const row = await screen.findByTestId("my-device-s-5");
    expect(row.textContent).toContain("Last test notification");
    expect(row.textContent).not.toMatch(/alarm/i);
  });

  test("a browser says there are none, without a state", async () => {
    mount(<DevicesScreen />, {
      devices: [device({ sessionId: "s-4", name: "Chrome", kind: "browser", current: false })],
    });
    const row = await screen.findByTestId("my-device-s-4");
    expect(row.textContent).toContain("There are no notifications in the browser");
  });

  test("the switch is the one element with a state and a tap toggles once", async () => {
    const writes: Calls = [];
    mount(<SettingsScreen />, { writes });
    const toggle = await screen.findByTestId("notification-outage-push-switch");
    expect(screen.getAllByRole("switch")).toHaveLength(1);
    fireEvent.click(toggle);
    await waitFor(() => expect(writes).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(writes).toHaveLength(1);
  });
});

function HintProbe(): ReactElement {
  return <span data-testid="hint">{useNotificationsHint() ?? "none"}</span>;
}

describe("account hint", () => {
  test("counts the phones without notifications", async () => {
    mount(<HintProbe />, {
      devices: [device({ notifications: "off_on_device" })],
    });
    await waitFor(() =>
      expect(screen.getByTestId("hint").textContent).toBe("1 device without notifications"),
    );
  });
});

function mailDiffersInBeta(locked: boolean): ReturnType<typeof settings> {
  const base = settings([mine, { tenantId: "t-2", tenantName: "Beta" }]);
  return {
    ...base,
    categories: base.categories.map((category) => ({
      ...category,
      perTenant: category.perTenant.map((entry) =>
        entry.tenantId === "t-2"
          ? {
              ...entry,
              channels: entry.channels.map((channel) =>
                channel.channel === "email"
                  ? {
                      ...channel,
                      effective: "never" as const,
                      ...(locked && { teamDefault: "never" as never, locked }),
                    }
                  : channel,
              ),
            }
          : entry,
      ),
    })),
  };
}

function noticeSettings(): ReturnType<typeof settings> {
  const base = settings();
  const [category] = base.categories;
  if (category === undefined) throw new Error("category missing");
  return { ...base, categories: [{ ...category, kind: "notice" }] };
}

describe("own address that mails came back from", () => {
  test("names the administration it is about, and is silent otherwise", async () => {
    const base = settings([mine, { tenantId: "t-2", tenantName: "Beta" }]);
    const blockedInBeta = {
      ...base,
      categories: base.categories.map((category) => ({
        ...category,
        perTenant: category.perTenant.map((entry) => ({
          ...entry,
          emailBlocked: entry.tenantId === "t-2",
        })),
      })),
    };
    mount(<SettingsScreen />, { settings: blockedInBeta });
    const note = await screen.findByTestId("notification-mail-blocked-note");
    expect(note.textContent).toContain("Beta");
    cleanup();
    mount(<SettingsScreen />, { settings: base });
    await screen.findByTestId("notification-settings-page");
    expect(screen.queryByTestId("notification-mail-blocked-note")).toBeNull();
  });
});

describe("texts that only the app can promise", () => {
  test("the lock screen sentence is the app's own and absent without it", async () => {
    mount(
      <SettingsScreen
        hasAlarms={false}
        lockScreenNote="Nothing private shows on the lock screen."
      />,
      {
        settings: noticeSettings(),
      },
    );
    const note = await screen.findByTestId("notification-push-note");
    expect(note.textContent).toBe("Nothing private shows on the lock screen.");
    cleanup();
    mount(<SettingsScreen hasAlarms={false} />, { settings: noticeSettings() });
    await screen.findByTestId("notification-settings-page");
    expect(screen.queryByTestId("notification-push-note")).toBeNull();
  });

  test("without the alarms option the page says what it is for; with it, it does not", async () => {
    mount(<SettingsScreen hasAlarms={false} />, { settings: noticeSettings() });
    const intro = await screen.findByTestId("notification-scope-note");
    expect(intro.textContent).toBe(
      "In Pulse you always see everything. Here you choose, just for yourself, what else reaches you.",
    );
    cleanup();
    mount(<SettingsScreen />);
    await screen.findByTestId("notification-settings-page");
    expect(screen.queryByTestId("notification-scope-note")).toBeNull();
  });
});

describe("devices list wording", () => {
  test("names the way to switch on for both platforms (the same path), neutral without one", async () => {
    const off = { current: false, notifications: "off_on_device" as const };
    mount(<DevicesScreen />, {
      devices: [
        device({}),
        device({ sessionId: "s-5", name: "Galaxy", platform: "android", ...off }),
        device({ sessionId: "s-6", name: "iPad", platform: "ios", ...off }),
        device({ sessionId: "s-7", name: "Old", platform: null, ...off }),
      ],
    });
    const android = await screen.findByTestId("my-device-s-5");
    expect(android.textContent).toContain(
      "Switch on there: Settings, Apps, this app, Notifications",
    );
    expect(screen.getByTestId("my-device-s-6").textContent).toContain(
      "Switch on there: Settings, Apps, this app, Notifications",
    );
    expect(screen.getByTestId("my-device-s-7").textContent).toContain(
      "in the device settings under the notifications of this app",
    );
  });

  test("an app with alarms says so when the test was not confirmed", async () => {
    mount(<DevicesScreen hasAlarms />, {
      devices: [
        device({}),
        device({
          sessionId: "s-3",
          name: "iPad Air",
          current: false,
          lastTest: { ...OPEN_QUESTION, at: "2026-12-17T12:00:00Z", answerOpen: false },
        }),
      ],
    });
    const row = await screen.findByTestId("my-device-s-3");
    expect(row.textContent).toContain("Alarms allowed, test not confirmed");
  });
});

describe("test question", () => {
  const second = { sessionId: "s-2", name: "iPad Air", current: false };
  const third = { sessionId: "s-8", name: "Galaxy Tab", current: false };
  const own = { sessionId: "s-1", name: "iPhone 17", current: true };

  test("asks about this device and names the one other device", async () => {
    mount(<SettingsScreen />, {
      searchParams: { test: "1" },
      sendsInMs: -4000,
      goesTo: [own, second],
    });
    const question = await screen.findByTestId("notification-test-question");
    expect(question.textContent).toContain("Did your iPhone 17 ring?");
    expect(screen.getByTestId("notification-test-question-others").textContent).toBe(
      "The test alarm also went to your iPad Air. It asks you the same when you open the app there.",
    );
  });

  test("names several other devices in the plural", async () => {
    mount(<SettingsScreen />, {
      searchParams: { test: "1" },
      sendsInMs: -4000,
      goesTo: [own, second, third],
    });
    await screen.findByTestId("notification-test-question");
    expect(screen.getByTestId("notification-test-question-others").textContent).toBe(
      "The test alarm also went to your devices iPad Air and Galaxy Tab. They ask you the same when you open the app there.",
    );
  });

  test("offers help after nothing arrived only when the app brought a way to it", async () => {
    mount(<SettingsScreen onRequestHelp={() => {}} />, {
      searchParams: { test: "1" },
      sendsInMs: -4000,
    });
    fireEvent.click(await screen.findByText("Nothing arrived"));
    await screen.findByTestId("notification-test-nothing");
    screen.getByTestId("notification-test-help");
    cleanup();
    mount(<SettingsScreen />, { searchParams: { test: "1" }, sendsInMs: -4000 });
    fireEvent.click(await screen.findByText("Nothing arrived"));
    await screen.findByTestId("notification-test-nothing");
    expect(screen.queryByTestId("notification-test-help")).toBeNull();
  });
});

const DENIED_PUSH = {
  requestPermission: async () => false,
  isPermissionGranted: async () => false,
  getDeviceToken: async () => undefined,
  subscribeOpened: () => () => {},
};

describe("one word per app", () => {
  test.each([
    { hasAlarms: true, word: "alarm" },
    { hasAlarms: false, word: "notification" },
  ])("with hasAlarms $hasAlarms every mask says $word", async ({ hasAlarms }) => {
    const wrong = hasAlarms ? /notification/i : /alarm/i;
    const own = device({ notifications: "off_on_device" });

    mount(<SettingsScreen hasAlarms={hasAlarms} />);
    const row = await screen.findByTestId("notification-test-row");
    expect(row.textContent).toContain(hasAlarms ? "Test alarm" : "Send test notification");
    expect(row.textContent).not.toMatch(wrong);
    cleanup();

    mount(<DevicesScreen hasAlarms={hasAlarms} />, { devices: [own] });
    const devices = await screen.findByTestId("my-device-s-1");
    expect(devices.textContent).toContain(
      hasAlarms ? "Alarms switched off on the device" : "Notifications switched off on the device",
    );
    cleanup();

    mount(<NotificationHomeNotice hasAlarms={hasAlarms} />, { devices: [own], push: DENIED_PUSH });
    await screen.findByText("Open settings");
    screen.getByText(
      hasAlarms ? "This iPhone gets no alarms." : "This iPhone gets no notifications.",
    );
    cleanup();
  });
});
