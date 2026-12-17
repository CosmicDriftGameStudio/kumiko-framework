import { access } from "@cosmicdrift/kumiko-framework/engine";
import type { CustomScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import {
  NOTIFICATION_SETTINGS_SCREEN_ID,
  TEAM_NOTIFICATION_SETTINGS_SCREEN_ID,
} from "./web/public-names.ts";

// Both masks mix switches, a mail choice with explanations, an undo message and a comparison
// across workspaces, which no generated form offers; the client plugin mounts them under these ids.
export const notificationSettingsScreen: CustomScreenDefinition = {
  id: NOTIFICATION_SETTINGS_SCREEN_ID,
  type: "custom",
  native: "web-only",
  renderer: { react: { __component: NOTIFICATION_SETTINGS_SCREEN_ID } },
  description:
    "What reaches the signed-in person on the phone and by email, per notification category, for all of their workspaces at once or for one. Shows differences between workspaces, fixed team defaults with the name of whoever set them, and an undo message after each change.",
  access: {
    openToAll: {
      reason:
        "every signed-in person edits only their own notification choices; the query and the write handler read the user and the memberships from the session",
    },
  },
  dormant: true,
};

export const teamNotificationSettingsScreen: CustomScreenDefinition = {
  id: TEAM_NOTIFICATION_SETTINGS_SCREEN_ID,
  type: "custom",
  native: "web-only",
  renderer: { react: { __component: TEAM_NOTIFICATION_SETTINGS_SCREEN_ID } },
  description:
    "The admin's team defaults for the mail channel of notices and alarms: the preset per category, whether everyone may change it, who chose something else, and an optional one-click recommendation.",
  access: { roles: access.admin },
  dormant: true,
};
