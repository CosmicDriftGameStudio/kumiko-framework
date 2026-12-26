import { afterEach, describe, expect, setSystemTime, test } from "bun:test";
import type { SettingsChannelState } from "@cosmicdrift/kumiko-types/notification-settings";
import { type ReactElement, useState } from "react";
import type { NavTarget } from "../../app/nav.tsx";
import { createMockDispatcher } from "../../testing.ts";
import { cleanup, fireEvent, screen, waitFor } from "../../web/__tests__/test-utils.tsx";
import type { NativeSystemControls } from "../system-controls.ts";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

mockSafeAreaContext({ top: 0, left: 0, right: 0, bottom: 0 });

await import("../test-setup/react-native-web-alias.ts");
const { renderNative } = await import("./native-test-utils.tsx");
const { AccountContext } = await import("../account-context.ts");
const { NativeToastHost } = await import("../toast.tsx");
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
  "delivery.alarmState.emailTitle": "Alarms reach you by email",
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
const beta = { tenantId: "t-2", tenantName: "Beta" };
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
    pushStartsOn: undefined as string | undefined,
    audienceNoteKey: undefined as string | undefined,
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

function otherDevice(over: Partial<Row>): Row {
  return device({ current: false, ...over });
}

type Settings = ReturnType<typeof settings>;
type Entry = Settings["categories"][number]["perTenant"][number];

function mapEntries(base: Settings, change: (entry: Entry) => Entry): Settings {
  return {
    ...base,
    categories: base.categories.map((category) => ({
      ...category,
      perTenant: category.perTenant.map(change),
    })),
  };
}

function mapEmail(
  base: Settings,
  change: (channel: SettingsChannelState, tenantId: string) => SettingsChannelState,
): Settings {
  return mapEntries(base, (entry) => ({
    ...entry,
    channels: entry.channels.map((channel) =>
      channel.channel === "email" ? change(channel, entry.tenantId) : channel,
    ),
  }));
}

type Push = NonNullable<NativeSystemControls["push"]>;

/** `allowed` answers both the system dialog and the later permission check. */
function pushStub(allowed: boolean, over: Partial<Push> = {}): Push {
  return {
    requestPermission: async () => allowed,
    isPermissionGranted: async () => allowed,
    getDeviceToken: async () => undefined,
    subscribeOpened: () => () => {},
    ...over,
  };
}

type Calls = { type: string; payload: unknown }[];

type MountOptions = {
  settings?: Settings;
  devices?: readonly Row[];
  writes?: Calls;
  navigations?: NavTarget[];
  push?: Push;
  searchParams?: Record<string, string>;
  failAnswer?: boolean;
  goesTo?: readonly { sessionId: string; name: string; current: boolean }[];
  /** Negative: the planned send lies in the past, so the question comes up at once. */
  sendsInMs?: number;
  /** Read at call time: a write waits for it before it answers. */
  holdWrites?: Promise<void> | undefined;
};

const notSent = (sessionId: string, name: string, kind: string, reason: string) => ({
  sessionId,
  name,
  kind,
  current: false,
  reason,
});

