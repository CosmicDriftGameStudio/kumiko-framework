import { type ReactNode, useEffect, useRef } from "react";
import type { FeatureSchema } from "../app/feature-schema.ts";
import { useNav } from "../app/nav.tsx";
import { useDispatcher } from "../context/dispatcher-context.tsx";
import { useUserRoles } from "../context/user-roles-context.tsx";
import { type NativeDeviceToken, useSystemControls } from "./system-controls.ts";

export const REGISTER_DEVICE_HANDLER = "channel-push:write:register-device";

/** Asks for permission once and tells the server this device's token. Best effort: the app runs the same without it. With `pushRoles` only users holding one of them are asked. */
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
  useEffect(() => {
    if (push === undefined) return;
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;
    const register = async (device: NativeDeviceToken): Promise<void> => {
      try {
        await dispatcherRef.current.write(REGISTER_DEVICE_HANDLER, {
          platform: device.platform,
          token: device.token,
        });
      } catch {
        // No push is no reason to stop the app; the next start tries again.
      }
    };
    void (async () => {
      try {
        if (!(await push.requestPermission())) return;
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
    };
  }, [push]);
  return null;
}

function knownScreen(features: readonly FeatureSchema[], screenId: string): boolean {
  return features.some((feature) => feature.screens.some((screen) => screen.id === screenId));
}

/** Opens the screen a tapped notification names; data the app does not know is ignored. Lives inside the navigation. */
export function NativePushOpener({
  features,
}: {
  readonly features: readonly FeatureSchema[];
}): ReactNode {
  const { push } = useSystemControls();
  const nav = useNav();
  const navRef = useRef(nav);
  navRef.current = nav;
  useEffect(() => {
    if (push === undefined) return;
    return push.subscribeOpened((data) => {
      const screenId = data["screen"];
      if (typeof screenId !== "string" || !knownScreen(features, screenId)) return;
      const id = data["id"];
      navRef.current.navigate({
        screenId,
        ...(typeof id === "string" && id !== "" && { entityId: id }),
      });
    });
  }, [push, features]);
  return null;
}
