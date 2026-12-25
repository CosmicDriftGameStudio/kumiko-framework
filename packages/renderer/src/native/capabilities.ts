export type NativeSupport = "yes" | "partial" | "no";

export type CapabilityGroup = "screen" | "field" | "list" | "form" | "action" | "service";

export type NativeCapability = {
  readonly group: CapabilityGroup;
  /** The name you write in the schema: screen type, field type, list option, service. */
  readonly key: string;
  readonly label: string;
  readonly web: NativeSupport;
  readonly ios: NativeSupport;
  readonly android: NativeSupport;
  /** Gap names exactly as the native renderer reports them; `<name>` marks a template hole. */
  readonly missing?: readonly string[];
  readonly note?: string;
};

const SYMBOLS_NOTE =
  "iOS: SF Symbols, Android: Material icons, both provided by the app shell via systemControls.Symbol";
const SHELL_ONLY_CHECKED = "Not verified on a device; covered by unit tests.";

type Support = Pick<NativeCapability, "web" | "ios" | "android">;
const EVERYWHERE: Support = { web: "yes", ios: "yes", android: "yes" };
const WEB_ONLY: Support = { web: "yes", ios: "no", android: "no" };
const NATIVE_ONLY: Support = { web: "no", ios: "yes", android: "yes" };
const PARTIAL_ON_PHONES: Support = { web: "yes", ios: "partial", android: "partial" };

function inGroup(
  group: CapabilityGroup,
  rows: readonly Omit<NativeCapability, "group">[],
): readonly NativeCapability[] {
  return rows.map((row) => ({ group, ...row }));
}

