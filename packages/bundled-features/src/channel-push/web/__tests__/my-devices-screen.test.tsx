import { describe, expect, test } from "bun:test";
import {
  createStaticLocaleResolver,
  DispatcherProvider,
  LiveEventsProvider,
  LocaleProvider,
  PrimitivesProvider,
  translationsByLocaleFromKeys,
} from "@cosmicdrift/kumiko-renderer";
import { createMockDispatcher } from "@cosmicdrift/kumiko-renderer/testing";
import { defaultPrimitives, ToastProvider } from "@cosmicdrift/kumiko-renderer/web";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { PushDeviceHandlers } from "../../constants.ts";
import { channelPushClient } from "../client-plugin.tsx";
import { MY_DEVICES_SCREEN_ID } from "../constants.ts";
import { DeviceSummary } from "../device-summary.tsx";
import { MY_DEVICES_I18N } from "../devices-i18n.ts";
import { MyDevicesScreen } from "../my-devices-screen.tsx";

type Row = Record<string, unknown>;

const now = Temporal.Now.instant();
const longAgo = now.subtract({ hours: 24 * 40 }).toString();

function row(overrides: Row): Row {
  return {
    sessionId: "s-x",
    name: "Device",
    kind: "phone_or_tablet",
    current: false,
    signedInAt: longAgo,
    lastActiveAt: longAgo,
    notifications: "on",
    lastTest: null,
    ...overrides,
  };
}

const own = row({
  sessionId: "s-own",
  name: "Laptop",
  kind: "browser",
  current: true,
  notifications: "not_available",
  lastActiveAt: now.toString(),
});
const fresh = row({ sessionId: "s-new", name: "iPhone 15", signedInAt: now.toString() });
const tablet = row({
  sessionId: "s-tab",
  name: "Galaxy Tab A9",
  notifications: "off_on_device",
  platform: "android",
});

function mount(
  rows: readonly Row[],
  administrationCount: number,
  writes: { type: string; payload: unknown }[] = [],
  ui: ReactNode = <MyDevicesScreen />,
) {
  const dispatcher = createMockDispatcher({
    query: () => ({ isSuccess: true, data: { rows, administrationCount } }),
    write: (type, payload) => {
      writes.push({ type, payload });
      return { isSuccess: true, data: { signedOut: 2 } };
    },
  });
  return render(
    <LocaleProvider
      resolver={createStaticLocaleResolver()}
      fallbackBundles={[translationsByLocaleFromKeys(MY_DEVICES_I18N)]}
    >
      <PrimitivesProvider value={defaultPrimitives}>
        <DispatcherProvider dispatcher={dispatcher}>
          <LiveEventsProvider value={() => () => {}}>
            <ToastProvider>{ui}</ToastProvider>
          </LiveEventsProvider>
        </DispatcherProvider>
      </PrimitivesProvider>
    </LocaleProvider>,
  );
}

function rowOf(name: string): HTMLElement {
  const item = screen.getByText(name).closest("li");
  if (item === null) throw new Error(`no row for ${name}`);
  return item;
}

