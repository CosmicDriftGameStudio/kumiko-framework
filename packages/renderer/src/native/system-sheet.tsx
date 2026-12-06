import {
  NavigationContainer,
  NavigationIndependentTree,
  useNavigationContainerRef,
} from "@react-navigation/native";
import {
  createNativeStackNavigator,
  type NativeStackNavigationOptions,
} from "@react-navigation/native-stack";
import {
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { useTranslation } from "../i18n.tsx";
import {
  type HeaderButtonSpec,
  type HeaderSearchSpec,
  sheetStoreOf,
  useHeaderBridge,
} from "./header-bridge.ts";
import { navigationThemeOf } from "./navigation-theme.ts";
import type { SheetProps } from "./sheet.tsx";
import { sheetLeftItemOptions } from "./sheet-header.tsx";
import { SheetHeaderContext } from "./sheet-header-context.ts";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";

const Stack = createNativeStackNavigator<{ anchor: undefined; sheet: undefined }>();

const systemSheetStyles = createThemedStyles((colors) =>
  StyleSheet.create({
    // The navigator takes no room: only its modal screen shows, over everything.
    anchorHost: { position: "absolute", width: 0, height: 0 },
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

const noExtraOptions = (): NativeStackNavigationOptions => ({});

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
  const { setSpec } = useHeaderBridge(navigation, noExtraOptions);
  const mainButtons = useRef<readonly HeaderButtonSpec[]>([]);
  const latestSearch = useRef(search);
  latestSearch.current = search;
  const showHeader = useCallback((): void => {
    const shownSearch = latestSearch.current;
    setSpec({
      buttons: mainButtons.current,
      ...(shownSearch !== undefined && { search: shownSearch }),
    });
  }, [setSpec]);
  // A form in this sheet puts its main action into this sheet's bar, not into the bar of the sheet below.
  const ownHeader = useMemo(
    () =>
      sheetStoreOf({
        setSpec: (spec) => {
          mainButtons.current = spec.buttons ?? [];
          showHeader();
        },
      }),
    [showHeader],
  );
  // Runs every render: the bridge only touches the navigator when the look changes.
  useEffect(() => {
    showHeader();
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
        <SheetHeaderContext value={ownHeader}>{children}</SheetHeaderContext>
      </ScrollView>
      {footer === undefined ? null : <View style={styles.footer}>{footer}</View>}
    </View>
  );
}

/**
 * A picker opened from inside a sheet ("back") takes that sheet's place like a pushed page. Anything
 * else is a task of its own and rises as a sheet, also above such a page: the system does not show
 * a second page of this kind while one is up.
 */
export function sheetPresentationOf(
  insideSheet: boolean,
  dismiss: "close" | "back",
): Pick<NativeStackNavigationOptions, "presentation" | "animation"> {
  return insideSheet && dismiss === "back"
    ? { presentation: "containedModal", animation: "slide_from_right" }
    : { presentation: "modal" };
}

function AnchorScreen(): ReactNode {
  return null;
}

function SheetNavigator({
  onUnmount,
  ...props
}: SheetProps & { readonly onUnmount: () => void }): ReactNode {
  const { visible, title, onClose, children, footer, testID, dismiss = "close", search } = props;
  const t = useTranslation();
  const theme = useNativeTheme();
  const navigationTheme = useMemo(() => navigationThemeOf(theme), [theme]);
  const navRef = useNavigationContainerRef<{ anchor: undefined; sheet: undefined }>();
  const [ready, setReady] = useState(false);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const unmountRef = useRef(onUnmount);
  unmountRef.current = onUnmount;
  // Set from asking the sheet to close until its animation is over, so the unmount waits for it.
  const closingRef = useRef(false);
  const insideSheet = useContext(SheetHeaderContext) !== undefined;
  const cancelLabel = t("kumiko.actions.cancel");
  const backLabel = t("kumiko.actions.back");
  const options = useMemo<NativeStackNavigationOptions>(
    () => ({
      ...sheetPresentationOf(insideSheet, dismiss),
      title,
      headerBackVisible: false,
      headerStyle: { backgroundColor: theme.background },
      ...sheetLeftItemOptions({ dismiss, cancelLabel, backLabel, onClose }),
    }),
    [title, theme.background, dismiss, cancelLabel, backLabel, onClose, insideSheet],
  );
  useEffect(() => {
    if (!ready) return;
    const onSheet = navRef.getCurrentRoute()?.name === "sheet";
    if (visible && !onSheet) navRef.navigate("sheet");
    if (!visible && onSheet) {
      closingRef.current = true;
      navRef.goBack();
    }
    if (!visible && !onSheet && !closingRef.current) unmountRef.current();
  }, [visible, ready, navRef]);
  return (
    <NavigationIndependentTree>
      <NavigationContainer ref={navRef} theme={navigationTheme} onReady={() => setReady(true)}>
        <Stack.Navigator screenOptions={{ headerShown: false }}>
          <Stack.Screen name="anchor" component={AnchorScreen} />
          <Stack.Screen
            name="sheet"
            options={{ ...options, headerShown: true }}
            listeners={{
              transitionEnd: (event) => {
                if (!event.data.closing) return;
                closingRef.current = false;
                // Closed while the caller still shows it: the user pulled the sheet down.
                if (visibleRef.current) onClose();
                else unmountRef.current();
              },
            }}
          >
            {({ navigation }) => (
              <SheetBody navigation={navigation} search={search} footer={footer} testID={testID}>
                {children}
              </SheetBody>
            )}
          </Stack.Screen>
        </Stack.Navigator>
      </NavigationContainer>
    </NavigationIndependentTree>
  );
}

/** iPhone sheet: a modal screen of its own small navigator, so the bar, its buttons and its search field are the system's and the content stays in the caller's React tree. */
export function SystemHeaderSheet(props: SheetProps): ReactNode {
  const styles = useThemedStyles(systemSheetStyles);
  const [mounted, setMounted] = useState(props.visible);
  if (props.visible && !mounted) setMounted(true);
  if (!mounted) return null;
  return (
    <View style={styles.anchorHost} pointerEvents="box-none">
      <SheetNavigator {...props} onUnmount={() => setMounted(false)} />
    </View>
  );
}
