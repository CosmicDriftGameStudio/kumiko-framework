import {
  CommonActions,
  NavigationContainer,
  NavigationIndependentTree,
  type NavigationState,
  type PartialState,
  useNavigationContainerRef,
} from "@react-navigation/native";
import {
  createNativeStackNavigator,
  type NativeStackNavigationOptions,
  type NativeStackScreenProps,
} from "@react-navigation/native-stack";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  type HostInstance,
  Platform,
  ScrollView,
  type ScrollViewInstance,
  StyleSheet,
  View,
} from "react-native";
import { useTranslation } from "../i18n.tsx";
import { NativeButton } from "./button.tsx";
import { useDiscardQuestion } from "./discard-question.ts";
import { DockArea, SheetDockContext } from "./form-dock.tsx";
import { FormSubmitContext } from "./form-submit-context.ts";
import {
  type HeaderButtonSpec,
  type HeaderSearchSpec,
  sheetStoreOf,
  useHeaderBridge,
} from "./header-bridge.ts";
import { FieldScrollContext } from "./keyboard-reveal.ts";
import { navigationThemeOf } from "./navigation-theme.ts";
import { NativeSheet as ChromeSheet, type SheetProps } from "./sheet.tsx";
import { SheetChromeContext } from "./sheet-chrome-context.ts";
import { risingSheetPresentation, sheetLeftItemOptions } from "./sheet-header.tsx";
import { SheetHeaderContext } from "./sheet-header-context.ts";
import {
  type CoveringPage,
  createSheetStack,
  type SheetEntry,
  type SheetStack,
} from "./sheet-stack.ts";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";

/** Share of the screen height a compact sheet takes. */
export const COMPACT_SHEET_DETENT = 0.5;

type SheetRoutes = { anchor: undefined; sheet: { sheetId: string } };

