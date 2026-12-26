import type { NavIconKey } from "@cosmicdrift/kumiko-types/nav-icon";
import type { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { type ComponentType, createContext, type ReactNode, useContext } from "react";
import type { StyleProp, ViewStyle } from "react-native";
import type { SFSymbol } from "sf-symbols-typescript";

/** Neutral symbol keys: the menu icon vocabulary plus the one the core draws itself; the binding maps them to its glyphs. */
export type NativeSymbolName =
  | NavIconKey
  | "globe"
  | "chevron-up-down"
  | "plus-circle-fill"
  | "x-circle-fill"
  | "check-circle-fill"
  | "bell-fill"
  | "bell-off-fill"
  | "waveform"
  | "sidebar-left"
  | "compose"
  | "photo-stack"
  | "pause"
  | "alert-triangle-fill"
  | "alert-circle-fill"
  | "iphone"
  | "ipad"
  | "laptopcomputer";

export type SystemMenuAction = {
  readonly id: string;
  readonly title: string;
  readonly destructive?: boolean;
  /** Shown with a check mark. */
  readonly checked?: boolean;
  readonly disabled?: boolean;
  /** Shown beneath the title. */
  readonly subtitle?: string;
  /** Entries of one section stand together under this title. */
  readonly section?: string;
  /** Neutral symbol key. */
  readonly symbol?: string;
};

export type SystemSwipeAction = {
  readonly id: string;
  readonly label: string;
  /** Capsule colors resolved by the core from the theme: primary, danger or neutral grey. */
  readonly fill: string;
  readonly text: string;
  /** The action's symbol, already drawn in the text color; stands before the label. */
  readonly icon?: ReactNode;
  readonly run: () => void;
};

export type SystemHapticKind = "success" | "impact";

/** A file on the device, as the system picker hands it over. */
export type DeviceFile = {
  readonly uri: string;
  readonly name: string;
  readonly mimeType?: string;
  readonly size?: number;
};

export type DeviceFileToOpen = {
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly name: string;
  readonly mimeType?: string;
};

export type NativeAudioPlayerState = {
  readonly playing: boolean;
  /** Undefined until the audio has loaded far enough to know its length. */
  readonly durationSeconds: number | undefined;
  /** Where the file is, playing or paused. */
  readonly positionSeconds?: number;
};

/** One audio file ready to play. `release` frees the device player; the object is unusable after. */
export type NativeAudioPlayer = {
  readonly play: () => void;
  readonly pause: () => void;
  /** Jumps to a position, also while paused; the listener gets the new position. Without it there is no timeline. */
  readonly seekTo?: (seconds: number) => void;
  /** Calls the listener at once with the current state and then on every change. Returns the unsubscribe. */
  readonly subscribe: (listener: (state: NativeAudioPlayerState) => void) => () => void;
  readonly release: () => void;
};

/** A running voice recording. Exactly one of `stop` or `cancel` ends it. */
export type NativeAudioRecording = {
  /** Current input level, 0 (silence) to 1. */
  readonly level: () => number;
  /** Ends the recording and hands over the file. */
  readonly stop: () => Promise<DeviceFile>;
  /** Ends the recording and discards the file. */
  readonly cancel: () => Promise<void>;
};

export type NativeSecureStorage = {
  readonly getItem: (key: string) => Promise<string | undefined>;
  readonly setItem: (key: string, value: string) => Promise<void>;
  readonly removeItem: (key: string) => Promise<void>;
};

export type NativeDeviceToken = {
  readonly platform: "ios" | "android";
  /** The native APNs or FCM token, not a push-service token. */
  readonly token: string;
};

export type NativePush = {
  /** True when the user allows notifications. */
  readonly requestPermission: () => Promise<boolean>;
  /** Current permission without asking; lets the app notice a switch made in the system settings. Without it only the start state is reported. */
  readonly isPermissionGranted?: () => Promise<boolean>;
  /** The name the user gave the device in its settings, e.g. "iPhone 17". */
  readonly getDeviceName?: () => string | undefined;
  /** Must never open a permission dialog: the app also calls it for users who are not asked. */
  readonly getDeviceToken: () => Promise<NativeDeviceToken | undefined>;
  /** Called when the OS issues a new token while the app runs. Returns the unsubscribe. */
  readonly subscribeTokenChanged?: (listener: (device: NativeDeviceToken) => void) => () => void;
  /** Called for every tap on a notification, also for the one that cold-started the app (once). Returns the unsubscribe. */
  readonly subscribeOpened: (
    listener: (data: Readonly<Record<string, unknown>>) => void,
  ) => () => void;
};

export type BiometricResult = "success" | "cancelled" | "unavailable";

export type NativeBiometrics = {
  readonly isAvailable: () => Promise<boolean>;
  /** The device passcode as fallback when biometrics fail or are not enrolled is the binding's job. */
  readonly authenticate: (reason: string) => Promise<BiometricResult>;
};

export type NativeNetwork = {
  readonly isOnline: () => Promise<boolean>;
  /** Called on every change of the connection. Returns the unsubscribe. */
  readonly subscribe: (listener: (online: boolean) => void) => () => void;
};

/**
 * Private app storage that survives a restart. The binding must keep it out of device backups
 * and use the system's file protection.
 */
export type NativeFileStore = {
  readonly readText: (name: string) => Promise<string | undefined>;
  /** Replaces the file atomically. */
  readonly writeText: (name: string, text: string) => Promise<void>;
  /** Copies a file from `sourceUri` into the store under `name`. */
  readonly importFile: (name: string, sourceUri: string) => Promise<DeviceFile>;
  readonly fileFor: (name: string) => Promise<DeviceFile | undefined>;
  readonly remove: (name: string) => Promise<void>;
  readonly list: () => Promise<readonly string[]>;
};

/** The card above a menu opened by a long press: what the pressed row stands for. */
export type SystemMenuPreview = {
  readonly title: string;
  readonly rows: readonly { readonly label: string; readonly value: string }[];
};

/**
 * Platform pieces a binding package supplies. Every entry is optional; the core draws its own
 * fallback for a missing one, so a bare React Native app stays complete.
 */
export type NativeSystemControls = {
  /** Wraps a trigger: pressing it opens the system menu (long press with `onLongPress`). */
  readonly Menu?: ComponentType<{
    readonly actions: readonly SystemMenuAction[];
    readonly onPick: (id: string) => void;
    readonly onLongPress?: boolean;
    /** The wrapper takes all the room left in its row, so a flexible child keeps its width. */
    readonly fill?: boolean;
    /** Replaces how the wrapper of `fill` shares its line with what stands beside it. */
    readonly fillStyle?: StyleProp<ViewStyle>;
    /** Shown with `onLongPress` where the system knows such a card (iPhone, iPad); others ignore it. */
    readonly preview?: SystemMenuPreview;
    readonly children: ReactNode;
  }>;
  /** Wraps a row: swiping it left reveals the actions. */
  readonly SwipeRow?: ComponentType<{
    readonly actions: readonly SystemSwipeAction[];
    /** The row's background at rest and while swiped open. The control draws it; the row itself is see-through. */
    readonly fill: { readonly rest: string; readonly swiped: string };
    readonly children: ReactNode;
  }>;
  /** Wraps the handle of a row: a vertical drag that starts on it moves the row and never scrolls the list. */
  readonly DragHandle?: ComponentType<{
    readonly onStart: () => void;
    /** Distance from where the finger went down. */
    readonly onMove: (translation: number) => void;
    /** Called once per started drag; `cancelled` when the system took the touch away. */
    readonly onEnd: (cancelled: boolean) => void;
    readonly children: ReactNode;
  }>;
  readonly Symbol?: ComponentType<{
    /** A neutral key; one the binding does not know draws nothing. */
    readonly name: string;
    readonly size: number;
    readonly color: string;
  }>;
  /** The SF Symbol of a neutral key, for the native header's menu items, which take names instead of drawn glyphs. */
  readonly sfSymbolFor?: (key: string) => SFSymbol | undefined;
  /** Two columns the system lays out: a sidebar with its own header and a detail beside it. The core draws its own columns without it. */
  readonly Split?: ComponentType<{
    readonly sidebar: ReactNode;
    readonly detail: ReactNode;
    /** Called when the system folds the sidebar away or shows it again. */
    readonly onSidebarVisibleChange?: (visible: boolean) => void;
  }>;
  /** Wraps each screen of the detail column next to a `Split`, keeping it clear of a sidebar that floats over it. */
  readonly SplitInset?: ComponentType<{ readonly children: ReactNode }>;
  /** An inline system date or time button, in the device zone; mode "date" ignores the time of the value. */
  readonly DateTimePicker?: ComponentType<{
    readonly value: Temporal.PlainDateTime;
    readonly mode: "date" | "time";
    readonly minimumDate?: Temporal.PlainDateTime;
    readonly maximumDate?: Temporal.PlainDateTime;
    readonly locale?: string;
    readonly disabled?: boolean;
    readonly accessibilityLabel: string;
    /** The brand color for the chosen day; absent means the color of the system. */
    readonly accentColor?: string;
    /** A picker that opens a dialog fills this with its opener, so a symbol beside it can open it too. */
    readonly openRef?: { current: (() => void) | undefined };
    readonly onChange: (next: Temporal.PlainDateTime) => void;
  }>;
  /** The system segmented control; the core draws its own segments when the binding has none. */
  readonly SegmentedControl?: ComponentType<{
    readonly values: readonly string[];
    readonly selectedIndex: number;
    readonly onChange: (index: number) => void;
    readonly accessibilityLabel?: string;
  }>;
  /** A boolean toggle drawn by the binding; the core falls back to the React Native switch without it. */
  readonly Switch?: ComponentType<{
    readonly id?: string | undefined;
    readonly value: boolean;
    readonly onChange: (next: boolean) => void;
    readonly disabled?: boolean | undefined;
    readonly accessibilityLabel?: string | undefined;
  }>;
  readonly haptic?: (kind: SystemHapticKind) => void;
  readonly copyText?: (text: string) => Promise<void>;
  /** An empty list means the user cancelled. */
  readonly pickDocuments?: (options: {
    readonly accept?: readonly string[];
    readonly multiple: boolean;
  }) => Promise<readonly DeviceFile[]>;
  /** Undefined means the user cancelled. */
  readonly pickImage?: (options: {
    readonly source: "camera" | "library";
  }) => Promise<DeviceFile | undefined>;
  /**
   * Downloads with the headers and shows or shares the file through the system. `siblings` are all files of the same field in order, including `file`; where the system viewer can page,
   * it opens them together starting at `file`.
   */
  readonly openFile?: (
    file: DeviceFileToOpen,
    options?: { readonly siblings: readonly DeviceFileToOpen[] },
  ) => Promise<void>;
  /** Undefined means the microphone was denied. */
  readonly startAudioRecording?: () => Promise<NativeAudioRecording | undefined>;
  /** Prepares playback of an audio file behind a URL; a finished file is back at its start. Without it the file row has no play button. */
  readonly createAudioPlayer?: (source: {
    readonly url: string;
    readonly headers: Record<string, string>;
  }) => NativeAudioPlayer;
  /** Keychain-like storage for the session token. Without it the session lives in memory only. */
  readonly secureStorage?: NativeSecureStorage;
  readonly push?: NativePush;
  readonly biometrics?: NativeBiometrics;
  readonly network?: NativeNetwork;
  readonly fileStore?: NativeFileStore;
  /** A layer above everything the system presents (sheets, photo viewer, pickers) that fills the window; the app lock draws its cover and lock page in it. The core uses a plain view over the screen without it. */
  readonly LockOverlay?: ComponentType<{ readonly children: ReactNode }>;
  /** Wraps the whole app, e.g. for a gesture root. */
  readonly Root?: ComponentType<{ readonly children: ReactNode }>;
};

const NO_CONTROLS: NativeSystemControls = {};

export const SystemControlsContext = createContext<NativeSystemControls>(NO_CONTROLS);

export function useSystemControls(): NativeSystemControls {
  return useContext(SystemControlsContext);
}
