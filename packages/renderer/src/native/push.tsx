import { type ReactNode, useContext, useEffect, useRef, useState } from "react";
import { AppState, Platform } from "react-native";
import type { FeatureSchema } from "../app/feature-schema.ts";
import { useNav } from "../app/nav.tsx";
import { lastSegment } from "../app/qn.ts";
import { useDispatcher } from "../context/dispatcher-context.tsx";
import { useUserRoles } from "../context/user-roles-context.tsx";
import { AppLockedContext } from "./app-lock.tsx";
import { type NativeDeviceToken, useSystemControls } from "./system-controls.ts";

export const REGISTER_DEVICE_HANDLER = "channel-push:write:register-device";
export const RELEASE_DEVICE_TOKEN_HANDLER = "channel-push:write:release-device-token";

const deviceReportedListeners = new Set<() => void>();

/** Calls back after the server stored a changed state of this device; returns the unsubscribe. */
export function onDeviceReported(listener: () => void): () => void {
  deviceReportedListeners.add(listener);
  return () => {
    deviceReportedListeners.delete(listener);
  };
}

// Without a name the device list could only say "iOS".
function appleDeviceWord(): string | undefined {
  if (Platform.OS !== "ios") return undefined;
  return Platform.isPad ? "iPad" : "iPhone";
}

