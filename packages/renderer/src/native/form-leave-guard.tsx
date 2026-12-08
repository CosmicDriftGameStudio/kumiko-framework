import { NavigationContext, useNavigation, usePreventRemove } from "@react-navigation/native";
import { type ReactNode, useContext } from "react";
import { isAppInitiatedLeave } from "./app-initiated-leave.ts";
import { useDiscardQuestion } from "./discard-question.ts";

function PreventRemoveWhileDirty({ dirty }: { readonly dirty: boolean }): ReactNode {
  const navigation = useNavigation();
  const askToDiscard = useDiscardQuestion();
  usePreventRemove(dirty, ({ data }) => {
    const discard = (): void => navigation.dispatch(data.action);
    if (isAppInitiatedLeave()) {
      discard();
      return;
    }
    askToDiscard(discard);
  });
  return null;
}

/** Asks before back or a swipe drops unsaved edits; the hooks throw outside a screen, so they mount only inside one. */
export function FormLeaveGuard({ dirty }: { readonly dirty: boolean }): ReactNode {
  if (useContext(NavigationContext) === undefined) return null;
  return <PreventRemoveWhileDirty dirty={dirty} />;
}
