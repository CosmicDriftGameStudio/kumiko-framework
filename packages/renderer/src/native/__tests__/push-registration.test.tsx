import { afterEach, describe, expect, mock, test } from "bun:test";
import type { ProjectionDetailScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { act } from "@testing-library/react";
import type { ReactElement } from "react";
import { UserRolesProvider } from "../../context/user-roles-context.tsx";
import { DispatcherProvider, type FeatureSchema, type NavApi, NavProvider } from "../../index.ts";
import { createMockDispatcher } from "../../testing.ts";
import { cleanup, render, waitFor } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { Platform } = await import("react-native");
const {
  NativePushOpener,
  NativePushRegistration,
  REGISTER_DEVICE_HANDLER,
  RELEASE_DEVICE_TOKEN_HANDLER,
} = await import("../push.tsx");
const { AppLockedContext } = await import("../app-lock.tsx");
const { SystemControlsContext } = await import("../system-controls.ts");
type Push = NonNullable<import("../system-controls.ts").NativeSystemControls["push"]>;
type OpenedListener = Parameters<Push["subscribeOpened"]>[0];

afterEach(cleanup);

const KNOWN_SCREEN = "contacts:screen:contact-detail";

const detailScreen: ProjectionDetailScreenDefinition = {
  // The schema sent to the device has the short id, never the qualified one.
  id: "contact-detail",
  type: "projectionDetail",
  query: "contacts:query:contact:detail",
  idParam: "id",
  layout: { sections: [{ title: "Contact", fields: ["email"] }] },
  fieldLabels: { email: "Email" },
};

const features: readonly FeatureSchema[] = [
  { featureName: "contacts", entities: {}, screens: [detailScreen] },
];

function pushBinding(overrides: Partial<Push> = {}): Push {
  return {
    requestPermission: async () => true,
    getDeviceToken: async () => ({ platform: "ios", token: "apns-token" }),
    subscribeOpened: () => () => {},
    ...overrides,
  };
}

function registered(
  push: Push,
  refuses: () => boolean = () => false,
): {
  readonly writes: { readonly type: string; readonly payload: unknown }[];
  readonly mount: () => void;
} {
  const writes: { readonly type: string; readonly payload: unknown }[] = [];
  const dispatcher = createMockDispatcher({
    write: (type, payload) => {
      writes.push({ type, payload });
      if (refuses()) {
        return {
          isSuccess: false,
          error: {
            code: "internal_error",
            httpStatus: 503,
            i18nKey: "errors.internal",
            message: "busy",
          },
        };
      }
      return { isSuccess: true, data: {} };
    },
  });
  return {
    writes,
    mount: () => {
      render(
        <SystemControlsContext value={{ push }}>
          <DispatcherProvider dispatcher={dispatcher}>
            <NativePushRegistration />
          </DispatcherProvider>
        </SystemControlsContext>,
      );
    },
  };
}

describe("push registration", () => {
  test("the device token is written to the register-device handler with its platform", async () => {
    const { writes, mount } = registered(pushBinding());
    mount();
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toEqual({
      type: REGISTER_DEVICE_HANDLER,
      payload: { platform: "ios", token: "apns-token", permission: "granted" },
    });
    expect(REGISTER_DEVICE_HANDLER).toBe("channel-push:write:register-device");
  });

  test("a refused permission reports the device as off, without a token", async () => {
    const { writes, mount } = registered(
      pushBinding({
        requestPermission: async () => false,
        getDeviceToken: async () => undefined,
        getDeviceName: () => "iPhone 17",
      }),
    );
    mount();
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toEqual({
      type: REGISTER_DEVICE_HANDLER,
      payload: { platform: "ios", permission: "denied", deviceName: "iPhone 17" },
    });
  });

  test.each([
    { isPad: false, word: "iPhone" },
    { isPad: true, word: "iPad" },
  ])("an app that names no device still reports $word", async ({ isPad, word }) => {
    const previousOs = Platform.OS;
    Object.defineProperty(Platform, "OS", { value: "ios", configurable: true });
    Object.defineProperty(Platform, "isPad", { value: isPad, configurable: true });
    try {
      const { writes, mount } = registered(pushBinding());
      mount();
      await waitFor(() => expect(writes).toHaveLength(1));
      expect(writes[0]?.payload).toMatchObject({ deviceName: word });
    } finally {
      Object.defineProperty(Platform, "OS", { value: previousOs, configurable: true });
      Object.defineProperty(Platform, "isPad", { value: undefined, configurable: true });
    }
  });

  test("a refused permission with a token the OS still has sends it only for cleanup", async () => {
    const { writes, mount } = registered(pushBinding({ requestPermission: async () => false }));
    mount();
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toEqual({
      type: REGISTER_DEVICE_HANDLER,
      payload: { platform: "ios", permission: "denied", token: "apns-token" },
    });
  });

  test("a failing binding is swallowed and registers nothing", async () => {
    const { writes, mount } = registered(
      pushBinding({
        getDeviceToken: async () => {
          throw new Error("no token");
        },
      }),
    );
    expect(mount).not.toThrow();
    await act(async () => {});
    expect(writes).toHaveLength(0);
  });

  test("a failing write is swallowed", async () => {
    const dispatcher = createMockDispatcher({
      write: () => {
        throw new Error("offline");
      },
    });
    expect(() =>
      render(
        <SystemControlsContext value={{ push: pushBinding() }}>
          <DispatcherProvider dispatcher={dispatcher}>
            <NativePushRegistration />
          </DispatcherProvider>
        </SystemControlsContext>,
      ),
    ).not.toThrow();
    await act(async () => {});
  });

  test("a registration the server refused is sent again for the same token", async () => {
    let listener: ((device: { platform: "ios" | "android"; token: string }) => void) | undefined;
    let refused = 1;
    const { writes, mount } = registered(
      pushBinding({
        subscribeTokenChanged: (next) => {
          listener = next;
          return () => {};
        },
      }),
      () => refused-- > 0,
    );
    mount();
    await waitFor(() => expect(writes).toHaveLength(1));
    const same = { platform: "ios", token: "apns-token" } as const;
    await act(async () => listener?.(same));
    await waitFor(() => expect(writes).toHaveLength(2));
    await act(async () => listener?.(same));
    expect(writes).toHaveLength(2);
  });

  test("a token the OS issues while the app runs is registered again, and listening stops on unmount", async () => {
    let listener: ((device: { platform: "ios" | "android"; token: string }) => void) | undefined;
    let unsubscribed = false;
    const { writes, mount } = registered(
      pushBinding({
        subscribeTokenChanged: (next) => {
          listener = next;
          return () => {
            unsubscribed = true;
          };
        },
      }),
    );
    mount();
    await waitFor(() => expect(writes).toHaveLength(1));
    await waitFor(() => expect(listener).toBeDefined());
    await act(async () => listener?.({ platform: "ios", token: "rotated-token" }));
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(writes[1]).toEqual({
      type: REGISTER_DEVICE_HANDLER,
      payload: { platform: "ios", token: "rotated-token", permission: "granted" },
    });
    cleanup();
    expect(unsubscribed).toBe(true);
  });

  test("a refused permission does not listen for token changes", async () => {
    const subscribeTokenChanged = mock(() => () => {});
    const { mount } = registered(
      pushBinding({ requestPermission: async () => false, subscribeTokenChanged }),
    );
    mount();
    await act(async () => {});
    expect(subscribeTokenChanged).not.toHaveBeenCalled();
  });

  test("with pushRoles only a user holding one of them is asked and registered", async () => {
    const requestPermission = mock(async () => true);
    const writes: string[] = [];
    const dispatcher = createMockDispatcher({
      write: (type) => {
        writes.push(type);
        return { isSuccess: true, data: {} };
      },
    });
    const appFor = (roles: readonly string[]): ReactElement => (
      <SystemControlsContext value={{ push: pushBinding({ requestPermission }) }}>
        <UserRolesProvider roles={roles}>
          <DispatcherProvider dispatcher={dispatcher}>
            <NativePushRegistration pushRoles={["Admin", "Owner"]} />
          </DispatcherProvider>
        </UserRolesProvider>
      </SystemControlsContext>
    );
    const { rerender } = render(appFor(["Editor"]));
    await act(async () => {});
    expect(requestPermission).not.toHaveBeenCalled();
    await waitFor(() => expect(writes).toEqual([RELEASE_DEVICE_TOKEN_HANDLER]));

    // A session restored offline learns its roles later, inside the same mounted tree.
    rerender(appFor(["Editor", "Owner"]));
    await waitFor(() =>
      expect(writes).toEqual([RELEASE_DEVICE_TOKEN_HANDLER, REGISTER_DEVICE_HANDLER]),
    );
    expect(requestPermission).toHaveBeenCalledTimes(1);
  });

  test("a user without a push role releases the device token without registering or asking", async () => {
    const requestPermission = mock(async () => true);
    const writes: { readonly type: string; readonly payload: unknown }[] = [];
    const dispatcher = createMockDispatcher({
      write: (type, payload) => {
        writes.push({ type, payload });
        return { isSuccess: true, data: {} };
      },
    });
    const push = pushBinding({
      requestPermission,
      getDeviceToken: async () => ({ platform: "ios", token: "token-of-this-phone" }),
    });
    render(
      <SystemControlsContext value={{ push }}>
        <UserRolesProvider roles={["Editor"]}>
          <DispatcherProvider dispatcher={dispatcher}>
            <NativePushRegistration pushRoles={["Admin"]} />
          </DispatcherProvider>
        </UserRolesProvider>
      </SystemControlsContext>,
    );
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toEqual({
      type: RELEASE_DEVICE_TOKEN_HANDLER,
      payload: { token: "token-of-this-phone" },
    });
    expect(requestPermission).not.toHaveBeenCalled();
  });

  test("a user without a push role and without a token writes nothing", async () => {
    const writes: string[] = [];
    const dispatcher = createMockDispatcher({
      write: (type) => {
        writes.push(type);
        return { isSuccess: true, data: {} };
      },
    });
    const push = pushBinding({ getDeviceToken: async () => undefined });
    render(
      <SystemControlsContext value={{ push }}>
        <UserRolesProvider roles={["Editor"]}>
          <DispatcherProvider dispatcher={dispatcher}>
            <NativePushRegistration pushRoles={["Admin"]} />
          </DispatcherProvider>
        </UserRolesProvider>
      </SystemControlsContext>,
    );
    await act(async () => {});
    expect(writes).toHaveLength(0);
  });

  test("without a push binding nothing is written", async () => {
    const writes: string[] = [];
    const dispatcher = createMockDispatcher({
      write: (type) => {
        writes.push(type);
        return { isSuccess: true, data: {} };
      },
    });
    render(
      <SystemControlsContext value={{}}>
        <DispatcherProvider dispatcher={dispatcher}>
          <NativePushRegistration />
        </DispatcherProvider>
      </SystemControlsContext>,
    );
    await act(async () => {});
    expect(writes).toHaveLength(0);
  });
});

function openerHarness(): {
  readonly navigate: ReturnType<typeof mock>;
  readonly tap: (data: Readonly<Record<string, unknown>>) => void;
  readonly unsubscribed: () => boolean;
  readonly element: ReactElement;
} {
  let listener: OpenedListener | undefined;
  let unsubscribed = false;
  const navigate = mock((_target: unknown) => {});
  const nav: NavApi = {
    route: undefined,
    navigate,
    replace: () => {},
    hrefFor: () => "",
    searchParams: {},
    setSearchParams: () => {},
  };
  const push = pushBinding({
    subscribeOpened: (next) => {
      listener = next;
      return () => {
        unsubscribed = true;
      };
    },
  });
  return {
    navigate,
    tap: (data) => act(() => listener?.(data)),
    unsubscribed: () => unsubscribed,
    element: (
      <SystemControlsContext value={{ push }}>
        <NavProvider value={nav}>
          <NativePushOpener features={features} />
        </NavProvider>
      </SystemControlsContext>
    ),
  };
}

describe("opening a screen from a tapped notification", () => {
  test("a known screen with a record id opens that record", () => {
    const harness = openerHarness();
    render(harness.element);
    harness.tap({ screen: KNOWN_SCREEN, id: "c-1" });
    expect(harness.navigate).toHaveBeenCalledWith({ screenId: KNOWN_SCREEN, entityId: "c-1" });
  });

  test("behind the app lock the screen opens once, after the unlock", () => {
    const harness = openerHarness();
    const view = render(<AppLockedContext value={true}>{harness.element}</AppLockedContext>);
    harness.tap({ screen: KNOWN_SCREEN, id: "c-1" });
    expect(harness.navigate).not.toHaveBeenCalled();
    view.rerender(<AppLockedContext value={false}>{harness.element}</AppLockedContext>);
    view.rerender(<AppLockedContext value={true}>{harness.element}</AppLockedContext>);
    view.rerender(<AppLockedContext value={false}>{harness.element}</AppLockedContext>);
    expect(harness.navigate).toHaveBeenCalledTimes(1);
    expect(harness.navigate).toHaveBeenCalledWith({ screenId: KNOWN_SCREEN, entityId: "c-1" });
  });

  test("a known screen without an id opens the screen", () => {
    const harness = openerHarness();
    render(harness.element);
    harness.tap({ screen: KNOWN_SCREEN });
    expect(harness.navigate).toHaveBeenCalledWith({ screenId: KNOWN_SCREEN });
  });

  test("the short screen name of older servers still opens", () => {
    const harness = openerHarness();
    render(harness.element);
    harness.tap({ screen: "contact-detail", id: "c-1" });
    expect(harness.navigate).toHaveBeenCalledWith({ screenId: "contact-detail", entityId: "c-1" });
  });

  test("a screen the app does not know is ignored", () => {
    const harness = openerHarness();
    render(harness.element);
    harness.tap({ screen: "other:screen:contact-detail", id: "x" });
    harness.tap({ screen: "other:screen:nowhere", id: "x" });
    harness.tap({ screen: 7 });
    harness.tap({});
    expect(harness.navigate).not.toHaveBeenCalled();
  });

  test("a target in the in-app form opens its screen and record", () => {
    const harness = openerHarness();
    render(harness.element);
    harness.tap({ target: { screenId: KNOWN_SCREEN, entityId: "c-2" } });
    expect(harness.navigate).toHaveBeenCalledWith({ screenId: KNOWN_SCREEN, entityId: "c-2" });
  });

  test("a target sent as JSON text opens its screen", () => {
    const harness = openerHarness();
    render(harness.element);
    harness.tap({ target: JSON.stringify({ screenId: KNOWN_SCREEN }) });
    expect(harness.navigate).toHaveBeenCalledWith({ screenId: KNOWN_SCREEN });
  });

  test("a message of another administration opens no screen", () => {
    const harness = openerHarness();
    render(harness.element);
    harness.tap({ target: { screenId: KNOWN_SCREEN, entityId: "c-3" }, tenantId: "other-tenant" });
    expect(harness.navigate).not.toHaveBeenCalled();
  });

  test("a target with an unknown screen or broken text is ignored", () => {
    const harness = openerHarness();
    render(harness.element);
    harness.tap({ target: { screenId: "other:screen:nowhere" } });
    harness.tap({ target: "{not json" });
    harness.tap({ target: 5 });
    expect(harness.navigate).not.toHaveBeenCalled();
  });

  test("leaving the app stops listening", () => {
    const harness = openerHarness();
    const { unmount } = render(harness.element);
    unmount();
    expect(harness.unsubscribed()).toBe(true);
  });
});
