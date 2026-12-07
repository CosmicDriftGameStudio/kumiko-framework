import { isValidElement, type ReactNode, useEffect, useState } from "react";
import {
  PageHelpBody,
  PageHelpButton,
  type PageHelpButtonProps,
} from "../components/page-help-button.tsx";
import type { HeaderButtonSpec } from "./header-bridge.ts";
import { NativeSheet } from "./sheet.tsx";

type SetBarButtons = (buttons: readonly HeaderButtonSpec[]) => void;

/** The page help of a screen, when `help` is the shared help button and the bar can take an extra button. */
export function pageHelpPropsOf(
  help: ReactNode,
  setBarButtons: SetBarButtons | undefined,
): PageHelpButtonProps | undefined {
  if (setBarButtons === undefined) return undefined;
  if (!isValidElement<PageHelpButtonProps>(help) || help.type !== PageHelpButton) return undefined;
  return help.props;
}

/** The page help as an info button in the navigation bar that opens the help in a sheet; draws nothing inline. */
export function PageHelpInBar({
  sections,
  translate,
  setBarButtons,
}: PageHelpButtonProps & { readonly setBarButtons: SetBarButtons }): ReactNode {
  const [open, setOpen] = useState(false);
  const title = translate("kumiko.pageHelp.button");
  useEffect(() => {
    setBarButtons([
      { key: "help", label: title, symbol: "info.circle", onPress: () => setOpen(true) },
    ]);
    return () => setBarButtons([]);
  }, [setBarButtons, title]);
  return (
    <NativeSheet
      visible={open}
      title={title}
      onClose={() => setOpen(false)}
      testID="page-help-drawer"
    >
      <PageHelpBody sections={sections} translate={translate} />
    </NativeSheet>
  );
}