export const NATIVE_CAPABILITIES: readonly NativeCapability[] = [
  ...inGroup("screen", [
    {
      key: "entityList",
      label: "Entity list",
      ...EVERYWHERE,
      note: "List options are listed in the list group.",
    },
    {
      key: "projectionList",
      label: "Projection list",
      ...EVERYWHERE,
      note: "Drawn by the same native table as entityList, read only. Not verified on a device.",
    },
    {
      key: "projectionDetail",
      label: "Projection detail (record page)",
      ...EVERYWHERE,
      note: "Section kinds it cannot draw are listed in the form group.",
    },
    {
      key: "dashboard",
      label: "Dashboard",
      ...PARTIAL_ON_PHONES,
      missing: [
        "dashboard-filter",
        "dashboard-header-actions",
        "dashboard-record",
        "dashboard-progress-list",
        "dashboard-custom",
      ],
      note: "Panels of kind progress-list and a custom panel without a native component are not drawn. A dashboard filter, header actions and a record query are ignored.",
    },
    {
      key: "timeline",
      label: "Timeline",
      ...WEB_ONLY,
      missing: ["timeline screen"],
      note: "The native timeline body is a placeholder that reports the gap; lanes are not drawn.",
    },
    { key: "entityEdit", label: "Entity edit form", ...EVERYWHERE },
    {
      key: "actionForm",
      label: "Action form",
      ...EVERYWHERE,
      note: "Opens as a sheet; the preview list can show select columns with tones.",
    },
    { key: "configEdit", label: "Settings (config edit)", ...EVERYWHERE, note: SHELL_ONLY_CHECKED },
    { key: "secretsEdit", label: "Secrets edit", ...EVERYWHERE, note: SHELL_ONLY_CHECKED },
    {
      key: "secretMint",
      label: "Secret mint (show once)",
      ...EVERYWHERE,
      note: "The secret is copied through the system clipboard. Not verified on a device.",
    },
    {
      key: "custom",
      label: "Custom (hand-built) screen",
      ...PARTIAL_ON_PHONES,
      missing: ["custom:<screenId>"],
      note: "Needs a native component registered by screen id in customScreens; otherwise an open-on-the-web page, or declare native: web-only.",
    },
  ]),
  ...inGroup("field", [
    {
      key: "text",
      label: "Text",
      ...PARTIAL_ON_PHONES,
      missing: ["Input text onKeyDown"],
      note: "Keyboard handlers have no phone meaning; the field itself works.",
    },
    {
      key: "longText",
      label: "Long text (multi-line)",
      ...PARTIAL_ON_PHONES,
      missing: ["Input textarea onKeyDown", "Input textarea onSubmitShortcut"],
      note: "Keyboard handlers and submit shortcuts have no phone meaning; the field itself works.",
    },
    {
      key: "password",
      label: "Password input",
      ...PARTIAL_ON_PHONES,
      missing: ["Input password trailingAction"],
      note: "A trailing action inside the password field is not drawn.",
    },
    {
      key: "color",
      label: "Color",
      ...PARTIAL_ON_PHONES,
      missing: ["Input color picker"],
      note: "The swatch shows the color; phones have no system color picker to open.",
    },
    {
      key: "boolean",
      label: "Boolean (switch)",
      ...EVERYWHERE,
      note: "iOS: the React Native switch, Android: Material switch from the Android binding.",
    },
    {
      key: "select",
      label: "Select",
      ...EVERYWHERE,
      note: "iOS: system menu for short lists. Without a binding the core draws a sheet.",
    },
    {
      key: "multiSelect",
      label: "Multi select",
      ...EVERYWHERE,
      note: "Drawn as switch rows or a combobox; not verified on a device.",
    },
    { key: "number", label: "Number", ...EVERYWHERE },
    {
      key: "bigInt",
      label: "Big integer",
      ...EVERYWHERE,
      note: "Same number input as number, integers only.",
    },
    { key: "decimal", label: "Decimal", ...EVERYWHERE },
    { key: "money", label: "Money", ...EVERYWHERE },
    {
      key: "reference",
      label: "Reference (pick another record)",
      ...EVERYWHERE,
      note: "Opens a picker sheet; its New button opens the create form (verified on a device 2026-12-06).",
    },
    {
      key: "embedded",
      label: "Embedded list of rows",
      web: "partial",
      ios: "partial",
      android: "partial",
      missing: ["EmbeddedListInput <type>"],
      note: "Rows with text, number, decimal, money, boolean, date, timestamp, select and reference cells are editable. Image and file cells show a count only. An embedded field without row columns is read-only on web and on the phone.",
    },
    {
      key: "jsonb",
      label: "JSON",
      web: "partial",
      ios: "partial",
      android: "partial",
      note: "Read-only JSON view on web and on the phone; there is no editor on either.",
    },
    {
      key: "date",
      label: "Date",
      ...EVERYWHERE,
      note: "iOS: compact system date picker, Android: Material date picker.",
    },
    {
      key: "timestamp",
      label: "Timestamp",
      ...EVERYWHERE,
      note: "iOS: compact system date and time picker, Android: Material date and time picker.",
    },
    { key: "tz", label: "Time zone", ...EVERYWHERE },
    { key: "locatedTimestamp", label: "Timestamp with time zone", ...EVERYWHERE },
    {
      key: "file",
      label: "File",
      ...EVERYWHERE,
      note: "Picked through the system document picker, uploaded with the session token (verified on a device 2026-12-07).",
    },
    {
      key: "image",
      label: "Image",
      ...EVERYWHERE,
      note: "Camera or library through the system image picker. Photo capture is verified in unit tests only. Zoom in the image viewer works on iOS only.",
    },
    {
      key: "files",
      label: "File list",
      ...PARTIAL_ON_PHONES,
      missing: ["Input <kind> onFilesPicked"],
      note: "A file input that binds onFilesPicked or picks a directory is not drawn. Plain file lists work.",
    },
    {
      key: "images",
      label: "Image list",
      ...EVERYWHERE,
      note: "Camera or library through the system image picker. Photo capture is verified in unit tests only.",
    },
    {
      key: "audio",
      label: "Audio recording (file field accepting m4a, audio/mp4 or audio/*)",
      ...EVERYWHERE,
      note: "Record or pick a file. Playback needs createAudioPlayer in systemControls. The input level is not measured on a real device.",
    },
  ]),
  ...inGroup("list", [
    {
      key: "search",
      label: "Search",
      ...EVERYWHERE,
      note: "Search field in the navigation bar. Only unit-tested.",
    },
    {
      key: "namedFilters",
      label: "Named filters",
      ...EVERYWHERE,
      note: "iOS: segmented control for up to three filters, Android: menu or chips. Only unit-tested.",
    },
    {
      key: "facets",
      label: "Facets (select and chips)",
      ...EVERYWHERE,
      note: "Filter button and menu in the navigation bar, chips on Android. Only unit-tested.",
    },
    {
      key: "rangeFacets",
      label: "Range facets (number range, date range)",
      ...EVERYWHERE,
      note: "The filter button opens a sheet with from and to rows instead of a menu. Only unit-tested.",
    },
    {
      key: "facetSearch",
      label: "Search inside a facet",
      ...EVERYWHERE,
      note: "The filter sheet opens the searchable multi choice. Only unit-tested.",
    },
    {
      key: "sort",
      label: "Sort (defaultSort, sortOptions)",
      ...EVERYWHERE,
      note: "Sort by entry in the navigation bar menu. Only unit-tested.",
    },
    {
      key: "pagination",
      label: "Pagination (pages, infinite)",
      ...EVERYWHERE,
      note: "Loads more rows when the end of the list is reached.",
    },
    {
      key: "sections",
      label: "Sections by first letter",
      ...NATIVE_ONLY,
      note: "Native only: appears when sorted ascending by the title column. Needs no declaration.",
    },
    {
      key: "cardRoles",
      label: "Card roles (cardTitle, cardTime, cardBadge)",
      ...NATIVE_ONLY,
      note: "Native only: title, time and badge of a row card.",
    },
    { key: "columnFormat", label: "Column format (money, date, number)", ...EVERYWHERE },
    { key: "rowToneField", label: "Row tone", ...EVERYWHERE },
    {
      key: "mutedRowField",
      label: "Dimmed rows",
      ...EVERYWHERE,
      note: "Grey text and a faded tile. Only unit-tested.",
    },
    {
      key: "relatedListRowTone",
      label: "Struck-through and filled rows (related list row tone rules)",
      ...EVERYWHERE,
      note: "Only unit-tested.",
    },
    {
      key: "cellEditor",
      label: "Inline cell editing",
      ...EVERYWHERE,
      note: "The value stands at the row's right edge; a tap opens the system menu, on Android the choice dialog. Only unit-tested.",
    },
    {
      key: "bulkActions",
      label: "Bulk actions (multi select)",
      ...EVERYWHERE,
      note: "Confirm-by-typing asks like a row action.",
    },
    { key: "expandableRow", label: "Expandable rows", ...EVERYWHERE, note: "Only unit-tested." },
    { key: "emptyState", label: "Empty state", ...EVERYWHERE },
    {
      key: "notice",
      label: "Notice above the table (text, tone, link to a screen)",
      ...EVERYWHERE,
      note: "Drawn through the Banner primitive on every platform.",
    },
    {
      key: "exportCsv",
      label: "Export (exportCsv toolbar action)",
      ...WEB_ONLY,
      missing: ["Toolbar export"],
      note: "The shell registers no file saver, so the toolbar action is dropped and the screen reports the gap.",
    },
    {
      key: "table",
      label:
        "Table options (column picker, pinning, resizing, density, frame, keyboard navigation)",
      ...WEB_ONLY,
      note: "These are not props of the native table and have no phone meaning; they are ignored without a gap report.",
    },
  ]),
  ...inGroup("form", [
    {
      key: "sections",
      label: "Sections and grid",
      ...PARTIAL_ON_PHONES,
      missing: ["Grid maxRows"],
      note: "A grid with a fixed column count and a row limit ignores the limit.",
    },
    {
      key: "tabs",
      label: "Tabs (layout mode tabs)",
      ...PARTIAL_ON_PHONES,
      missing: ["Tabs icon, detail and badge"],
      note: "Up to four tabs in a segmented control, more collapse into a menu row. Icon, detail text and badge of a tab are not drawn.",
    },
    {
      key: "steps",
      label: "Steps (layout mode wizard)",
      ...PARTIAL_ON_PHONES,
      missing: ["StepBar description", "StepBar heading", "StepBar upNext"],
      note: "The step bar draws; the step heading, description and up-next line are not.",
    },
    {
      key: "drawer",
      label: "Drawer (side panel)",
      ...EVERYWHERE,
      note: "Opens as a sheet on the phone; the sheet cannot be swiped away while the form holds unsaved input.",
    },
    {
      key: "sideRail",
      label: "Side rail and section jump list",
      ...WEB_ONLY,
      missing: ["Form sideRail"],
    },
    {
      key: "extensionSections",
      label: "App-specific sections (extension, footer, slots, list header)",
      ...PARTIAL_ON_PHONES,
      missing: ["Extension section", "ProjectionDetail extension"],
      note: "Register a native component by __component name in extensionSections, or set native: { hint } to draw a footnote. Otherwise the part and its heading are hidden.",
    },
    {
      key: "detailSectionKinds",
      label: "Detail sections of kind stepList, chart, writeForm and the footer form",
      ...PARTIAL_ON_PHONES,
      missing: ["ProjectionDetail write form", "ProjectionDetail footer form"],
      note: "Charts and step lists are drawn; a section that writes on its own and the footer form are not.",
    },
    {
      key: "relatedList",
      label: "Related lists of a record",
      ...EVERYWHERE,
      note: "Each related list opens as its own page, short ones as inline rows.",
    },
    { key: "leaveGuard", label: "Unsaved-changes question", ...EVERYWHERE },
    {
      key: "iconSlots",
      label: "Icons on banners, card titles, empty states and metrics",
      ...PARTIAL_ON_PHONES,
      missing: ["Banner icon", "Card titleIcon", "EmptyState icon", "Metric icon"],
      note: `${SYMBOLS_NOTE}. These four icon slots are not drawn; optionIcons and dashboard iconKey are.`,
    },
    { key: "emptyLabel", label: "emptyLabel on select and reference fields", ...EVERYWHERE },
  ]),
  ...inGroup("action", [
    {
      key: "rowActions",
      label: "Row actions (writeHandler, navigate, drawer)",
      ...EVERYWHERE,
      note: "iOS: system menu (with a preview card above it when the template's menu patch is installed) and swipe on the row, Android: Material swipe and a row menu. Swiping all the way runs the outermost action.",
    },
    {
      key: "typeToConfirm",
      label: "Confirm by typing a word (row actions)",
      ...EVERYWHERE,
      note: "iOS: system prompt with a text field, case does not count and a wrong word asks again. Android: dialog with a text field, the button stays locked until the word matches.",
    },
    {
      key: "confirm",
      label: "Confirm dialog",
      ...EVERYWHERE,
      note: "A plain confirmation is the system alert, a dialog with content is a sheet.",
    },
    {
      key: "intent",
      label: "Action intent (placement and color)",
      ...NATIVE_ONLY,
      note: "Native only: finishing actions green, destructive red.",
    },
    {
      key: "overflowMenu",
      label: "Overflow menu",
      ...PARTIAL_ON_PHONES,
      missing: ["ActionOverflowMenu triggerLabel"],
      note: "A custom label on the menu trigger is not drawn.",
    },
    {
      key: "download",
      label: "Download links and download actions",
      ...WEB_ONLY,
      missing: ["Link download", "Toolbar download"],
      note: "Toolbar download actions are dropped and report the gap; row and bulk download actions are dropped without a report.",
    },
  ]),
  ...inGroup("service", [
    {
      key: "passwordLogin",
      label: "Sign in with e-mail and password",
      ...EVERYWHERE,
      note: "Session token held in secure storage. Sign-up, password reset and account unlock are opt-in through accountActions and need their /api/auth route.",
    },
    {
      key: "mailCodeLogin",
      label: "Sign in with a code sent by e-mail",
      ...WEB_ONLY,
      note: "The shell only calls /api/auth/login with a password.",
    },
    {
      key: "totpLogin",
      label: "Second factor at sign-in: authenticator app and recovery code",
      ...EVERYWHERE,
      note: "Code page with the one-time-code suggestion of the system and a page for the recovery code.",
    },
    {
      key: "mailSecondFactor",
      label: "Second factor at sign-in: code sent by e-mail",
      ...PARTIAL_ON_PHONES,
      note: "The code can be entered and its errors are shown, but there is no resend button. Not verified on a device.",
    },
    {
      key: "totpSetup",
      label: "Set up a second factor",
      ...WEB_ONLY,
      note: "Web only. The shell shows a page with Set up on the web.",
    },
    {
      key: "passkey",
      label: "Passkey sign-in",
      ...WEB_ONLY,
      note: "No passkey flow in the native renderer. Unlocking with Face ID or fingerprint is the app lock (appLock), not a sign-in.",
    },
    {
      key: "push",
      label: "Push notifications",
      ...NATIVE_ONLY,
      note: "Push token via APNs on iOS and FCM on Android, registered after sign-in, not through the Expo push service. Server delivery goes through the APNs and FCM transports of the channel-push feature; an app that registers Expo push tokens itself is served by createExpoPushTransport.",
    },
    {
      key: "deepLinks",
      label: "Deep links",
      ...PARTIAL_ON_PHONES,
      note: "Only a tapped push notification opens a record (data.screen and data.id). URL schemes and universal links are not handled.",
    },
    {
      key: "pickFile",
      label: "Pick a file",
      ...EVERYWHERE,
      note: "System document picker through systemControls.pickDocuments.",
    },
    {
      key: "pickImage",
      label: "Pick or take a photo",
      ...EVERYWHERE,
      note: "Camera or library through systemControls.pickImage; verified in unit tests only.",
    },
    {
      key: "openShareFile",
      label: "Open and share a file",
      ...EVERYWHERE,
      note: "Downloads with the session headers and opens the file through systemControls.openFile: the system preview on iOS, the app for this kind of file on Android, the share sheet when there is none.",
    },
    {
      key: "audioRecord",
      label: "Record audio",
      ...EVERYWHERE,
      note: "Recording sheet through systemControls.startAudioRecording; the server accepts Android recordings since 2026-12-10.",
    },
    {
      key: "audioPlay",
      label: "Play audio",
      ...EVERYWHERE,
      note: "Needs createAudioPlayer in systemControls; without it the file row has no play button.",
    },
    {
      key: "haptics",
      label: "Haptic feedback",
      ...NATIVE_ONLY,
      note: "Success and impact feedback, for example when swiping a row all the way. Not measured in the simulator.",
    },
    { key: "symbols", label: "System symbols", ...NATIVE_ONLY, note: SYMBOLS_NOTE },
    {
      key: "secureSession",
      label: "Secure storage of the session token",
      ...NATIVE_ONLY,
      note: "Through systemControls.secureStorage; the template uses expo-secure-store (iOS: keychain, only while the device is unlocked). Without it the session lives in memory only.",
    },
    {
      key: "appLock",
      label: "App lock with Face ID or fingerprint",
      web: "no",
      ios: "yes",
      android: "partial",
      note: "KumikoNativeRoot appLock: { afterSeconds } with systemControls.biometrics. Locks at a start with a stored session and after the given time in the background, and covers the app while it is away. Android: the cover follows the background state, so the app switcher picture can still show content without the window's secure flag. Not verified on a device.",
    },
    {
      key: "splitView",
      label: "Split view (iPad sidebar and detail)",
      web: "yes",
      ios: "yes",
      android: "partial",
      note: "iOS: system split view from iosSplitControls. Android binds no Split, so the core draws its own two columns. Slide Over and Split View with two apps are not measured.",
    },
    {
      key: "offlineCapture",
      label: "Capturing without network",
      ...NATIVE_ONLY,
      note: "useOutbox().enqueue stores entries and their files in systemControls.fileStore; the app's outboxSenders send them once there is network, one at a time and oldest first. The app schema is cached per server and user for a start without network. Without fileStore enqueue rejects. Not verified on a device.",
    },
  ]),
];
