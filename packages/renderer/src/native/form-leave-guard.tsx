import { NavigationContext, useNavigation, usePreventRemove } from "@react-navigation/native";
import { type ReactNode, useContext } from "react";
import { isAppInitiatedLeave } from "./app-initiated-leave.ts";
import { type LeaveSubmit, useDiscardQuestion } from "./discard-question.ts";

function PreventRemoveWhileDirty({
  dirty,
  submit,
}: {
  readonly dirty: boolean;
  readonly submit: LeaveSubmit | undefined;
}): ReactNode {
  const navigation = useNavigation();
  const askToDiscard = useDiscardQuestion();
  usePreventRemove(dirty, ({ data }) => {
    const discard = (): void => navigation.dispatch(data.action);
    if (isAppInitiatedLeave()) {
      discard();
      return;
    }
    askToDiscard(discard, submit);
  });
  return null;
}

/** Asks before back or a swipe drops unsaved edits; the hooks throw outside a screen, so they mount only inside one. */
export function FormLeaveGuard({
  dirty,
  submit,
}: {
  readonly dirty: boolean;
  /** The form's main action, offered next to "discard" where the question has room for it (Android). */
  readonly submit?: LeaveSubmit | undefined;
}): ReactNode {
  if (useContext(NavigationContext) === undefined) return null;
  return <PreventRemoveWhileDirty dirty={dirty} submit={submit} />;
}