describe("my devices screen", () => {
  test("a device that signed in today is marked new and says what to do if it was not the person", async () => {
    mount([own, fresh, tablet], 2);
    await screen.findByText("iPhone 15");
    expect(screen.getAllByText("New today")).toHaveLength(1);
    within(rowOf("iPhone 15")).getByText(/change your password/);
    expect(within(rowOf("Galaxy Tab A9")).queryByText("New today")).toBeNull();
  });

  test("the own device has no sign-out button and is not marked new", async () => {
    mount([{ ...own, signedInAt: now.toString() }, tablet], 1);
    await screen.findByText("Laptop");
    expect(within(rowOf("Laptop")).queryByRole("button")).toBeNull();
    expect(screen.queryByText("New today")).toBeNull();
    within(rowOf("Galaxy Tab A9")).getByRole("button", { name: "Sign out" });
  });

  test("notification states are named: browser, off on the device with instruction, on", async () => {
    mount([own, tablet, fresh], 1);
    await screen.findByText("Laptop");
    within(rowOf("Laptop")).getByText("Only in the app itself");
    within(rowOf("Galaxy Tab A9")).getByText("Off on the device");
    within(rowOf("Galaxy Tab A9")).getByText(/Settings, Apps, this app, Notifications/);
    within(rowOf("iPhone 15")).getByText("On");
  });

  test("the sentence about administrations appears only with more than one", async () => {
    const single = mount([own], 1);
    await screen.findByText("Laptop");
    expect(single.container.textContent).not.toContain("administration");
    single.unmount();
    mount([own], 2);
    await screen.findByText("Laptop");
    expect(document.body.textContent).toContain("both administrations");
  });

  test("signing out asks first, then signs out that device and confirms by name", async () => {
    const writes: { type: string; payload: unknown }[] = [];
    mount([own, tablet], 1, writes);
    await screen.findByText("Galaxy Tab A9");
    fireEvent.click(within(rowOf("Galaxy Tab A9")).getByRole("button", { name: "Sign out" }));
    expect(writes).toEqual([]);
    const dialog = await screen.findByRole("dialog");
    within(dialog).getByText("Sign out Galaxy Tab A9?");
    fireEvent.click(within(dialog).getByRole("button", { name: "Sign out" }));
    await waitFor(() =>
      expect(writes).toEqual([
        { type: PushDeviceHandlers.signOutDevice, payload: { sessionId: "s-tab" } },
      ]),
    );
    await screen.findByText("Galaxy Tab A9 is signed out.");
  });

  test("cancelling the confirmation signs nothing out", async () => {
    const writes: { type: string; payload: unknown }[] = [];
    mount([own, tablet], 1, writes);
    await screen.findByText("Galaxy Tab A9");
    fireEvent.click(within(rowOf("Galaxy Tab A9")).getByRole("button", { name: "Sign out" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(writes).toEqual([]);
  });

  test("sign out all other devices says you stay signed in here and reports the count", async () => {
    const writes: { type: string; payload: unknown }[] = [];
    mount([own, tablet, fresh], 1, writes);
    await screen.findByText(/You stay signed in here/);
    fireEvent.click(screen.getByRole("button", { name: "Sign out all other devices" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Sign out" }));
    await waitFor(() =>
      expect(writes).toEqual([{ type: PushDeviceHandlers.signOutOtherDevices, payload: {} }]),
    );
    await screen.findByText("2 other devices are signed out.");
  });

  test("with only the own device there is no sign-out-all button", async () => {
    mount([own], 1);
    await screen.findByText("Laptop");
    expect(screen.queryByRole("button", { name: "Sign out all other devices" })).toBeNull();
  });
});

describe("my devices screen: honest wording", () => {
  const unreported = row({ sessionId: "s-unk", name: "Pixel 8", notifications: "unknown" });

  test("a device without a report says not reported yet, never off", async () => {
    mount([own, unreported], 1);
    await screen.findByText("Pixel 8");
    within(rowOf("Pixel 8")).getByText("Not reported yet");
    expect(within(rowOf("Pixel 8")).queryByText("Off on the device")).toBeNull();
  });

  test("without a last activity the row does not say last active", async () => {
    mount([own, row({ sessionId: "s-na", name: "Old phone", lastActiveAt: null })], 1);
    await screen.findByText("Old phone");
    expect(within(rowOf("Old phone")).queryByText(/last active/)).toBeNull();
    expect(within(rowOf("Old phone")).queryByText(/active now/)).toBeNull();
  });

  test("this device comes first in the grey line, not as a badge", async () => {
    mount([own], 1);
    await screen.findByText("Laptop");
    expect(rowOf("Laptop").textContent).toMatch(/^Laptop ?This device · signed in since/);
  });

  const screenOf = (client: ReturnType<typeof channelPushClient>): ReactNode => {
    const Mounted = client.components?.[MY_DEVICES_SCREEN_ID];
    if (Mounted === undefined) throw new Error("the plugin mounts no device list");
    return <Mounted />;
  };

  test("with an app name the texts use it, without one they stay neutral", async () => {
    const named = mount(
      [own, tablet],
      1,
      [],
      screenOf(channelPushClient({ appName: "Hausblick" })),
    );
    await screen.findByText("Galaxy Tab A9");
    within(rowOf("Laptop")).getByText("Only in Hausblick itself");
    within(rowOf("Galaxy Tab A9")).getByText(/^Hausblick app · signed in since/);
    within(rowOf("Galaxy Tab A9")).getByText(/Settings, Apps, Hausblick, Notifications/);
    named.unmount();
    mount([own, tablet], 1, [], screenOf(channelPushClient()));
    await screen.findByText("Galaxy Tab A9");
    within(rowOf("Laptop")).getByText("Only in the app itself");
    within(rowOf("Galaxy Tab A9")).getByText(/^App · signed in since/);
  });

  test("the way to the device settings follows the phone system", async () => {
    const iphone = row({
      sessionId: "s-ios",
      name: "iPhone 12",
      notifications: "off_on_device",
      platform: "ios",
    });
    const unknown = row({
      sessionId: "s-unknown",
      name: "Mystery phone",
      notifications: "off_on_device",
      platform: null,
    });
    mount(
      [own, tablet, iphone, unknown],
      1,
      [],
      screenOf(channelPushClient({ appName: "Hausblick" })),
    );
    await screen.findByText("iPhone 12");
    within(rowOf("Galaxy Tab A9")).getByText(/Settings, Apps, Hausblick, Notifications/);
    within(rowOf("iPhone 12")).getByText(/Settings, Apps, Hausblick, Notifications/);
    const neutral = within(rowOf("Mystery phone")).getByText(
      "Switching on only works on the device, in its settings.",
    );
    expect(neutral.textContent).not.toContain("Apps");
  });

  test("a browser is named by browser and system without the version", async () => {
    const browser = row({
      sessionId: "s-chrome",
      name: "Chrome 159 · Windows",
      kind: "browser",
      current: true,
      notifications: "not_available",
    });
    mount([browser], 1);
    await screen.findByText("Chrome on Windows");
  });
});

describe("device summary", () => {
  test("names the devices with notifications off and links to the list", async () => {
    let opened = 0;
    mount([own, tablet, fresh], 1, [], <DeviceSummary onOpenDevices={() => opened++} />);
    await screen.findByText("Galaxy Tab A9: notifications are off on the device.");
    fireEvent.click(screen.getByRole("button", { name: "See signed-in devices" }));
    expect(opened).toBe(1);
  });

  test("a device that never reported is not called switched off", async () => {
    const unreported = row({ sessionId: "s-unk", name: "Pixel 8", notifications: "unknown" });
    mount([own, tablet, unreported], 1, [], <DeviceSummary onOpenDevices={() => {}} />);
    await screen.findByText("Pixel 8: not reported yet. Open the app there once.");
    screen.getByText("Galaxy Tab A9: notifications are off on the device.");
    expect(screen.queryByText(/Pixel 8: notifications are off/)).toBeNull();
  });

  test("without any phone or tablet it does not claim notifications are on everywhere", async () => {
    mount([own], 1, [], <DeviceSummary onOpenDevices={() => {}} />);
    await screen.findByText("You are not signed in on any phone or tablet.");
    expect(screen.queryByText("Notifications are on on all of them.")).toBeNull();
  });

  test("says all are on when nothing is off", async () => {
    mount([own, fresh], 1, [], <DeviceSummary onOpenDevices={() => {}} />);
    await screen.findByText("Notifications are on on all of them.");
  });
});

test("a list that cannot be read again after signing out says so instead of looking current", async () => {
  let reads = 0;
  const dispatcher = createMockDispatcher({
    query: () => {
      reads += 1;
      return reads === 1
        ? { isSuccess: true, data: { rows: [own, tablet], administrationCount: 1 } }
        : {
            isSuccess: false,
            error: {
              code: "internal_error",
              httpStatus: 500,
              i18nKey: "errors.internal",
              message: "boom",
            },
          };
    },
    write: () => ({ isSuccess: true, data: { signedOut: 1 } }),
  });
  render(
    <LocaleProvider
      resolver={createStaticLocaleResolver()}
      fallbackBundles={[translationsByLocaleFromKeys(MY_DEVICES_I18N)]}
    >
      <PrimitivesProvider value={defaultPrimitives}>
        <DispatcherProvider dispatcher={dispatcher}>
          <LiveEventsProvider value={() => () => {}}>
            <ToastProvider>
              <MyDevicesScreen />
            </ToastProvider>
          </LiveEventsProvider>
        </DispatcherProvider>
      </PrimitivesProvider>
    </LocaleProvider>,
  );
  await screen.findByText("Galaxy Tab A9");
  expect(screen.queryByRole("alert")).toBeNull();
  fireEvent.click(within(rowOf("Galaxy Tab A9")).getByRole("button"));
  const dialog = await screen.findByRole("dialog");
  fireEvent.click(within(dialog).getByRole("button", { name: "Sign out" }));
  expect((await screen.findByRole("alert")).textContent).toBe(
    MY_DEVICES_I18N["channel-push.devices.loadFailed"]?.en ?? "",
  );
});
