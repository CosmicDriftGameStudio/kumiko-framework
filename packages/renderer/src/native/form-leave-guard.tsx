import { NavigationContext, useNavigation, usePreventRemove } from "@react-navigation/native";
import { type ReactNode, useContext } from "react";
import { isAppInitiatedLeave } from "./app-initiated-leave.ts";
import { useDiscardQuestion } from "./discard-question.ts";

function PreventRemoveWhileDirty({
  dirty,
  onSave,
}: {
  readonly dirty: boolean;
  readonly onSave: (() => void) | undefined;
}): ReactNode {
  const navigation = useNavigation();
  const askToDiscard = useDiscardQuestion();
  usePreventRemove(dirty, ({ data }) => {
    const discard = (): void => navigation.dispatch(data.action);
    if (isAppInitiatedLeave()) {
      discard();
      return;
    }
    askToDiscard(discard, onSave);
  });
  return null;
}

/** Asks before back or a swipe drops unsaved edits; the hooks throw outside a screen, so they mount only inside one. */
export function FormLeaveGuard({
  dirty,
  onSave,
}: {
  readonly dirty: boolean;
  /** Offered next to "discard" where the question has a save entry (Android). */
  readonly onSave?: () => void;
}): ReactNode {
  if (useContext(NavigationContext) === undefined) return null;
  return <PreventRemoveWhileDirty dirty={dirty} onSave={onSave} />;
}
