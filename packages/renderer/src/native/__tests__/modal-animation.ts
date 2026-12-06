import { act, fireEvent } from "@testing-library/react";

// react-native-web keeps a closed slide Modal mounted until its animationend event, which happy-dom never fires.
export async function finishModalCloseAnimation(): Promise<void> {
  await act(async () => {
    for (const element of document.body.querySelectorAll("div")) fireEvent.animationEnd(element);
  });
}
