import { useContext } from "react";
import { Alert, Platform } from "react-native";
import { useTranslation } from "../i18n.tsx";
import { showAndroidDialog } from "./android-dialog.tsx";
import { ActionSheetPresenterContext } from "./row-action-sheet.ts";

const SIGN_OUT_INDEX = 0;
const CANCEL_INDEX = 1;

/** Asks before signing out: the system action sheet on iOS, a Material 3 dialog on Android, an alert elsewhere. */
export function useSignOutQuestion(): (onSignOut: () => void) => void {
  const t = useTranslation();
  const presentSheet = useContext(ActionSheetPresenterContext);
  return (onSignOut) => {
    const signOutLabel = t("kumiko.native.signOut");
    const cancelLabel = t("kumiko.actions.cancel");
    const question = t("kumiko.native.signOut.question");
    if (Platform.OS === "android") {
      showAndroidDialog({
        title: question,
        buttons: [
          { text: cancelLabel, style: "cancel" },
          { text: signOutLabel, style: "destructive", onPress: onSignOut },
        ],
      });
      return;
    }
    if (Platform.OS === "ios") {
      presentSheet(
        {
          title: question,
          options: [signOutLabel, cancelLabel],
          destructiveButtonIndex: [SIGN_OUT_INDEX],
          cancelButtonIndex: CANCEL_INDEX,
        },
        (index) => {
          if (index === SIGN_OUT_INDEX) onSignOut();
        },
      );
      return;
    }
    Alert.alert(question, undefined, [
      { text: cancelLabel, style: "cancel" },
      { text: signOutLabel, style: "destructive", onPress: onSignOut },
    ]);
  };
}
