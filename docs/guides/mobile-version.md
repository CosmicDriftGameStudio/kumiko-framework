---
status: reference
verified: 2026-12-11
evidence: "packages/renderer/src/native/capabilities.ts, packages/renderer/src/native/kumiko-native-root.tsx, system-controls.ts, control-contract.ts, gaps.ts, kumiko-native-app.tsx; packages/renderer/src/native-ios/index.ts, native-android/index.ts; packages/types/src/screen-custom-config.ts, screen.ts, select-field.ts, screen-entity-list.ts, nav.ts, action-intent.ts, screen-dashboard.ts; packages/cli/src/commands/native-screen-gaps.ts; packages/guards/src/guard-native-parity.ts; samples/native-shell; samples/recipes/list-table-options; samples/recipes/screens-nav"
---

# Kumiko mobile version

A Kumiko app gets a native iPhone, iPad and Android app from the schema it already serves. You do not write a second app: the server describes the screens (`GET /api/schema`), and a generic native shell draws them with the controls of the system. This guide is for the developer who wants to put an existing Kumiko app on a device.

## What the shell draws

The shell signs in against your server, fetches the schema and builds menu and screens from it. It contains no code of your app. These are the schema pieces it covers without app code: lists, forms, settings, dashboards, action forms, row actions, file and image fields, audio recording (a file field that accepts `m4a`, `audio/mp4` or `audio/*`) and push registration.

The full list of what works natively and what is web only, by what you write in the schema, is `NATIVE_CAPABILITIES` in `packages/renderer/src/native/capabilities.ts`. A test requires a row for every screen type, every field type and every gap the app reports; add other schema options by hand.

