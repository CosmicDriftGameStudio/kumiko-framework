import type { NativeSystemControls } from "./system-controls.ts";

/** Who supplies a meaning on a platform: its binding package, the core's own drawing, or the app. */
export type ControlProvider = "binding" | "core" | "app";

export type ControlMeaning = {
  /** The row of the plan's control list (section 4.6). */
  readonly meaning: string;
  /** The `NativeSystemControls` entry that carries it; absent when the core draws it on both platforms. */
  readonly key?: keyof NativeSystemControls;
  readonly ios: ControlProvider;
  readonly android: ControlProvider;
};

/** One entry per row of the plan's control list. Binding tests and the guard both read this table. */
export const CONTROL_MEANINGS: readonly ControlMeaning[] = [
  { meaning: "Rahmen der App", ios: "core", android: "core" },
  { meaning: "Kopfzeile", ios: "core", android: "core" },
  { meaning: "Suche in einer Liste und über alle Listen", ios: "core", android: "core" },
  { meaning: "Anlegen", ios: "core", android: "core" },
  { meaning: "Alle Aktionen einer Zeile", key: "Menu", ios: "binding", android: "core" },
  {
    meaning: "Häufigste Aktionen einer Zeile",
    key: "SwipeRow",
    ios: "binding",
    android: "binding",
  },
  { meaning: "Zeile am Griff ziehen", key: "DragHandle", ios: "binding", android: "binding" },
  { meaning: "Bestätigen", ios: "core", android: "core" },
  { meaning: "Aktionsformular", ios: "core", android: "core" },
  { meaning: "Auswahl im Formular", ios: "core", android: "core" },
  { meaning: "Datum und Zeit", key: "DateTimePicker", ios: "binding", android: "binding" },
  {
    meaning: "Wechsel zwischen Listen",
    key: "SegmentedControl",
    ios: "binding",
    android: "core",
  },
  { meaning: "Rückmeldung nach einer Aktion", key: "haptic", ios: "binding", android: "binding" },
  { meaning: "Ein-Aus-Schalter", key: "Switch", ios: "core", android: "binding" },
  { meaning: "Symbol", key: "Symbol", ios: "app", android: "app" },
];

/** Entries a binding may bring that are no row of the control list: device services and the gesture root. */
export const PLATFORM_SERVICE_KEYS: readonly (keyof NativeSystemControls)[] = [
  "Root",
  "Split",
  "SplitInset",
  "sfSymbolFor",
  "copyText",
  "pickDocuments",
  "pickImage",
  "openFile",
  "startAudioRecording",
  "secureStorage",
  "push",
  "LockOverlay",
];
