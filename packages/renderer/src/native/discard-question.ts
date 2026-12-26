import { useContext } from "react";
import { Alert, Platform } from "react-native";
import { useTranslation } from "../i18n.tsx";
import { showAndroidDialog } from "./android-dialog.tsx";
import { ActionSheetPresenterContext } from "./row-action-sheet.ts";

const DISCARD_INDEX = 0;
const KEEP_EDITING_INDEX = 1;

export type LeaveSubmit = { readonly label: string; readonly onPress: () => void };

/**
 * Asks whether unsaved edits may go: the system action sheet on iOS, a dialog titled by the unsaved state with
 * Cancel, Discard and the form's own action on Android (a tap outside keeps the form), an alert elsewhere.
 */
export function useDiscardQuestion(): (onDiscard: () => void, submit?: LeaveSubmit) => void {
  const t = useTranslation();
  const presentSheet = useContext(ActionSheetPresenterContext);
  return (onDiscard, submit) => {
    if (Platform.OS === "android" && submit !== undefined) {
      showAndroidDialog({
        title: t("kumiko.form.discard.unsaved"),
        message: t("kumiko.form.discard.unsavedBody"),
        buttons: [
          { text: t("kumiko.actions.cancel"), style: "cancel" },
          { text: t("kumiko.form.discard"), style: "destructive", onPress: onDiscard },
          { text: submit.label, onPress: submit.onPress },
        ],
      });
      return;
    }
    const title = t("kumiko.form.discard.title");
    const discardLabel = t("kumiko.form.discard.confirm");
    const keepEditingLabel = t("kumiko.form.discard.keepEditing");
    if (Platform.OS === "ios") {
      presentSheet(
        {
          title,
          options: [discardLabel, keepEditingLabel],
          destructiveButtonIndex: [DISCARD_INDEX],
          cancelButtonIndex: KEEP_EDITING_INDEX,
        },
        (index) => {
          if (index === DISCARD_INDEX) onDiscard();
        },
      );
      return;
    }
    Alert.alert(title, undefined, [
      { text: keepEditingLabel, style: "cancel" },
      { text: discardLabel, style: "destructive", onPress: onDiscard },
    ]);
  };
}