Where a native building block is missing, the shell draws a labelled placeholder and reports the gap (see [Checking gaps](#checking-gaps)). Hand-built screens (`type: "custom"`) have no native counterpart unless you register one.

## From the app to a native app

1. **Copy the template.** `samples/native-shell` is the Expo template. It is not a workspace member and has its own `node_modules`. Copy the folder into your app's repository, or keep it next to it. Keep `patches/` and `patchedDependencies` with it: they give the held row its preview card on the iPhone, let the photos of one field be swiped through in the system preview and keep its close button visible, and hang the filter sheet at the filter button on the iPad. Without the `react-native-screens` patch that sheet opens in the middle of the screen; the patch fits exactly the version in its file name, so renew it when you update the package.
2. **Point it at your server.** Set `EXPO_PUBLIC_KUMIKO_SERVER` to the server's base URL. A phone needs the LAN address of the machine instead of `127.0.0.1`; the Android emulator reaches the host as `10.0.2.2`. `EXPO_PUBLIC_KUMIKO_APP_NAME` sets the name above the sign-in title (default: `expo.name` in `app.json`), `EXPO_PUBLIC_KUMIKO_LOCALE` fixes the language (default: the device language).
3. **Give it your design.** The shell reads `app-tokens.json` (not checked in; start from `app-tokens.example.json`) with the app's colors under `color.light.*` and, optionally, `color.dark.*`. `src/theme-from-tokens.ts` maps those tokens to the framework colors (`bg`, `surface`, `surfaceMuted`, `fg`, `fgMuted`, `primary`, `primaryFg`, `tint`, `tintFg`, `lineStrong`, `lineSoft`). `tint` and `tintFg` are optional and set the accent of main actions; without `tint`, a coloured `primary` is the accent and a neutral one gives way to the platform's system blue. Without a `color.dark` block the theme is light only. If your app already has an `AppTheme`, pass it as `appTheme` instead.
4. **Provide the symbols.** The renderer cannot depend on `expo-symbols`, so the template's `src/symbol.tsx` turns the neutral icon keys into SF Symbols (`sfSymbolFor`) or Material symbols (`materialSymbolFor`). A key the table does not know draws nothing.
5. **Wire the device functions.** `device-controls.ts` fills the `NativeSystemControls` interface with Expo modules: secure storage for the session token, document and image picker, share and open file, clipboard, audio recording, push. Every entry is optional; the core draws its own fallback for a missing one. If you do not use Expo, implement the same interface with your own modules.
6. **Build and run.** The shell needs its own build because Expo Go lacks the native modules of the iPhone binding. `bunx expo run:ios` builds and installs it once; after that `bunx expo start` is enough until a native dependency changes.

The root component is small:

```tsx illustration
<KumikoNativeRoot
  serverUrl={SERVER_URL}
  appName={APP_NAME}
  appTheme={APP_THEME}
  translations={TRANSLATIONS}
  systemControls={SYSTEM_CONTROLS}
  customScreens={{ "my-feature:screen:report": ReportScreen }}
  onGapLine={logGapLine}
/>
```

The props not shown: `extensionSections` (native components for app-specific form sections, by `__component` name), `locale`, `showGaps`. See `KumikoNativeRootProps` in `packages/renderer/src/native/kumiko-native-root.tsx`.

## What your app declares

The shell works from the schema, so a few declarations make the lists and the start page better. All are ignored by the web.

| Where | Declaration | Effect on the device |
| --- | --- | --- |
| Select field | `optionIcons: { value: "icon-key" }` | Symbol beside the status |
| List column | `cardTitle: true`, `cardTime: true`, `cardBadge: true` | Title, time and badge of a row card instead of the first fitting column |
| Row action, bulk action | `intent` | Placement and color of the action: finishing actions green, destructive red; without it the id or `style: "danger"` decides (`resolveActionIntent`) |
| Nav entry | `home: true` | Start screen of the native shell; the first visible entry in menu order wins |
| Dashboard stat, list panel, stat-group panel | `iconKey` | Symbol on the tile or panel |
| `select` or `reference` form field | `emptyLabel` | Own text for "nothing chosen" (checked at boot, shown on web and native) |
| Column of `actionForm.preview.list` | `type: "select"` with `options` (label and tone) | A raw status key shows as a translated label with a tone, e.g. a timeline of updates |
| List column | `format` | Money, date, number and so on in the cell, as on the web |
| List column or detail field with a React cell | `renderer: { react: { … }, native: { format: "file" } }` or `"image"` | The web keeps its component; the app draws the file row or the picture, a tap opens it |
| Any action | `typeToConfirm` | iPhone: system prompt with a text field, a wrong word asks again; Android: dialog whose button stays locked until the word matches |

Lists also get sections per first letter when sorted ascending by the title column, named filters as a segmented control above the rows (iOS, two or three choices; longer ones go into the filter button) or chips (Android), and a filter and "..." menu in the navigation bar. None of this needs a declaration. As soon as a list has a date range, a number range or a facet with server search, the same filter button opens a sheet with all filters instead of the menu. Dimmed, struck-through and filled rows and cell editors follow the same declarations as on the web.

The sample `samples/recipes/list-table-options` shows `optionIcons`, `cardTitle`, `cardBadge` and `intent` in a tested feature; `samples/recipes/screens-nav` shows `home`.

### Hand-built screens

Every `type: "custom"` screen declares what the native app does with it:

```ts illustration
r.screen({
  id: "audit-log",
  type: "custom",
  renderer: { react: { __component: "AuditLogScreen" } },
  // "web-only": the native app shows an "open in the browser" page on purpose.
  // "implemented": the app registers a native component in customScreens.
  native: "web-only",
});
```

`kumiko check` warns for each custom screen that declares neither value (`findUndeclaredNativeScreens`). In development the native app also reports a screen that has no native component and did not declare `web-only`. Register your native component by screen id in `customScreens`, built from the native renderer.

### App-specific sections

An app-specific part of a declarative screen needs a native component under its `__component` name in `extensionSections`. This covers form sections, the form footer, all form slots, a list header and dashboard panels. Without a component the shell hides the part, with its heading, and reports a gap. If the part only needs a note on the phone, set `native: { hint: "<i18nKey>" }` on its component pair: the shell then draws the translated text as a footnote.

### Shell options

- `accountEntries`: screens the account page lists above "Sign out", for example profile and privacy center. The account page also holds the workspace switch; the sign-in row at the top of the start page links to it.
- `webUrl`: address of the web app, where "Open on the web" leads (default: `serverUrl`). The shell opens `<webUrl>/[workspace/]<short-id>`. If the web app is mounted under a path prefix, put the prefix into `webUrl`; the schema carries none.
- Menu entries of web-only screens show a grey "On the web".
- `createAudioPlayer` (optional, in `NativeSystemControls`): playback behind the audio file row (play, pause, duration). Without it the row has no play button. The Expo template implements it with `expo-audio`.
- `accountActions`: sign-up, password reset and account unlock on the sign-in. Each is off unless set, and needs its `/api/auth` route on the server.
- `signedOutHome`: a component shown instead of the sign-in while nobody is signed in, for an app that offers something without an account. It gets `openSignIn`; the sign-in then links back.

  ```tsx illustration
  function Welcome({ openSignIn }: SignedOutHomeProps) {
    return <NativeButton onPress={openSignIn}>Sign in</NativeButton>;
  }
  // <KumikoNativeRoot signedOutHome={Welcome} … />
  ```
- `links`, `appVersion`: legal pages (https only) and the version on the sign-in and the account page.
- `hiddenScreens`: qualified screen names left out of menu, search and plus menu. Display only, no access rule.
- Two-factor sign-in: the shell asks for the code and offers the recovery code. Setting up the second factor is web only; the shell shows a page with "Set up on the web".

## iPhone, iPad, Android

All three run the same core; each binds its own system elements through the control contract (`packages/renderer/src/native/control-contract.ts`), and a guard checks that every binding covers the meanings it should. The iPhone binding (`@cosmicdrift/kumiko-renderer/native-ios`) brings the system menu, swipe on rows, haptics, the segmented control and the compact date and time picker. The iPad uses the same binding plus `iosSplitControls`, a system split view with sidebar and detail column; without it the core draws two columns itself. The iPad sidebar needs the `with-split-view.js` config plugin of the template. The Android binding (`@cosmicdrift/kumiko-renderer/native-android`) brings swipe on rows, a Material switch, the Material date and time picker and haptics; the template's `with-material3-theme.js` plugin sets the Material 3 theme these dialogs need. `device-controls.ts` picks the binding by `Platform.OS`.

## Checking on the device

The template's Maestro flows live in `samples/native-shell/.maestro` and target the app `rocks.kumiko.nativeshell`. The README next to it describes starting a server, the shell and a flow:

```bash
maestro test .maestro/ps.yaml \
  -e EMAIL="$DEMO_ADMIN_EMAIL" -e PASSWORD="$DEMO_ADMIN_PASSWORD" \
  --debug-output ~/maestro-debug/native-shell
```

Credentials are Maestro variables, never part of a flow file. Always pass `--debug-output`, otherwise Maestro writes about 200 MB of logs per run into `~/.maestro/tests`. The flows there belong to the publicstatus demo; write your own for your app's screens.

### Checking gaps

In a development build (`__DEV__`) the footer of an open screen lists its placeholders (`showGaps` overrides this; release builds hide it), and the shell writes a line `KUMIKO_NATIVE_GAPS {"screen":"...","missing":[...]}` per screen through `onGapLine`. A custom screen without a native component shows up as `custom:<id>`. Collect these lines during a walk through your app to see what is left.

For the framework itself, `.kumiko-native-parity-baseline.json` lists the web primitives that have no native binding. The list may only get shorter (`guard-native-parity`).

## Known limits

The open points that matter when you plan an app:

- Hand-built screens need your own native component or show the "Open on the web" page; many such pages are a risk in Apple's app review, and the browser asks for a second sign-in.
- Bulk actions that ask for a typed word are not offered in the iOS multi-select yet.
- Photo capture, opening and sharing files are verified in unit tests only; audio level on a real device is not measured yet.
- Slide Over and Split View on the iPad are not measured.
- Android is bound and was accepted on 2026-12-09; it is checked against the system apps of an emulator.
