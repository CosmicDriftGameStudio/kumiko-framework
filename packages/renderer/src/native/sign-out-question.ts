import { useContext } from "react";
import { Alert, Platform } from "react-native";
import { pluralKey } from "../headless/plural-key.ts";
import { useTranslation } from "../i18n.tsx";
import { showAndroidDialog } from "./android-dialog.tsx";
import { useOutboxState } from "./outbox/outbox-context.tsx";
import { ActionSheetPresenterContext } from "./row-action-sheet.ts";

const SIGN_OUT_INDEX = 0;
const CANCEL_INDEX = 1;

/**
 * Asks before signing out: the system action sheet on iOS, a Material 3 dialog on Android, an alert elsewhere.
 * With unsent outbox entries the one question names their count, and a yes deletes them before signing out.
 */
export function useSignOutQuestion(): (onSignOut: () => void) => void {
  const t = useTranslation();
  const presentSheet = useContext(ActionSheetPresenterContext);
  const { items, discardAll } = useOutboxState();
  return (onSignOut) => {
    const unsent = items.length;
    const signOutLabel = t("kumiko.native.signOut");
    const cancelLabel = t("kumiko.actions.cancel");
    const question =
      unsent === 0
        ? t("kumiko.native.signOut.question")
        : t(pluralKey("kumiko.native.outbox.signOut.question", unsent), {
            count: unsent.toLocaleString(),
          });
    // A failed delete still signs out: the entries stay with this person and go out after the next sign-in.
    const confirm =
      unsent === 0
        ? onSignOut
        : () => {
            void discardAll()
              .catch(() => undefined)
              .finally(onSignOut);
          };
    if (Platform.OS === "android") {
      showAndroidDialog({
        title: question,
        buttons: [
          { text: cancelLabel, style: "cancel" },
          { text: signOutLabel, style: "destructive", onPress: confirm },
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
          if (index === SIGN_OUT_INDEX) confirm();
        },
      );
      return;
    }
    Alert.alert(question, undefined, [
      { text: cancelLabel, style: "cancel" },
      { text: signOutLabel, style: "destructive", onPress: confirm },
    ]);
  };
}
