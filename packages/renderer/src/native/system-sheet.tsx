import { NavigationContainer, NavigationIndependentTree } from "@react-navigation/native";
import {
  createNativeStackNavigator,
  type NativeStackNavigationOptions,
} from "@react-navigation/native-stack";
import { type ReactNode, useEffect, useMemo } from "react";
import { Modal, ScrollView, StyleSheet, View } from "react-native";
import { useTranslation } from "../i18n.tsx";
import { type HeaderSearchSpec, useHeaderBridge } from "./header-bridge.ts";
import { navigationThemeOf } from "./navigation-theme.ts";
import type { SheetProps } from "./sheet.tsx";
import { sheetLeftItemOptions } from "./sheet-header.tsx";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";

const Stack = createNativeStackNavigator<{ sheet: undefined }>();

const systemSheetStyles = createThemedStyles((colors) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.background },
    content: { padding: 16, gap: 12 },
    footer: {
      padding: 16,
      gap: 8,
      backgroundColor: colors.card,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.borderStrong,
    },
  }),
);

function SheetBody({
  navigation,
  search,
  children,
  footer,
  testID,
}: {
  readonly navigation: Parameters<typeof useHeaderBridge>[0];
  readonly search: HeaderSearchSpec | undefined;
  readonly children: ReactNode;
  readonly footer: ReactNode;
  readonly testID: string | undefined;
}): ReactNode {
  const styles = useThemedStyles(systemSheetStyles);
  const header = useHeaderBridge(navigation, () => ({}));
  // Runs every render: the bridge only touches the navigator when the look changes.
  useEffect(() => {
    header.setSpec(search === undefined ? {} : { search });
  });
  return (
    <View style={styles.root} testID={testID}>
      <ScrollView
        style={styles.root}
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        automaticallyAdjustKeyboardInsets
      >
        {children}
      </ScrollView>
      {footer === undefined ? null : <View style={styles.footer}>{footer}</View>}
    </View>
  );
}

/** iPhone sheet: the content sits in its own one-page stack, so the bar, its buttons and its search field are the system's. */
export function SystemHeaderSheet({
  visible,
  title,
  onClose,
  children,
  footer,
  testID,
  dismiss = "close",
  search,
}: SheetProps): ReactNode {
  const t = useTranslation();
  const theme = useNativeTheme();
  const navigationTheme = useMemo(() => navigationThemeOf(theme), [theme]);
  const cancelLabel = t("kumiko.actions.cancel");
  const backLabel = t("kumiko.actions.back");
  const options = useMemo<NativeStackNavigationOptions>(
    () => ({
      title,
      headerBackVisible: false,
      headerStyle: { backgroundColor: theme.background },
      ...sheetLeftItemOptions({ dismiss, cancelLabel, backLabel, onClose }),
    }),
    [title, theme.background, dismiss, cancelLabel, backLabel, onClose],
  );
  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <NavigationIndependentTree>
        <NavigationContainer theme={navigationTheme}>
          <Stack.Navigator>
            <Stack.Screen name="sheet" options={options}>
              {({ navigation }) => (
                <SheetBody navigation={navigation} search={search} footer={footer} testID={testID}>
                  {children}
                </SheetBody>
              )}
            </Stack.Screen>
          </Stack.Navigator>
        </NavigationContainer>
      </NavigationIndependentTree>
    </Modal>
  );
}
