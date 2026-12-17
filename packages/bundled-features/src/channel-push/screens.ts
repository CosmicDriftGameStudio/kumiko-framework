import type { CustomScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { MY_DEVICES_SCREEN_ID } from "./web/constants.ts";

// Placed by the consuming app's own r.nav(); every signed-in person sees only their own devices.
export const myDevicesScreen: CustomScreenDefinition = {
  id: MY_DEVICES_SCREEN_ID,
  type: "custom",
  native: "web-only",
  renderer: { react: { __component: MY_DEVICES_SCREEN_ID } },
  description: "Signed-in devices of the person, with notification state and sign-out.",
  access: { openToAll: { reason: "Every signed-in person manages their own devices." } },
  dormant: true,
};
