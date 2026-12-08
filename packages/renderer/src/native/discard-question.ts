import { useContext } from "react";
import { Alert, Platform } from "react-native";
import { useTranslation } from "../i18n.tsx";
import { ActionSheetPresenterContext } from "./row-action-sheet.ts";

const DISCARD_INDEX = 0;
const KEEP_EDITING_INDEX = 1;

/**
 * Asks whether unsaved edits may go: the system action sheet on iOS, a titleless dialog with Discard and
 * Save on Android (a tap outside keeps the form), an alert elsewhere.
 */
export function useDiscardQuestion(): (onDiscard: () => void, onSave?: () => void) => void {
  const t = useTranslation();
  const presentSheet = useContext(ActionSheetPresenterContext);
  return (onDiscard, onSave) => {
    if (Platform.OS === "android" && onSave !== undefined) {
      // An empty title leaves the system dialog without a title row.
      Alert.alert(
        "",
        t("kumiko.form.discard.unsaved"),
        [
          { text: t("kumiko.form.discard"), onPress: onDiscard },
          { text: t("kumiko.actions.save"), onPress: onSave },
        ],
        { cancelable: true },
      );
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
