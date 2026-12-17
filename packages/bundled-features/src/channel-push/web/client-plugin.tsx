import { translationsByLocaleFromKeys } from "@cosmicdrift/kumiko-renderer";
import type { ClientFeatureDefinition } from "@cosmicdrift/kumiko-renderer/web";
import { MY_DEVICES_SCREEN_ID } from "./constants.ts";
import { MY_DEVICES_I18N } from "./devices-i18n.ts";
import { MyDevicesScreen } from "./my-devices-screen.tsx";

export type ChannelPushClientOptions = {
  // The name people know the app by ("Hausblick"); without it the texts say "the app".
  readonly appName?: string;
};

export function channelPushClient(options: ChannelPushClientOptions = {}): ClientFeatureDefinition {
  const { appName } = options;
  return {
    name: "channel-push",
    translations: translationsByLocaleFromKeys(MY_DEVICES_I18N),
    components: {
      [MY_DEVICES_SCREEN_ID]: () => <MyDevicesScreen {...(appName !== undefined && { appName })} />,
    },
    columnRenderers: {},
  };
}
