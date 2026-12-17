import type { ClientFeatureDefinition } from "@cosmicdrift/kumiko-renderer/web";
import { noticesTranslations } from "../i18n";

export const noticesClient: ClientFeatureDefinition = {
  name: "notices",
  translations: noticesTranslations,
};

export { NoticesDevicesSummary } from "./devices-summary";
