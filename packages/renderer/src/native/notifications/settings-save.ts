import {
  type NotificationSettingsResult,
  savedText,
} from "@cosmicdrift/kumiko-types/notification-settings";
import { type PreferenceNotice, usePreferenceSave, useTranslation } from "../../index.ts";
import { type NativeToastRequest, useNativeToast } from "../toast.tsx";
import { DELIVERY_HANDLER_SET_PREFERENCE } from "./model.ts";
import { useNameList } from "./settings-text.ts";

export { preferenceCellKey as cellKey } from "../../index.ts";

const INTENT_OF_NOTICE: Readonly<Record<PreferenceNotice["kind"], NativeToastRequest["intent"]>> = {
  saved: "success",
  partlySaved: "warning",
  saveFailed: "error",
  undone: "info",
  partlyUndone: "warning",
  undoFailed: "error",
};

/** Writes one switch or choice for all administrations, tells the person what happened and offers undo. */
export function useSettingsSave({
  data,
  refetch,
}: {
  readonly data: NotificationSettingsResult;
  readonly refetch: () => Promise<void>;
}): Pick<ReturnType<typeof usePreferenceSave>, "save" | "pending"> {
  const t = useTranslation();
  const toast = useNativeToast();
  return usePreferenceSave({
    handler: DELIVERY_HANDLER_SET_PREFERENCE,
    tenants: data.tenants,
    selected: data.tenants,
    refetch,
    // An error leaves the server value in place; the refetch puts the switch back.
    refetchAfterFailure: true,
    names: useNameList(),
    savedTitle: (affected) => savedText(affected, t),
    notify: ({ kind, undo, ...text }) =>
      toast({
        intent: INTENT_OF_NOTICE[kind],
        ...text,
        ...(undo !== undefined && { action: { label: undo.label, onPress: undo.run } }),
      }),
  });
}
