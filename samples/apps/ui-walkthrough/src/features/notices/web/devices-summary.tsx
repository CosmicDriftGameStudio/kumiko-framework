import {
  DeviceSummary,
  MY_DEVICES_SCREEN_ID,
} from "@cosmicdrift/kumiko-bundled-features/channel-push/web";
import { useNav } from "@cosmicdrift/kumiko-renderer/web";
import type { ReactNode } from "react";

export function NoticesDevicesSummary(): ReactNode {
  const nav = useNav();
  return <DeviceSummary onOpenDevices={() => nav.navigate({ screenId: MY_DEVICES_SCREEN_ID })} />;
}