/** Asks for permission once and tells the server this device's state and token. Best effort: the app runs the same without it. With `pushRoles` only users holding one of them are asked. */
export function NativePushRegistration({
  pushRoles,
}: {
  readonly pushRoles?: readonly string[] | undefined;
}): ReactNode {
  const { push: boundPush } = useSystemControls();
  const userRoles = useUserRoles();
  const receivesPush =
    pushRoles === undefined || pushRoles.some((role) => userRoles?.includes(role) === true);
  const push = receivesPush ? boundPush : undefined;
  const dispatcher = useDispatcher();
  const dispatcherRef = useRef(dispatcher);
  dispatcherRef.current = dispatcher;
  const releasingPush = receivesPush ? undefined : boundPush;
  // A user without push still takes the device from the previous owner, so that person's
  // notifications do not appear here after the previous sign-out failed to reach the server.
  useEffect(() => {
    if (releasingPush === undefined) return;
    let cancelled = false;
    void (async () => {
      try {
        const device = await releasingPush.getDeviceToken();
        if (cancelled || device === undefined) return;
        await dispatcherRef.current.write(RELEASE_DEVICE_TOKEN_HANDLER, { token: device.token });
      } catch {
        // Best effort; the next start tries again.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [releasingPush]);
  useEffect(() => {
    if (push === undefined) return;
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;
    let reported: string | undefined;
    // Only a changed state is written, so coming to the foreground costs no request in the normal case.
    const report = async (payload: Record<string, unknown>): Promise<void> => {
      const deviceName = push.getDeviceName?.() || appleDeviceWord();
      const body = {
        ...payload,
        ...(deviceName !== undefined && { deviceName }),
      };
      const key = JSON.stringify(body);
      if (key === reported) return;
      try {
        const result = await dispatcherRef.current.write(REGISTER_DEVICE_HANDLER, body);
        if (!result.isSuccess) return;
        reported = key;
        for (const listener of deviceReportedListeners) listener();
      } catch {
        // No push is no reason to stop the app; the next foreground tries again.
      }
    };
    const register = (device: NativeDeviceToken): Promise<void> =>
      report({ platform: device.platform, token: device.token, permission: "granted" });
    const reportDenied = async (): Promise<void> => {
      const device = await push.getDeviceToken().catch(() => undefined);
      // The token, when the OS has one, is sent only so the server can remove the previous owner of
      // this device; it is not stored with "denied".
      await report({
        platform: device?.platform ?? defaultPlatform(),
        permission: "denied",
        ...(device !== undefined && { token: device.token }),
      });
    };
    const checkAfterForeground = async (): Promise<void> => {
      try {
        if (push.isPermissionGranted === undefined) return;
        if (await push.isPermissionGranted()) {
          const device = await push.getDeviceToken();
          if (!cancelled && device !== undefined) await register(device);
        } else if (!cancelled) {
          await reportDenied();
        }
      } catch {
        // Checked again at the next foreground.
      }
    };
    const appState = AppState.addEventListener("change", (state) => {
      if (state === "active") void checkAfterForeground();
    });
    void (async () => {
      try {
        if (!(await push.requestPermission())) {
          if (!cancelled) await reportDenied();
          return;
        }
        const device = await push.getDeviceToken();
        if (cancelled) return;
        // Subscribed before the first write so a token issued meanwhile is not lost.
        unsubscribe = push.subscribeTokenChanged?.((changed) => void register(changed));
        if (device !== undefined) await register(device);
      } catch {
        // No push is no reason to stop the app; the next start tries again.
      }
    })();
    return () => {
      cancelled = true;
      unsubscribe?.();
      appState.remove();
    };
  }, [push]);
  return null;
}

function defaultPlatform(): "ios" | "android" {
  return Platform.OS === "android" ? "android" : "ios";
}

type OpenedTarget = { readonly screenId: string; readonly entityId?: string };

// FCM data values are strings, so a target may arrive as JSON text instead of an object.
function targetOf(value: unknown): OpenedTarget | undefined {
  let candidate = value;
  if (typeof value === "string") {
    try {
      candidate = JSON.parse(value);
    } catch {
      return undefined;
    }
  }
  if (typeof candidate !== "object" || candidate === null) return undefined;
  const screenId = Reflect.get(candidate, "screenId");
  const entityId = Reflect.get(candidate, "entityId");
  if (typeof screenId !== "string") return undefined;
  return { screenId, ...(typeof entityId === "string" && entityId !== "" && { entityId }) };
}

function legacyTarget(data: Readonly<Record<string, unknown>>): OpenedTarget | undefined {
  const screenId = data["screen"];
  if (typeof screenId !== "string") return undefined;
  const id = data["id"];
  return { screenId, ...(typeof id === "string" && id !== "" && { entityId: id }) };
}

// The server names a screen as "feature:screen:id", the schema on the device has the short id.
function knownScreen(features: readonly FeatureSchema[], screenId: string): boolean {
  const shortId = lastSegment(screenId);
  const featureName = screenId === shortId ? undefined : screenId.slice(0, screenId.indexOf(":"));
  return features.some(
    (feature) =>
      (featureName === undefined || feature.featureName === featureName) &&
      feature.screens.some((screen) => lastSegment(screen.id) === shortId),
  );
}

/** Opens the screen a tapped notification names; data the app does not know, or a message of another administration, is ignored. Behind the app lock it waits for the unlock. Lives inside the navigation. */
export function NativePushOpener({
  features,
}: {
  readonly features: readonly FeatureSchema[];
}): ReactNode {
  const { push } = useSystemControls();
  const nav = useNav();
  const navRef = useRef(nav);
  navRef.current = nav;
  const locked = useContext(AppLockedContext);
  const [waiting, setWaiting] = useState<OpenedTarget | undefined>(undefined);
  useEffect(() => {
    if (push === undefined) return;
    return push.subscribeOpened((data) => {
      // The server names a tenant only when the message belongs to another administration than the
      // one this device is signed in to. Looking its record up in this one would show the wrong
      // thing or nothing, so no screen opens until the app can switch administrations on a tap.
      if (data["tenantId"] !== undefined) return;
      const target = targetOf(data["target"]) ?? legacyTarget(data);
      if (target === undefined || !knownScreen(features, target.screenId)) return;
      setWaiting(target);
    });
  }, [push, features]);
  useEffect(() => {
    if (locked || waiting === undefined) return;
    setWaiting(undefined);
    navRef.current.navigate({
      screenId: waiting.screenId,
      ...(waiting.entityId !== undefined && { entityId: waiting.entityId }),
    });
  }, [locked, waiting]);
  return null;
}
