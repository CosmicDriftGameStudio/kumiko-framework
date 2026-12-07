import { NavigationContext, useNavigation, usePreventRemove } from "@react-navigation/native";
import { type ReactNode, useContext } from "react";
import { Alert, Platform } from "react-native";
import { useTranslation } from "../i18n.tsx";
import { isAppInitiatedLeave } from "./app-initiated-leave.ts";
import { ActionSheetPresenterContext } from "./row-action-sheet.ts";

const DISCARD_INDEX = 0;
const KEEP_EDITING_INDEX = 1;

function PreventRemoveWhileDirty({ dirty }: { readonly dirty: boolean }): ReactNode {
  const t = useTranslation();
  const navigation = useNavigation();
  const presentSheet = useContext(ActionSheetPresenterContext);
  usePreventRemove(dirty, ({ data }) => {
    const title = t("kumiko.form.discard.title");
    const discardLabel = t("kumiko.form.discard.confirm");
    const keepEditingLabel = t("kumiko.form.discard.keepEditing");
    const discard = (): void => navigation.dispatch(data.action);
    if (isAppInitiatedLeave()) {
      discard();
      return;
    }
    if (Platform.OS === "ios") {
      presentSheet(
        {
          title,
          options: [discardLabel, keepEditingLabel],
          destructiveButtonIndex: [DISCARD_INDEX],
          cancelButtonIndex: KEEP_EDITING_INDEX,
        },
        (index) => {
          if (index === DISCARD_INDEX) discard();
        },
      );
      return;
    }
    Alert.alert(title, undefined, [
      { text: keepEditingLabel, style: "cancel" },
      { text: discardLabel, style: "destructive", onPress: discard },
    ]);
  });
  return null;
}

/** Asks before back or a swipe drops unsaved edits; the hooks throw outside a screen, so they mount only inside one. */
export function FormLeaveGuard({ dirty }: { readonly dirty: boolean }): ReactNode {
  if (useContext(NavigationContext) === undefined) return null;
  return <PreventRemoveWhileDirty dirty={dirty} />;
}
