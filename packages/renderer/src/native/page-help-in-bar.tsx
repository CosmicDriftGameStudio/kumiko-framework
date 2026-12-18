import { isValidElement, type ReactNode, useEffect, useState } from "react";
import { StyleSheet, Text } from "react-native";
import {
  PageHelpBody,
  PageHelpButton,
  type PageHelpButtonProps,
} from "../components/page-help-button.tsx";
import type { HeaderButtonSpec } from "./header-bridge.ts";
import { fontFamilyStyle } from "./palette.ts";
import { NativeSheet } from "./sheet.tsx";
import { NativeGroup } from "./system-cells.tsx";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

const helpStyles = createThemedStyles((colors) =>
  StyleSheet.create({
    text: {
      padding: 16,
      fontSize: 17,
      color: colors.foreground,
      ...fontFamilyStyle(colors.fontFamily),
    },
  }),
);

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

/** A screen's description as a help button in the bar that opens the text in a sheet, so the page itself carries no explaining paragraph. */
export function DescriptionHelpInBar({
  text,
  title,
  setBarButtons,
}: {
  readonly text: string;
  readonly title: string;
  readonly setBarButtons: SetBarButtons;
}): ReactNode {
  const styles = useThemedStyles(helpStyles);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    setBarButtons([
      { key: "help", label: title, symbol: "questionmark.circle", onPress: () => setOpen(true) },
    ]);
    return () => setBarButtons([]);
  }, [setBarButtons, title]);
  return (
    <NativeSheet
      visible={open}
      title={title}
      onClose={() => setOpen(false)}
      testID="description-help-drawer"
    >
      <NativeGroup>
        <Text selectable style={styles.text}>
          {text}
        </Text>
      </NativeGroup>
    </NativeSheet>
  );
}