const systemSheetStyles = createThemedStyles((colors) =>
  StyleSheet.create({
    // The stack takes no room: only its modal screen shows, over everything.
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
  addAction,
  children,
  footer,
  testID,
  onDirtyChange,
}: {
  readonly navigation: Parameters<typeof useHeaderBridge>[0];
  readonly onDirtyChange: (dirty: boolean) => void;
  readonly search: HeaderSearchSpec | undefined;
  readonly addAction: SheetProps["addAction"];
  readonly children: ReactNode;
  readonly footer: ReactNode;
  readonly testID: string | undefined;
}): ReactNode {
  const styles = useThemedStyles(systemSheetStyles);
  const [docked, setDocked] = useState<ReactNode>(null);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const page = useRef<HostInstance>(null);
  const scroll = useMemo(() => ({ scroll: scrollRef, page }), []);
  const { setSpec } = useHeaderBridge(navigation, noExtraOptions);
  const mainButtons = useRef<readonly HeaderButtonSpec[]>([]);
  const latestSearch = useRef(search);
  latestSearch.current = search;
  const latestAdd = useRef(addAction);
  latestAdd.current = addAction;
  const showHeader = useCallback((): void => {
    const shownSearch = latestSearch.current;
    const add = latestAdd.current;
    const addButtons: readonly HeaderButtonSpec[] =
      add === undefined
        ? []
        : [{ key: "add", label: add.label, symbol: "plus", onPress: add.onPress }];
    setSpec({
      buttons: [...mainButtons.current, ...addButtons],
      ...(shownSearch !== undefined && { search: shownSearch }),
    });
  }, [setSpec]);
  // A form in this sheet puts its main action into this sheet's bar, not into the bar of the sheet below.
  const ownHeader = useMemo(
    () => ({
      ...sheetStoreOf({
        setSpec: (spec) => {
          mainButtons.current = spec.buttons ?? [];
          showHeader();
        },
      }),
      setDirty: onDirtyChange,
    }),
    [showHeader, onDirtyChange],
  );
  // Runs every render: the bridge only touches the navigator when the look changes.
  useEffect(() => {
    showHeader();
  });
  return (
    <View ref={page} style={styles.root} testID={testID}>
      <ScrollView
        ref={scrollRef}
        style={styles.root}
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        automaticallyAdjustKeyboardInsets
      >
        <SheetHeaderContext value={ownHeader}>
          <SheetDockContext value={setDocked}>
            <FieldScrollContext value={scroll}>{children}</FieldScrollContext>
          </SheetDockContext>
        </SheetHeaderContext>
      </ScrollView>
      <DockArea>{docked}</DockArea>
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
  compact = false,
): Pick<
  NativeStackNavigationOptions,
  "presentation" | "animation" | "sheetAllowedDetents" | "sheetGrabberVisible"
> {
  if (insideSheet && dismiss === "back") {
    return { presentation: "containedModal", animation: "slide_from_right" };
  }
  if (compact) {
    return {
      presentation: "formSheet",
      sheetAllowedDetents: [COMPACT_SHEET_DETENT],
      sheetGrabberVisible: true,
    };
  }
  return { presentation: risingSheetPresentation() };
}

function AnchorScreen(): ReactNode {
  return null;
}

type SheetLook = Pick<SheetEntry, "title" | "dismiss" | "onClose" | "insideSheet" | "compact"> & {
  readonly dirty?: boolean;
  /** Closes without asking; set while edits are open, so the arrow itself offers it as a menu. */
  readonly discard?: () => void;
};

type SheetStackValue = {
  readonly stack: SheetStack;
  readonly optionsOf: (look: SheetLook | undefined) => NativeStackNavigationOptions;
};

const SheetStackContext = createContext<SheetStackValue | undefined>(undefined);

function useSheetStackValue(): SheetStackValue {
  const value = useContext(SheetStackContext);
  if (value === undefined) throw new Error("A sheet route renders outside its stack host");
  return value;
}

function SheetRoute({
  route,
  navigation,
}: NativeStackScreenProps<SheetRoutes, "sheet">): ReactNode {
  const { stack, optionsOf } = useSheetStackValue();
  const id = route.params.sheetId;
  const subscribe = useCallback(
    (listener: () => void) => stack.subscribe(id, listener),
    [stack, id],
  );
  const entry = useSyncExternalStore(subscribe, () => stack.get(id));
  const title = entry?.title;
  const dismiss = entry?.dismiss;
  const onClose = entry?.onClose;
  const discard = entry?.onDiscard ?? onClose;
  const insideSheet = entry?.insideSheet;
  const compact = entry?.compact;
  const [dirty, setDirty] = useState(false);
  const askToDiscard = useDiscardQuestion();
  // Leaving by the arrow asks while edits are open; the swipe is switched off meanwhile.
  const closeOrAsk = useMemo(
    () => (discard === undefined || !dirty ? onClose : () => askToDiscard(discard)),
    [onClose, discard, dirty, askToDiscard],
  );
  // The first look comes from the screen options; this keeps the bar current afterwards.
  useEffect(() => {
    if (title === undefined || closeOrAsk === undefined || insideSheet === undefined) return;
    navigation.setOptions(
      optionsOf({
        title,
        dismiss,
        onClose: closeOrAsk,
        insideSheet,
        compact,
        dirty,
        ...(dirty && discard !== undefined && { discard }),
      }),
    );
  }, [navigation, optionsOf, title, dismiss, closeOrAsk, discard, insideSheet, compact, dirty]);
  useEffect(() => () => stack.release(id), [stack, id]);
  if (entry === undefined) return null;
  return (
    <SheetBody
      navigation={navigation}
      search={entry.search}
      addAction={entry.addAction}
      footer={entry.footer}
      testID={entry.testID}
      onDirtyChange={setDirty}
    >
      <FormSubmitContext value={entry.formSubmit}>{entry.children}</FormSubmitContext>
    </SheetBody>
  );
}

function sheetIdsOf(state: NavigationState | PartialState<NavigationState>): readonly string[] {
  return state.routes.flatMap((route) =>
    route.name === "sheet" && route.key !== undefined ? [route.key] : [],
  );
}

type SheetStackHostProps = {
  readonly children: ReactNode;
  /** The stack of the page below, whose sheets rise over this page. */
  readonly covers?: SheetStack | undefined;
  readonly onSheetClosed?: (byUser: boolean) => void;
};

/** The stack that shows the sheets of this page; undefined where sheets are drawn. */
export function useSheetStack(): SheetStack | undefined {
  return useContext(SheetStackContext)?.stack;
}

function ActiveSheetStackHost({ children, covers, onSheetClosed }: SheetStackHostProps): ReactNode {
  const styles = useThemedStyles(systemSheetStyles);
  const t = useTranslation();
  const theme = useNativeTheme();
  const navigationTheme = useMemo(() => navigationThemeOf(theme), [theme]);
  const navRef = useNavigationContainerRef<SheetRoutes>();
  // Created at mount, not at import: a navigator built at import keeps the navigation it saw
  // then, while the container resolves at render, and the two must come from the same module.
  const [Stack] = useState(() => createNativeStackNavigator<SheetRoutes>());
  const ready = useRef(false);
  const [stack] = useState(() =>
    createSheetStack((ids) => {
      if (!ready.current) return false;
      navRef.dispatch(resetToSheets(ids));
      return true;
    }),
  );
  const latestSheetClosed = useRef(onSheetClosed);
  latestSheetClosed.current = onSheetClosed;
  useEffect(
    () =>
      covers?.coverWith({
        stack,
        onSheetClosed: (byUser) => latestSheetClosed.current?.(byUser),
      }),
    [covers, stack],
  );
  // The page can close together with its sheet; its navigation takes nothing after that.
  useEffect(
    () => () => {
      ready.current = false;
    },
    [],
  );
  const cancelLabel = t("kumiko.actions.cancel");
  const backLabel = t("kumiko.actions.back");
  const discardLabel = t("kumiko.form.discard.confirm");
  const background = theme.background;
  const optionsOf = useCallback(
    (look: SheetLook | undefined): NativeStackNavigationOptions => {
      if (look === undefined) return {};
      const {
        title,
        onClose,
        insideSheet,
        compact = false,
        dismiss = "close",
        dirty,
        discard,
      } = look;
      return {
        ...sheetPresentationOf(insideSheet, dismiss, compact),
        gestureEnabled: dirty !== true,
        title,
        headerShown: true,
        headerBackVisible: false,
        // No rule under the bar: it shares the sheet's background, like the system sheets.
        headerShadowVisible: false,
        headerStyle: { backgroundColor: background },
        ...sheetLeftItemOptions({
          dismiss,
          cancelLabel,
          backLabel,
          onClose,
          ...(discard !== undefined && { discard: { label: discardLabel, run: discard } }),
        }),
      };
    },
    [background, cancelLabel, backLabel, discardLabel],
  );
  const value = useMemo(() => ({ stack, optionsOf }), [stack, optionsOf]);
  return (
    <SheetStackContext value={value}>
      {children}
      <View style={styles.anchorHost} pointerEvents="box-none">
        <NavigationIndependentTree>
          <NavigationContainer
            ref={navRef}
            theme={navigationTheme}
            onReady={() => {
              ready.current = true;
              stack.applyPending();
            }}
            onStateChange={() => {
              const state = navRef.getRootState();
              if (ready.current && state !== undefined) {
                stack.routesRemovedOutside(sheetIdsOf(state));
              }
            }}
          >
            <Stack.Navigator screenOptions={{ headerShown: false }}>
              <Stack.Screen name="anchor" component={AnchorScreen} />
              <Stack.Screen
                name="sheet"
                component={SheetRoute}
                options={({ route }) => optionsOf(stack.get(route.params.sheetId))}
              />
            </Stack.Navigator>
          </NavigationContainer>
        </NavigationIndependentTree>
      </View>
    </SheetStackContext>
  );
}

function resetToSheets(ids: readonly string[]): ReturnType<typeof CommonActions.reset> {
  return CommonActions.reset({
    routes: [
      { name: "anchor" },
      ...ids.map((id) => ({ name: "sheet", key: id, params: { sheetId: id } })),
    ],
  });
}

/** All iPhone sheets of a screen share one native stack, so a sheet opened from another one rises over it instead of beside it. A sheet's content renders in the tree of the host: contexts between the host and the caller do not reach it. */
export function SheetStackHost(props: SheetStackHostProps): ReactNode {
  const chrome = useContext(SheetChromeContext);
  if (chrome === undefined) return props.children;
  return <ActiveSheetStackHost {...props} />;
}

function StackedSheet({ stack, ...props }: SheetProps & { readonly stack: SheetStack }): ReactNode {
  const id = useId();
  const insideSheet = useContext(SheetHeaderContext) !== undefined;
  const formSubmit = useContext(FormSubmitContext);
  const { visible, onClose, onDiscard } = props;
  const closedByUser = useRef(false);
  const byUser = (close: () => void) => (): void => {
    closedByUser.current = true;
    close();
  };
  const entry: SheetEntry = {
    ...props,
    onClose: byUser(onClose),
    onDiscard: onDiscard && byUser(onDiscard),
    insideSheet,
    formSubmit,
  };
  const latest = useRef(entry);
  latest.current = entry;
  // Fixed while the sheet is up: the page on top can change under an open sheet.
  const shownOn = useRef<CoveringPage | undefined>(undefined);
  useEffect(() => {
    if (!visible) return;
    const page = stack.top();
    shownOn.current = page;
    closedByUser.current = false;
    page.stack.show(id, latest.current);
    return () => {
      shownOn.current = undefined;
      page.stack.hide(id);
      page.onSheetClosed?.(closedByUser.current);
    };
  }, [visible, stack, id]);
  // Keeps remote search hits and the like current; the host root never reads the entries.
  useEffect(() => {
    shownOn.current?.stack.update(id, latest.current);
  });
  return null;
}

/** iPhone sheet: a modal screen in the shared stack of its screen, so the bar, its buttons and its search field are the system's; the content renders in the tree of that host. */
export function SystemHeaderSheet(props: SheetProps): ReactNode {
  const { stack } = useSheetStackValue();
  return <StackedSheet stack={stack} {...props} />;
}

export type NativeFormSheetProps = {
  readonly open: boolean;
  readonly title: string;
  /** The arrow on the left. With `dirty` the sheet asks before it runs. */
  readonly onCancel: () => void;
  /** The check mark on the right. */
  readonly onDone: () => void;
  readonly doneDisabled?: boolean;
  /** Unsaved edits are open: closing asks first and the swipe down is off. */
  readonly dirty?: boolean;
  /** Names the check mark for screen readers and the drawn fallback; default is the translated "Done". */
  readonly doneLabel?: string;
  readonly testID?: string;
  readonly children: ReactNode;
};

function DoneAction({
  label,
  disabled,
  dirty,
  onDone,
}: {
  readonly label: string;
  readonly disabled: boolean;
  readonly dirty: boolean;
  readonly onDone: () => void;
}): ReactNode {
  const store = useContext(SheetHeaderContext);
  const latestDone = useRef(onDone);
  latestDone.current = onDone;
  useEffect(() => {
    store?.set({ label, disabled, loading: false, onPress: () => latestDone.current() });
    return () => store?.set(null);
  }, [store, label, disabled]);
  useEffect(() => {
    store?.setDirty?.(dirty);
  }, [store, dirty]);
  return null;
}

/** A sheet with an arrow on the left and a check mark on the right: the system header on iPhone, a drawn header with a done button in the footer elsewhere. */
export function NativeFormSheet({
  open,
  title,
  onCancel,
  onDone,
  doneDisabled = false,
  dirty = false,
  doneLabel,
  testID,
  children,
}: NativeFormSheetProps): ReactNode {
  const t = useTranslation();
  const askToDiscard = useDiscardQuestion();
  const inSystemHeader = useContext(SheetChromeContext) !== undefined;
  const label = doneLabel ?? t("kumiko.actions.done");
  // The system sheet asks for itself while it knows the sheet is dirty.
  const onClose =
    !inSystemHeader && dirty
      ? () => askToDiscard(onCancel, doneDisabled ? undefined : { label, onPress: onDone })
      : onCancel;
  return (
    <ChromeSheet
      visible={open}
      title={title}
      onClose={onClose}
      testID={testID}
      footer={
        // Android's drawn header already holds the done button.
        inSystemHeader || Platform.OS === "android" ? undefined : (
          <NativeButton
            variant="primary"
            width="full"
            disabled={doneDisabled}
            onClick={onDone}
            testId="sheet-done"
          >
            {label}
          </NativeButton>
        )
      }
    >
      <DoneAction label={label} disabled={doneDisabled} dirty={dirty} onDone={onDone} />
      {children}
    </ChromeSheet>
  );
}