/** `options` is read at call time, so a test can change the device list after mounting. */
function mount(node: ReactElement, options: MountOptions = {}): void {
  const dispatcher = createMockDispatcher({
    query: (type) => {
      if (type === "channel-push:query:my-devices") {
        const rows = options.devices ?? [];
        return { isSuccess: true, data: { rows, nextCursor: null, administrationCount: 1 } };
      }
      return { isSuccess: true, data: options.settings ?? settings() };
    },
    write: async (type, payload) => {
      options.writes?.push({ type, payload });
      await options.holdWrites;
      if (type === "channel-push:write:answer-test" && options.failAnswer === true) {
        const error = { code: "unprocessable", httpStatus: 422, i18nKey: "", message: "Not now" };
        return { isSuccess: false, error };
      }
      if (type === "channel-push:write:send-test") {
        const goesTo = options.goesTo ?? [{ sessionId: "s-1", name: "iPhone 17", current: true }];
        return {
          isSuccess: true,
          data: {
            sendsAt: new Date(Date.now() + (options.sendsInMs ?? 10_000)).toISOString(),
            delaySeconds: 10,
            goesTo: goesTo.map((target) => ({ ...target, kind: "phone_or_tablet" })),
            notSent: [
              notSent("s-2", "iPad Air", "phone_or_tablet", "permission_off"),
              notSent("s-3", "Chrome", "browser", "browser"),
            ],
          },
        };
      }
      return { isSuccess: true, data: { results: [{ ...mine, status: "written" }] } };
    },
  });
  renderNative(<NativeToastHost>{node}</NativeToastHost>, {
    nav: {
      navigate: (target) => {
        options.navigations?.push(target);
      },
      searchParams: options.searchParams ?? {},
    },
    controls: { push: options.push },
    dispatcher,
    translations: { en: featureTexts },
  });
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

const byId = (testId: string) => screen.getByTestId(testId);
const gone = (testId: string) => expect(screen.queryByTestId(testId)).toBeNull();
const textOf = async (testId: string) => (await screen.findByTestId(testId)).textContent;
const click = async (testId: string) => fireEvent.click(await screen.findByTestId(testId));
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const written = (writes: Calls) => waitFor(() => expect(writes).toHaveLength(1));

async function openMailChoice(): Promise<void> {
  await click("notification-outage-email");
  await screen.findByTestId("notification-mail-choice");
}

function noticeSettings(): Settings {
  const base = settings();
  const [category] = base.categories;
  if (category === undefined) throw new Error("category missing");
  return { ...base, categories: [{ ...category, kind: "notice" }] };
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
    expect(await textOf("notification-quiet-hours-note")).toContain("Asia/Tokyo");
    fireEvent.click(byId("notification-quiet-hours-switch"));
    const payload = { enabled: true, from: "22:00", to: "07:00" };
    await waitFor(() =>
      expect(writes).toEqual([{ type: "delivery:write:set-quiet-hours", payload }]),
    );
  });

  test("a push switch writes the category for the current administration and offers undo", async () => {
    const writes: Calls = [];
    mount(<SettingsScreen />, { writes });
    await click("notification-outage-push-switch");
    await written(writes);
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

  test("the switch is locked until undo has written the old choice back", async () => {
    const options: MountOptions = {};
    mount(<SettingsScreen />, options);
    const locked = () =>
      screen.getByRole("switch", { name: "outage.label" }).hasAttribute("disabled");
    await click("notification-outage-push-switch");
    const undo = await screen.findByText("Undo");
    await waitFor(() => expect(locked()).toBe(false));

    const restored = Promise.withResolvers<void>();
    options.holdWrites = restored.promise;
    fireEvent.click(undo);
    await waitFor(() => expect(locked()).toBe(true));
    restored.resolve();
    await waitFor(() => expect(locked()).toBe(false));
  });

  test("with two administrations it writes for all and says so", async () => {
    const writes: Calls = [];
    mount(<SettingsScreen />, { writes, settings: settings([mine, beta]) });
    await screen.findByText(
      "Applies to both administrations; you set them one by one on the computer.",
    );
    fireEvent.click(byId("notification-outage-push-switch"));
    await written(writes);
    expect(writes[0]?.payload).toMatchObject({ scope: "all-memberships" });
  });

  test("a category received in only one of two administrations is written only there", async () => {
    const writes: Calls = [];
    const base = settings([mine, beta]);
    const onlyAlpha = {
      ...base,
      categories: base.categories.map((category) => ({
        ...category,
        perTenant: category.perTenant.filter((entry) => entry.tenantId === "t-1"),
      })),
    };
    mount(<SettingsScreen />, { writes, settings: onlyAlpha });
    await click("notification-outage-push-switch");
    await written(writes);
    expect(writes[0]?.payload).toMatchObject({ scope: "all-memberships", tenantIds: ["t-1"] });
  });

  test("with no category left a calm sentence stands, and a blocked address is still named", async () => {
    const base = settings([mine, beta]);
    mount(<SettingsScreen hasAlarms={false} />, {
      settings: { ...base, categories: [], emailBlockedTenantIds: ["t-2"] } as never,
    });
    await screen.findByText("There is nothing for you to set here right now.");
    expect(await textOf("notification-mail-blocked-note")).toContain("Beta");
    expect(screen.queryByText(/Here you choose, just for yourself/)).toBeNull();
  });

  test("the devices row names how many phones are without alerts", async () => {
    const off = otherDevice({ sessionId: "s-2", notifications: "off_on_device" });
    mount(<SettingsScreen />, { devices: [device({}), off] });
    await screen.findByText("1 of 2 without alarms");
  });

  test("an app with alarms says per topic whether it rings, an app without does not", async () => {
    mount(<SettingsScreen />);
    expect(await textOf("notification-outage-push")).toContain("With sound. outage.hint");
    cleanup();
    mount(<SettingsScreen />, { settings: settings([mine], "immediate", false) });
    expect(await textOf("notification-outage-push")).toContain("Quiet. outage.hint");
    cleanup();
    mount(<SettingsScreen hasAlarms={false} />, { settings: noticeSettings() });
    const plain = (await textOf("notification-outage-push")) ?? "";
    expect(plain).toContain("outage.hint");
    expect(plain).not.toMatch(/With sound|Quiet/);
  });

  test("the mail row opens the choice page with the three options", async () => {
    mount(<SettingsScreen />);
    await openMailChoice();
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
): Settings {
  const base = mapEmail(settings([...tenants]), (channel, tenantId) =>
    collecting.includes(tenantId)
      ? { ...channel, own: "collected", effective: "collected" }
      : channel,
  );
  const perTenant = (value: string) =>
    Object.fromEntries(tenants.map((tenant) => [tenant.tenantId, value]));
  return {
    ...base,
    categories: base.categories.map((category) => ({
      ...category,
      collectedChannels: possible ? ["email"] : [],
    })),
    collectedMail: {
      hours: [9, 15],
      lastAtByTenant: perTenant("2026-12-18T08:00:00Z"),
      nextAtByTenant,
      timeZoneByTenant: perTenant("Europe/Berlin"),
    },
  };
}

describe("collected mail", () => {
  const noon = "2026-12-18T10:00:00Z";
  const nextAtEleven = { "t-1": "2026-12-18T11:00:00Z" };

  test("is one more option in the mail choice, with the times in the hint", async () => {
    mount(<SettingsScreen />, { settings: collectedSettings([mine], {}, []) });
    await openMailChoice();
    screen.getByText("Collected");
    screen.getByText("Everything new comes in one email at 9:00 AM and 3:00 PM.");
    const labels = ["Right away", "Only if unread", "Collected", "Never"].map((label) =>
      screen.queryByText(label),
    );
    expect(labels.filter((label) => label !== null)).toHaveLength(4);
  });

  test("is not offered where the category does not allow it", async () => {
    mount(<SettingsScreen />, { settings: collectedSettings([mine], {}, [], false) });
    await openMailChoice();
    expect(screen.queryByText("Collected")).toBeNull();
  });

  test("picking it writes the email channel with mode collected", async () => {
    const writes: Calls = [];
    mount(<SettingsScreen />, { writes, settings: collectedSettings([mine], {}, []) });
    await click("notification-outage-email");
    fireEvent.click(await screen.findByText("Collected"));
    await written(writes);
    expect(writes[0]?.payload).toMatchObject({ channel: "email", mode: "collected" });
  });

  test("the overview row names the chosen kind", async () => {
    mount(<SettingsScreen />, { settings: collectedSettings([mine], nextAtEleven, ["t-1"]) });
    expect(await textOf("notification-outage-email")).toContain("Collected");
  });

  test("the page names the next collected email only while the kind is chosen", async () => {
    setSystemTime(new Date(noon));
    mount(<SettingsScreen />, { settings: collectedSettings([mine], nextAtEleven, ["t-1"]) });
    expect(await textOf("notification-collected-next")).toContain("Next collected email:");
    expect(await textOf("notification-collected-last")).toMatch(
      /^Last collected email: today, 9:00\sAM$/,
    );
    cleanup();
    mount(<SettingsScreen />, { settings: collectedSettings([mine], nextAtEleven, []) });
    await screen.findByTestId("notification-settings-page");
    gone("notification-collected-next");
    gone("notification-collected-last");
  });

  test("the notes stand directly under the collected row, once, not under the other rows", async () => {
    setSystemTime(new Date(noon));
    const base = collectedSettings([mine], nextAtEleven, ["t-1"]);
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
    const gamma = { tenantId: "t-3", tenantName: "Gamma" };
    const next = {
      "t-1": "2026-12-19T11:00:00Z",
      "t-2": "2026-12-18T11:00:00Z",
      "t-3": "2026-12-18T10:30:00Z",
    };
    mount(<SettingsScreen />, {
      settings: collectedSettings([mine, beta, gamma], next, ["t-1", "t-2"]),
    });
    const both = await textOf("notification-collected-next");
    cleanup();
    mount(<SettingsScreen />, {
      settings: collectedSettings([beta], { "t-2": next["t-2"] }, ["t-2"]),
    });
    expect(both).toBe(await textOf("notification-collected-next"));
  });

  test("under a fixed default of immediate it is locked", async () => {
    const fixed = mapEmail(collectedSettings([mine], {}, []), (channel) => ({
      ...channel,
      effective: "immediate",
      teamDefault: "immediate",
      locked: true,
    }));
    const writes: Calls = [];
    mount(<SettingsScreen />, { writes, settings: fixed });
    await click("notification-outage-email");
    fireEvent.click(await screen.findByText("Collected"));
    fireEvent.click(screen.getByText("Never"));
    await pause(0);
    expect(writes).toHaveLength(0);
  });
});

function mailDiffersInBeta(locked: boolean): Settings {
  return mapEmail(settings([mine, beta]), (channel, tenantId) =>
    tenantId === "t-2"
      ? { ...channel, effective: "never", ...(locked && { teamDefault: "never", locked }) }
      : channel,
  );
}

describe("mail choice page head", () => {
  test("says why no option is ticked and for whom the choice counts", async () => {
    mount(<SettingsScreen />, { settings: mailDiffersInBeta(false) });
    await click("notification-outage-email");
    screen.getByText("Applies right now");
    expect(await textOf("notification-mail-now-t-1")).toContain("Alpha");
    screen.getByText("By email, for all administrations");
    gone("notification-mail-fixed");
  });

  test("adds that fixed values stay when an administration has one", async () => {
    mount(<SettingsScreen />, { settings: mailDiffersInBeta(true) });
    await click("notification-outage-email");
    expect(await textOf("notification-mail-fixed")).toBe(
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
    expect(byId("notification-test-skipped-s-2").textContent).toContain(
      "Alarms switched off on the device",
    );
    byId("notification-test-goes-s-1");
    gone("notification-test-skipped-s-3");
  });
});

describe("my devices", () => {
  test("the own device comes first without a sign-out, others offer one", async () => {
    const ipad = { sessionId: "s-2", name: "iPad Air", notifications: "off_on_device" as const };
    mount(<DevicesScreen />, { devices: [otherDevice(ipad), device({})] });
    expect(await textOf("my-device-s-1")).not.toContain("Sign out");
    expect(byId("my-device-s-2").textContent).toContain("Sign out");
  });
});

describe("home notice", () => {
  test("a refused permission shows the red card with the way to the settings", async () => {
    const devices = [device({ notifications: "off_on_device" })];
    mount(<NotificationHomeNotice />, { devices, push: pushStub(false) });
    await screen.findByText("Open settings");
  });

  test("an open question from another device is asked on this one", async () => {
    const lastTest = { ...OPEN_QUESTION, at: "2026-12-17T10:00:00Z" };
    mount(<NotificationHomeNotice />, { devices: [device({ lastTest })] });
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

const homeWithRegistration = (
  <>
    <NotificationHomeNotice />
    <NativePushRegistration />
  </>
);

describe("home notice, question and permission", () => {
  test("a failing permission check neither throws nor keeps the device list from reloading", async () => {
    const options: MountOptions = { devices: [] };
    options.push = pushStub(true, {
      isPermissionGranted: async () => {
        await pause(50);
        options.devices = [device({ lastTest: { ...OPEN_QUESTION, at: "2026-12-17T09:00:00Z" } })];
        throw new Error("binding failed");
      },
    });
    mount(<NotificationHomeNotice />, options);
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
      expect(await textOf(`notification-test-answer-${answer}`)).not.toMatch(/^[A-Za-z]/);
    }
    expect(byId("notification-test-outcome-silent").textContent).not.toMatch(/^[A-Za-z]/);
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
    fireEvent.click(byId("redraw"));
    fireEvent.click(byId("redraw"));
    screen.getByText("Yes");
    fireEvent.click(screen.getByText("Yes"));
    await written(writes);
    await screen.findByText("Not now");
    screen.getByText("Yes");
  });

  test("a later test from another device is asked again after the first one was answered", async () => {
    const later = { ...OPEN_QUESTION, at: "2026-12-17T12:30:00Z" };
    const first = { ...OPEN_QUESTION, at: "2026-12-17T12:00:00Z" };
    const options: MountOptions = {
      writes: [],
      devices: [device({ lastTest: first })],
      push: pushStub(true),
    };
    mount(homeWithRegistration, options);
    fireEvent.click(await screen.findByText("Yes"));
    await waitFor(() => expect(screen.queryByText("Yes")).toBeNull());
    options.devices = [device({ lastTest: later })];
    fireEvent(document, new Event("visibilitychange"));
    await screen.findByText("Yes");
  });

  test("the red card comes as soon as this device reported itself as off", async () => {
    const writes: Calls = [];
    const options: MountOptions = { writes, devices: [device({ notifications: "unknown" })] };
    options.push = pushStub(false, {
      requestPermission: async () => {
        // The report comes after the first read of the device list.
        await pause(50);
        options.devices = [device({ notifications: "off_on_device" })];
        return false;
      },
    });
    mount(homeWithRegistration, options);
    await screen.findByText("Open settings");
    expect(writes.map((call) => call.type)).toEqual([REGISTER_DEVICE_HANDLER]);
  });

  test("a first start with the system dialog open shows no card", async () => {
    const devices = [device({ notifications: "unknown" })];
    mount(<NotificationHomeNotice />, { devices, push: pushStub(false) });
    await pause(50);
    expect(screen.queryByText("Open settings")).toBeNull();
  });

  test("allowed without ever having refused shows no green card", async () => {
    const devices = [device({ notifications: "on" })];
    mount(<NotificationHomeNotice />, { devices, push: pushStub(true) });
    await pause(50);
    expect(screen.queryByText("Test alarm in 10 seconds")).toBeNull();
  });
});

describe("home notice, after the answer", () => {
  const askedAt = (at: string) => [device({ lastTest: { ...OPEN_QUESTION, at } })];

  test("yes says it works in the place of the question", async () => {
    mount(<NotificationHomeNotice hasAlarms />, { devices: askedAt("2026-12-17T13:00:00Z") });
    await screen.findByText("Did it ring?");
    fireEvent.click(byId("notification-test-answer-rang"));
    await screen.findByTestId("notification-test-outcome-rang");
    gone("notification-test-outcome-help");
    expect(screen.queryByText("Did it ring?")).toBeNull();
  });

  test("no sound stays with the way to the help, and can be put off", async () => {
    mount(<NotificationHomeNotice hasAlarms />, { devices: askedAt("2026-12-17T13:30:00Z") });
    await click("notification-test-answer-silent");
    await screen.findByTestId("notification-test-outcome-silent");
    screen.getByText("Switch sound on");
    fireEvent.click(byId("notification-test-outcome-dismiss"));
    gone("notification-test-outcome-silent");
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
  const unconfirmedIpad = otherDevice({
    sessionId: "s-3",
    name: "iPad Air",
    lastTest: { ...OPEN_QUESTION, answerOpen: false },
  });
  const answeredPixel = (answer: "rang" | "silent") =>
    otherDevice({
      sessionId: "s-5",
      name: "Pixel",
      lastTest: { ...OPEN_QUESTION, answer, answerOpen: false },
    });

  test("a device with the answer outstanding is yellow and asks to open the app there", async () => {
    mount(<DevicesScreen />, { devices: [device({}), unconfirmedIpad] });
    const row = await screen.findByTestId("my-device-s-3");
    expect(row.textContent).toContain("Notifications allowed, test not confirmed");
    expect(row.textContent).toContain("Open the app there and say whether it arrived.");
    expect(row.textContent).not.toMatch(/alarm|rang/i);
  });

  test("an app with alarms asks whether it rang and names the last test an alarm", async () => {
    mount(<DevicesScreen hasAlarms />, {
      devices: [device({}), unconfirmedIpad, answeredPixel("rang")],
    });
    expect(await textOf("my-device-s-3")).toContain("Open the app there and say whether it rang.");
    expect(await textOf("my-device-s-5")).toContain("Last test alarm");
  });

  test("an app without alarms never says alarm for a device with an answered test", async () => {
    mount(<DevicesScreen />, { devices: [device({}), answeredPixel("silent")] });
    const row = await screen.findByTestId("my-device-s-5");
    expect(row.textContent).toContain("Last test notification");
    expect(row.textContent).not.toMatch(/alarm/i);
  });

  test("a browser says there are none, without a state", async () => {
    const browser = otherDevice({ sessionId: "s-4", name: "Chrome", kind: "browser" });
    mount(<DevicesScreen />, { devices: [browser] });
    expect(await textOf("my-device-s-4")).toContain("There are no notifications in the browser");
  });

  test("the switch is the one element with a state and a tap toggles once", async () => {
    const writes: Calls = [];
    mount(<SettingsScreen />, { writes });
    const toggle = await screen.findByTestId("notification-outage-push-switch");
    expect(screen.getAllByRole("switch")).toHaveLength(1);
    fireEvent.click(toggle);
    await written(writes);
    await pause(50);
    expect(writes).toHaveLength(1);
  });
});

function HintProbe(): ReactElement {
  return <span data-testid="hint">{useNotificationsHint() ?? "none"}</span>;
}

describe("account hint", () => {
  test("counts the phones without notifications", async () => {
    mount(<HintProbe />, { devices: [device({ notifications: "off_on_device" })] });
    await waitFor(() => expect(byId("hint").textContent).toBe("1 device without notifications"));
  });
});

describe("own address that mails came back from", () => {
  test("names the administration it is about, and is silent otherwise", async () => {
    const base = settings([mine, beta]);
    const blockedInBeta = mapEntries(base, (entry) => ({
      ...entry,
      emailBlocked: entry.tenantId === "t-2",
    }));
    mount(<SettingsScreen />, { settings: blockedInBeta });
    expect(await textOf("notification-mail-blocked-note")).toContain("Beta");
    cleanup();
    mount(<SettingsScreen />, { settings: base });
    await screen.findByTestId("notification-settings-page");
    gone("notification-mail-blocked-note");
  });
});

describe("texts that only the app can promise", () => {
  test("the lock screen sentence is the app's own and absent without it", async () => {
    const note = "Nothing private shows on the lock screen.";
    mount(<SettingsScreen hasAlarms={false} lockScreenNote={note} />, {
      settings: noticeSettings(),
    });
    expect(await textOf("notification-push-note")).toBe(note);
    cleanup();
    mount(<SettingsScreen hasAlarms={false} />, { settings: noticeSettings() });
    await screen.findByTestId("notification-settings-page");
    gone("notification-push-note");
  });

  test("without the alarms option the page says what it is for; with it, it does not", async () => {
    mount(<SettingsScreen hasAlarms={false} />, { settings: noticeSettings() });
    expect(await textOf("notification-scope-note")).toBe(
      "In Pulse you always see everything. Here you choose, just for yourself, what else reaches you.",
    );
    cleanup();
    mount(<SettingsScreen />);
    await screen.findByTestId("notification-settings-page");
    gone("notification-scope-note");
  });
});

describe("devices list wording", () => {
  test("names the way to switch on for both platforms (the same path), neutral without one", async () => {
    const off = (sessionId: string, name: string, platform: Row["platform"]) =>
      otherDevice({ sessionId, name, platform, notifications: "off_on_device" });
    mount(<DevicesScreen />, {
      devices: [
        device({}),
        off("s-5", "Galaxy", "android"),
        off("s-6", "iPad", "ios"),
        off("s-7", "Old", null),
      ],
    });
    const path = "Switch on there: Settings, Apps, this app, Notifications";
    expect(await textOf("my-device-s-5")).toContain(path);
    expect(byId("my-device-s-6").textContent).toContain(path);
    expect(byId("my-device-s-7").textContent).toContain(
      "in the device settings under the notifications of this app",
    );
  });

  test("an app with alarms says so when the test was not confirmed", async () => {
    const lastTest = { ...OPEN_QUESTION, at: "2026-12-17T12:00:00Z", answerOpen: false };
    const ipad = otherDevice({ sessionId: "s-3", name: "iPad Air", lastTest });
    mount(<DevicesScreen hasAlarms />, { devices: [device({}), ipad] });
    expect(await textOf("my-device-s-3")).toContain("Alarms allowed, test not confirmed");
  });
});

describe("test question", () => {
  const second = { sessionId: "s-2", name: "iPad Air", current: false };
  const third = { sessionId: "s-8", name: "Galaxy Tab", current: false };
  const own = { sessionId: "s-1", name: "iPhone 17", current: true };
  const sentAlready = { searchParams: { test: "1" }, sendsInMs: -4000 };

  test("asks about this device and names the one other device", async () => {
    mount(<SettingsScreen />, { ...sentAlready, goesTo: [own, second] });
    expect(await textOf("notification-test-question")).toContain("Did your iPhone 17 ring?");
    expect(byId("notification-test-question-others").textContent).toBe(
      "The test alarm also went to your iPad Air. It asks you the same when you open the app there.",
    );
  });

  test("names several other devices in the plural", async () => {
    mount(<SettingsScreen />, { ...sentAlready, goesTo: [own, second, third] });
    await screen.findByTestId("notification-test-question");
    expect(byId("notification-test-question-others").textContent).toBe(
      "The test alarm also went to your devices iPad Air and Galaxy Tab. They ask you the same when you open the app there.",
    );
  });

  test("offers help after nothing arrived only when the app brought a way to it", async () => {
    mount(<SettingsScreen onRequestHelp={() => {}} />, sentAlready);
    fireEvent.click(await screen.findByText("Nothing arrived"));
    await screen.findByTestId("notification-test-nothing");
    byId("notification-test-help");
    cleanup();
    mount(<SettingsScreen />, sentAlready);
    fireEvent.click(await screen.findByText("Nothing arrived"));
    await screen.findByTestId("notification-test-nothing");
    gone("notification-test-help");
  });
});

describe("one word per app", () => {
  test.each<[boolean, string, RegExp, string, string, string]>([
    [
      true,
      "alarm",
      /notification/i,
      "Test alarm",
      "Alarms switched off on the device",
      "This iPhone gets no alarms.",
    ],
    [
      false,
      "notification",
      /alarm/i,
      "Send test notification",
      "Notifications switched off on the device",
      "This iPhone gets no notifications.",
    ],
  ])("with hasAlarms %s every mask says %s", async (hasAlarms, _word, wrong, button, off, home) => {
    const own = device({ notifications: "off_on_device" });

    mount(<SettingsScreen hasAlarms={hasAlarms} />);
    const row = await screen.findByTestId("notification-test-row");
    expect(row.textContent).toContain(button);
    expect(row.textContent).not.toMatch(wrong);
    cleanup();

    mount(<DevicesScreen hasAlarms={hasAlarms} />, { devices: [own] });
    expect(await textOf("my-device-s-1")).toContain(off);
    cleanup();

    mount(<NotificationHomeNotice hasAlarms={hasAlarms} />, {
      devices: [own],
      push: pushStub(false),
    });
    await screen.findByText("Open settings");
    screen.getByText(home);
    cleanup();
  });
});

describe("phone state at the top of the settings", () => {
  const before = new Date("2027-01-19T12:00:00Z");
  const after = new Date("2027-01-20T12:00:00Z");
  const announced = (): Settings => ({ ...settings(), pushStartsOn: "2027-01-20" });

  test("before the start date it names the date and shows no phone switch or test", async () => {
    setSystemTime(before);
    mount(<SettingsScreen />, { settings: announced(), devices: [device({})] });
    await screen.findByText("Alarms reach you by email");
    screen.getByText(/from January 20\. This phone is already signed up\./);
    gone("notification-outage-push-switch");
    gone("notification-test-row");
  });

  test("someone who gets the alarms reads the address they go to, not who else gets them", async () => {
    setSystemTime(before);
    const account = {
      user: { id: "u-1", roles: [], email: "alex@company.example" },
      workspaceChoice: undefined,
      entries: [],
      onSignOut: () => {},
    };
    mount(
      <AccountContext value={account}>
        <SettingsScreen />
      </AccountContext>,
      { settings: { ...announced(), audienceNoteKey: "app.audience" }, devices: [device({})] },
    );
    await screen.findByText(/They go to alex@\u200b?company\.example at once\./);
    gone("notification-audience-note");
  });

  test("from the start date on the hint is gone and the signed-in phone is ready", async () => {
    setSystemTime(after);
    mount(<SettingsScreen />, { settings: announced(), devices: [device({})] });
    await screen.findByText("This phone is ready");
    expect(screen.queryByText(/January 20/)).toBeNull();
    byId("notification-outage-push-switch");
    byId("notification-test-row");
  });

  test("a phone that is not signed up offers to sign it up and registers it", async () => {
    const writes: Calls = [];
    const push = pushStub(true, {
      getDeviceToken: async () => ({ platform: "ios", token: "token-1" }),
    });
    mount(<SettingsScreen />, { writes, devices: [], push });
    await screen.findByText("This phone stays silent");
    fireEvent.click(screen.getByText("Sign up this phone"));
    await written(writes);
    expect(writes[0]).toEqual({
      type: REGISTER_DEVICE_HANDLER,
      payload: { platform: "ios", token: "token-1", permission: "granted" },
    });
  });

  test("notifications switched off on the phone lead to the system settings", async () => {
    mount(<SettingsScreen />, { devices: [device({ notifications: "off_on_device" })] });
    await screen.findByText("Notifications from Pulse are off on this phone.");
    screen.getByText("Open settings");
  });

  test("switched-off alarms are named and can be switched on with one button", async () => {
    const writes: Calls = [];
    mount(<SettingsScreen />, {
      writes,
      settings: settings([mine], "never"),
      devices: [device({})],
    });
    await screen.findByText("You switched the alarms off.");
    fireEvent.click(screen.getByText("Switch alarms on"));
    await written(writes);
  });
});
