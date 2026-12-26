import type { TranslationsByLocale } from "@cosmicdrift/kumiko-renderer";
import type { ClientFeatureDefinition } from "@cosmicdrift/kumiko-renderer/web";
import type { ComponentType } from "react";
import { DeliveryChannelCell } from "./delivery-channel-cell.tsx";
import { DeliveryErrorCell } from "./delivery-error-cell.tsx";
import { DeliveryProofNoteCell } from "./delivery-proof-note-cell.tsx";
import { printProofAction } from "./delivery-proof-print.ts";
import { DeliveryProofScreen } from "./delivery-proof-sheet.tsx";
import { DeliveryProofTextCell } from "./delivery-proof-text-cell.tsx";
import { DeliveryStatusCell } from "./delivery-status-cell.tsx";
import { DeliveryTimeCell } from "./delivery-time-cell.tsx";
import { DeliveryTypeCell } from "./delivery-type-cell.tsx";
import { NotificationSettingsScreen } from "./notification-settings-screen.tsx";
import {
  PROOF_DETAIL_SCREEN_ID,
  PROOF_NOTE_CELL_COMPONENT,
  PROOF_PRINT_ACTION,
  PROOF_TEXT_CELL_COMPONENT,
} from "./proof-names.ts";
import {
  DELIVERY_CHANNEL_CELL_COMPONENT,
  DELIVERY_ERROR_CELL_COMPONENT,
  DELIVERY_FEATURE,
  DELIVERY_STATUS_CELL_COMPONENT,
  DELIVERY_TIME_CELL_COMPONENT,
  DELIVERY_TYPE_CELL_COMPONENT,
  NOTIFICATION_SETTINGS_SCREEN_ID,
  TEAM_NOTIFICATION_SETTINGS_SCREEN_ID,
} from "./public-names.ts";
import { TeamNotificationSettingsScreen } from "./team-notification-settings-screen.tsx";

export type DeliveryClientOptions = {
  readonly translations?: TranslationsByLocale;
  /** Last card of the settings screen (the device list); without it the card is left out. */
  readonly devicesSummary?: ComponentType;
  /** Categories that get a recommendation card on the team screen while no default is set. */
  readonly recommendedTeamCategories?: readonly string[];
};

export function deliveryClient(options?: DeliveryClientOptions): ClientFeatureDefinition {
  const devicesSummary = options?.devicesSummary;
  const recommendedTeamCategories = options?.recommendedTeamCategories;
  return {
    name: DELIVERY_FEATURE,
    components: {
      [PROOF_DETAIL_SCREEN_ID]: DeliveryProofScreen,
      [NOTIFICATION_SETTINGS_SCREEN_ID]: () => (
        <NotificationSettingsScreen {...(devicesSummary !== undefined && { devicesSummary })} />
      ),
      [TEAM_NOTIFICATION_SETTINGS_SCREEN_ID]: () => (
        <TeamNotificationSettingsScreen
          {...(recommendedTeamCategories !== undefined && { recommendedTeamCategories })}
        />
      ),
    },
    columnRenderers: {
      [DELIVERY_STATUS_CELL_COMPONENT]: DeliveryStatusCell,
      [DELIVERY_TYPE_CELL_COMPONENT]: DeliveryTypeCell,
      [DELIVERY_CHANNEL_CELL_COMPONENT]: DeliveryChannelCell,
      [DELIVERY_TIME_CELL_COMPONENT]: DeliveryTimeCell,
      [DELIVERY_ERROR_CELL_COMPONENT]: DeliveryErrorCell,
      [PROOF_NOTE_CELL_COMPONENT]: DeliveryProofNoteCell,
      [PROOF_TEXT_CELL_COMPONENT]: DeliveryProofTextCell,
    },
    clientActions: { [PROOF_PRINT_ACTION]: printProofAction },
    ...(options?.translations !== undefined && { translations: options.translations }),
  };
}
